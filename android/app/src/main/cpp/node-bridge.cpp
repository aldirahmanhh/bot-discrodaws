// ============================================================
// node-bridge.cpp — JNI bridge ke libnode.so (nodejs-mobile)
// ============================================================
// Kelas Java: com.barokah.bot.NodeJS
//
// libnode.so hanya mengekspos API C++ Node (node::Start), bukan JNI. File ini
// menyediakan lapisan JNI tipis supaya Java bisa menyalakan/mematikan engine
// Node yang tertanam di dalam aplikasi.
//
// Mirror pola resmi nodejs-mobile-react-native (native-lib.cpp), tapi tanpa
// bridge React Native — hanya start/stop dan penerusan stdout/stderr ke Java.

#include <jni.h>
#include <string>
#include <cstdlib>
#include <cstring>
#include <cerrno>
#include <exception>
#include <pthread.h>
#include <signal.h>
#include <unistd.h>
#include <android/log.h>

#include "node.h"

#define LOG_TAG "NodeBridge"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

// ---------------------------------------------------------------------------
// Crash breadcrumb: kalau engine abort dari C++ (mis. fatal OOM V8), tulis
// penanda ke logcat SEBELUM proses mati, supaya "force close" punya jejak.
// ---------------------------------------------------------------------------
typedef void (*SighandlerT)(int);
static SighandlerT g_prevSigabrt = SIG_DFL;

static void crashBreadcrumb(int sig) {
    LOGE("NodeBridge: engine abort (signal=%d). Kemungkinan fatal OOM V8 — "
         "cek memoryUsage dan batas max-old-space-size.", sig);
    if (g_prevSigabrt == SIG_DFL) {
        signal(sig, SIG_DFL);
        raise(sig);
    } else {
        g_prevSigabrt(sig);
    }
}

// ---------------------------------------------------------------------------
// Catatan soal exit()
// ---------------------------------------------------------------------------
// node::Start() memanggil exit() saat JS melempar error yang tidak tertangkap
// (node::DefaultProcessExitHandler). Di Android itu mematikan SELURUH proses
// aplikasi.
//
// Pencegahan TIDAK bisa dilakukan dari sini: libnode.so adalah binary prebuilt
// yang memanggil exit() milik libc secara langsung, sehingga opsi linker
// --wrap=exit tidak menjangkaunya (sudah dicoba dan diverifikasi: exit() tetap
// dieksekusi).
//
// Karena itu penanganannya ada di sisi JavaScript, di lib/android-exit-guard.js:
// process.exit ditimpa supaya kegagalan tidak mematikan proses. Untuk error yang
// berasal dari C++ (fatal V8), tidak ada cara aman memulihkan proses — yang
// penting aplikasi tidak crash tanpa penjelasan, dan itu ditangani di
// langkah-langkah boot JS (lihat index.js).

// ---------------------------------------------------------------------------
// State global
// ---------------------------------------------------------------------------
static JavaVM* g_vm = nullptr;
static jobject g_callback = nullptr;      // objek Java penerima log
static jmethodID g_onLine = nullptr;      // void onLine(String)
static char** g_argv = nullptr;
static int g_argc = 0;
static volatile bool g_running = false;

// ---------------------------------------------------------------------------
// Batas heap V8. Tanpa flags ini, di Android V8 bisa tumbuh melampaui kuota
// memori per-app lalu abort fatal (proses ikut mati → "force close"). Ini
// paling sering muncul saat token ASLI terhubung: gateway + cache guild +
// deploy + tunnel mengalokasikan jauh lebih banyak daripada jalur token palsu
// yang langsung gagal login. `--max-old-space-size` membatasi heap lama (GC
// berjalan lebih dulu alih-alih meminta memori baru), dan semi-space kecil
// mengurangi lonjakan alokasi generasi muda.
// ---------------------------------------------------------------------------
// Baseline A/B: tanpa flags heap V8 (keadaan sebelum fix). Token asli akan
// memicu pertumbuhan heap V8 yang tidak dibatasi → diduga abort fatal OOM.
// ---------------------------------------------------------------------------
static const char* const kEngineFlags[] = {};
static const int kEngineFlagCount = 0;

// ---------------------------------------------------------------------------
// Penerusan stdout/stderr Node → callback Java
// ---------------------------------------------------------------------------
// Node menulis lewat fd 1 & 2. Kita alihkan ke pipe, lalu thread pembaca
// memecah per baris dan memanggil onLine() di Java. Buffering dibuat
// line-based karena output Node (console.log) sudah berbaris.
static int g_outPipe[2] = {-1, -1};
static int g_savedStdout = -1;
static int g_savedStderr = -1;
static pthread_t g_readerThread;
static bool g_readerRunning = false;

