cmake_minimum_required(VERSION 3.22.1)
project(nodebridge CXX)

# Library JNI tipis di atas libnode.so (nodejs-mobile).
# libnode.so sendiri sudah ada sebagai prebuilt di src/main/jniLibs/<abi>/.

add_library(nodebridge SHARED node-bridge.cpp)

# Path root modul app (CMAKE_SOURCE_DIR = .../src/main/cpp, jadi naik 3 level).
# Header Node 18.20.4 dari paket rilis nodejs-mobile.
include_directories(${CMAKE_CURRENT_SOURCE_DIR}/../../../libnode/include/node)

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES IMPORTED_LOCATION
    ${CMAKE_CURRENT_SOURCE_DIR}/../../../libnode/bin/${ANDROID_ABI}/libnode.so)

find_library(log-lib log)

# Catatan: --wrap=exit TIDAK dipakai. libnode.so adalah binary prebuilt dan
# memanggil exit() milik libc secara langsung, sehingga opsi linker ini tidak
# menjangkaunya (sudah dicoba: exit() tetap dieksekusi). Pencegahan exit()
# dilakukan di sisi JavaScript, lihat lib/android-exit-guard.js.
target_link_libraries(nodebridge libnode ${log-lib})