/** Kirim satu baris ke Java. Harus attach thread ke JVM dulu. */
static void emitLine(const char* line) {
    if (!g_vm || !g_callback || !g_onLine) return;

    JNIEnv* env = nullptr;
    bool attached = false;
    if (g_vm->GetEnv((void**)&env, JNI_VERSION_1_6) != JNI_OK) {
        if (g_vm->AttachCurrentThread(&env, nullptr) != JNI_OK) return;
        attached = true;
    }

    jstring msg = env->NewStringUTF(line);
    env->CallVoidMethod(g_callback, g_onLine, msg);
    env->DeleteLocalRef(msg);

    // Bersihkan exception supaya thread tidak mati diam-diam.
    if (env->ExceptionCheck()) env->ExceptionClear();

    if (attached) g_vm->DetachCurrentThread();
}

static void* readerThreadFn(void*) {
    char buffer[4096];
    std::string pending;

    while (g_readerRunning) {
        ssize_t n = read(g_outPipe[0], buffer, sizeof(buffer) - 1);
        if (n <= 0) {
            if (n == 0) break;              // pipe ditutup (Node selesai)
            if (errno == EINTR) continue;
            break;
        }
        buffer[n] = '\0';
        pending.append(buffer, (size_t)n);

        // Pecah per newline; sisanya disimpan untuk iterasi berikutnya.
        size_t pos;
        while ((pos = pending.find('\n')) != std::string::npos) {
            std::string line = pending.substr(0, pos);
            pending.erase(0, pos + 1);
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (!line.empty()) {
                LOGI("%s", line.c_str());
                emitLine(line.c_str());
            }
        }
    }

    if (!pending.empty()) {
        LOGI("%s", pending.c_str());
        emitLine(pending.c_str());
    }
    return nullptr;
}

static void startOutputRedirect() {
    if (pipe(g_outPipe) != 0) {
        LOGE("pipe() gagal, log Node tidak akan sampai ke UI");
        return;
    }
    fflush(stdout);
    fflush(stderr);
    g_savedStdout = dup(STDOUT_FILENO);
    g_savedStderr = dup(STDERR_FILENO);
    dup2(g_outPipe[1], STDOUT_FILENO);
    dup2(g_outPipe[1], STDERR_FILENO);

    g_readerRunning = true;
    pthread_create(&g_readerThread, nullptr, readerThreadFn, nullptr);
}

static void stopOutputRedirect() {
    if (!g_readerRunning) return;
    g_readerRunning = false;

    fflush(stdout);
    fflush(stderr);
    if (g_savedStdout >= 0) { dup2(g_savedStdout, STDOUT_FILENO); close(g_savedStdout); g_savedStdout = -1; }
    if (g_savedStderr >= 0) { dup2(g_savedStderr, STDERR_FILENO); close(g_savedStderr); g_savedStderr = -1; }
    if (g_outPipe[0] >= 0) { close(g_outPipe[0]); g_outPipe[0] = -1; }
    if (g_outPipe[1] >= 0) { close(g_outPipe[1]); g_outPipe[1] = -1; }
}

// ---------------------------------------------------------------------------
// Entry point Node (dipanggil di thread terpisah)
// ---------------------------------------------------------------------------
static void* nodeThreadFn(void*) {
    LOGI("Node dimulai (argc=%d)", g_argc);
    g_running = true;
    int code = 0;

    // node::Start() mengembalikan kode keluar, tapi saat error JS tidak
    // tertangkap ia memanggil exit() (lihat catatan di atas). try/catch tetap
    // dipakai untuk exception C++ yang mungkin dilempar libnode.
    try {
        code = node::Start(g_argc, g_argv);
    } catch (const std::exception& e) {
        code = 1;
        LOGE("Node melempar exception: %s", e.what());
    } catch (...) {
        code = 1;
        LOGE("Node melempar exception tak dikenal");
    }

    g_running = false;
    LOGI("Node berhenti dengan kode %d", code);

    stopOutputRedirect();
    // Kode != 0 → UI bisa membedakan "mati wajar" vs "gagal start".
    emitLine(code == 0 ? "__NODE_EXIT__" : "__NODE_EXIT_ERROR__");
    return nullptr;
}

// ---------------------------------------------------------------------------
// JNI: NodeJS.start(String scriptDir, String scriptName, String[] args, String[] env, Object cb)
// ---------------------------------------------------------------------------
extern "C"
JNIEXPORT jboolean JNICALL
Java_com_barokah_bot_NodeJS_start(JNIEnv* env, jclass,
                                  jstring scriptDir, jstring scriptName,
                                  jobjectArray args, jobjectArray envPairs,
                                  jobject callback) {
    if (g_running) {
        LOGE("Node sudah berjalan");
        return JNI_FALSE;
    }

    if (!g_vm) env->GetJavaVM(&g_vm);

    // Simpan callback + method-nya.
    if (g_callback) { env->DeleteGlobalRef(g_callback); g_callback = nullptr; }
    if (callback) {
        g_callback = env->NewGlobalRef(callback);
        jclass cls = env->GetObjectClass(callback);
        g_onLine = env->GetMethodID(cls, "onLine", "(Ljava/lang/String;)V");
        env->DeleteLocalRef(cls);
        if (!g_onLine) LOGE("Callback tidak punya method onLine(String)");
    }

    // Susun argv: [ "node", "<dir>/<script>", ...args ]
    const char* dir = env->GetStringUTFChars(scriptDir, nullptr);
    const char* name = env->GetStringUTFChars(scriptName, nullptr);
    std::string entry = std::string(dir) + "/" + name;

    int userArgc = args ? env->GetArrayLength(args) : 0;
    g_argc = userArgc + 2 + kEngineFlagCount;
    g_argv = (char**)calloc((size_t)g_argc + 1, sizeof(char*));
    g_argv[0] = strdup("node");
    for (int f = 0; f < kEngineFlagCount; f++) {
        g_argv[1 + f] = strdup(kEngineFlags[f]);
    }
    g_argv[1 + kEngineFlagCount] = strdup(entry.c_str());
    for (int i = 0; i < userArgc; i++) {
        jstring a = (jstring)env->GetObjectArrayElement(args, i);
        const char* s = env->GetStringUTFChars(a, nullptr);
        g_argv[i + 2 + kEngineFlagCount] = strdup(s);
        env->ReleaseStringUTFChars(a, s);
        env->DeleteLocalRef(a);
    }

    // Terapkan environment variable dari Java (Node membaca ini sebelum JS jalan).
    int envCount = envPairs ? env->GetArrayLength(envPairs) : 0;
    for (int i = 0; i < envCount; i++) {
        jstring pair = (jstring)env->GetObjectArrayElement(envPairs, i);
        const char* p = env->GetStringUTFChars(pair, nullptr);
        const char* eq = strchr(p, '=');
        if (eq) {
            std::string key(p, (size_t)(eq - p));
            std::string val(eq + 1);
            if (!key.empty()) setenv(key.c_str(), val.c_str(), 1);
        }
        env->ReleaseStringUTFChars(pair, p);
        env->DeleteLocalRef(pair);
    }

    LOGI("Entry: %s", entry.c_str());

    // Pindahkan working directory proses ke folder bot. Tanpa ini, dotenv tidak
    // menemukan .env dan semua path relatif (Data/, public/) salah — process.cwd()
    // di Android tetap "/" . Set env PWD saja tidak mengubah cwd.
    if (chdir(dir) != 0) {
        LOGE("chdir(%s) gagal: %s", dir, strerror(errno));
    } else {
        LOGI("Working directory: %s", dir);
    }

    env->ReleaseStringUTFChars(scriptDir, dir);
    env->ReleaseStringUTFChars(scriptName, name);

    startOutputRedirect();

    pthread_t t;
    if (pthread_create(&t, nullptr, nodeThreadFn, nullptr) != 0) {
        LOGE("Gagal membuat thread Node");
        stopOutputRedirect();
        return JNI_FALSE;
    }
    pthread_detach(t);
    return JNI_TRUE;
}

// ---------------------------------------------------------------------------
// JNI: NodeJS.isRunning()
// ---------------------------------------------------------------------------
extern "C"
JNIEXPORT jboolean JNICALL
Java_com_barokah_bot_NodeJS_isRunning(JNIEnv*, jclass) {
    return g_running ? JNI_TRUE : JNI_FALSE;
}

// ---------------------------------------------------------------------------
// JNI: NodeJS.stop()
// ---------------------------------------------------------------------------
// Node tidak punya API stop yang bersih di embedded mode (node::Start memblok).
// Praktik yang dipakai nodejs-mobile: proses aplikasi diakhiri, atau engine
// dibiarkan mati bersama proses. Di sini kita tandai berhenti + tutup pipe log.
// Service memanggil stopSelf() sehingga proses app berakhir bila tidak ada
// komponen lain — cara paling aman tanpa memaksa kill thread V8.
extern "C"
JNIEXPORT void JNICALL
Java_com_barokah_bot_NodeJS_stop(JNIEnv*, jclass) {
    LOGI("Permintaan stop Node (engine akan berhenti bersama proses)");
    g_running = false;
    stopOutputRedirect();
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
    g_vm = vm;
    // Tinggalkan jejak di logcat sebelum abort mematikan proses.
    g_prevSigabrt = signal(SIGABRT, crashBreadcrumb);
    return JNI_VERSION_1_6;
}
