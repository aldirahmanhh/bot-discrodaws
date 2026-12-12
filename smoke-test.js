"use strict";
/* Test integrasi menyeluruh AIO Helper — jalankan:
 *   DATA_DIR=./.tmpv ADMIN_PASSWORD=test123 PORT=3977 node .tmp-test-all.js
 * (File test sengaja di luar .tmpv agar tidak ikut terhapus antar run.)
 */
const fs = require("fs");
const path = require("path");
const { Collection } = require("discord.js");

const DATA_DIR = process.env.DATA_DIR || "./.tmpv";
const PORT = Number(process.env.PORT || 3977);
const U1 = "111111111111111111";
const U2 = "222222222222222222";
const U3 = "333333333333333333";
const ANN_CH = "1000000000000000011";
const LOG_CH = "1000000000000000012";

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond) {
    if (cond) { pass++; console.log("  ✓ " + name); }
    else { fail++; failures.push(name); console.log("  ✗ " + name); }
}
function section(t) { console.log("\n== " + t + " =="); }

// ───────────────────────── stub infra ─────────────────────────
const ops = [];
const logOps = [];
const annMessages = new Map();
let annSeq = 0;

function makeChannel(id, store, opLog) {
    return {
        id,
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        toString: () => `<#${id}>`,
        messages: {
            fetch: async (q) => {
                // discord.js semantik: fetch(id) → Message; fetch({limit}) → Collection pasangan [id, msg]
                if (q && typeof q === "object" && q.limit) {
                    return new Collection([...store.entries()].slice(-q.limit));
                }
                return store.get(String(q)) || null;
            }
        },
        send: async (payload) => {
            const m = {
                id: "m" + (++annSeq),
                content: null,
                embeds: [],
                components: payload.components || [],
                flags: payload.flags,
                edit: async (q) => { opLog.push("edit"); m.components = q.components || m.components; return m; },
                delete: async () => { opLog.push("delete"); store.delete(m.id); }
            };
            store.set(m.id, m);
            opLog.push("send");
            return m;
        }
    };
}
const annChannel = makeChannel(ANN_CH, annMessages, ops);
const logChannel = makeChannel(LOG_CH, new Map(), logOps);

const guildStub = { channels: { fetch: async (id) => (id === ANN_CH ? annChannel : null) } };
const stubClient = {
    isReady: () => true,
    user: { id: "botid", displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png", toString: () => "<@botid>" },
    channels: { fetch: async (id) => (id === ANN_CH ? annChannel : id === LOG_CH ? logChannel : null) },
    guilds: { cache: new Collection([["gid", guildStub]]) }
};

function makeInteraction(userId, opts = {}) {
    const state = { deferred: false, replied: false, replies: [] };
    const it = {
        user: {
            id: userId,
            displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png",
            toString: () => `<@${userId}>`
        },
        member: { roles: { cache: { has: () => !opts.noRole } } },
        guild: {
            id: "gid",
            ownerId: userId,
            members: { me: { id: "botid", toString: () => "<@botid>" } },
            emojis: { cache: new Map() },
            channels: { fetch: async (id) => (id === LOG_CH ? logChannel : null) }
        },
        channel: null,
        client: stubClient,
        options: {
            getString: (k) => (opts[k] !== undefined ? opts[k] : null),
            getInteger: (k) => (opts[k] !== undefined ? opts[k] : null),
            getUser: () => ({ id: "cust123", toString: () => "<@cust123>" }),
            getAttachment: () => opts.attachment || null,
            getChannel: () => opts.channel || null
        },
        deferReply: async () => { state.deferred = true; },
        editReply: async (p) => { state.replies.push(p); state.replied = true; return p; },
        reply: async (p) => { state.replies.push(p); state.replied = true; return p; },
        followUp: async (p) => { state.replies.push(p); return p; }
    };
    it._state = state;
    return it;
}

function isV2(p) { return Boolean(p && p.flags !== undefined && p.components); }
function flatText(p) {
    const out = [];
    const walk = (n) => {
        if (!n || typeof n !== "object") return;
        if (typeof n.content === "string") out.push(n.content);
        if (n.data && typeof n.data.content === "string") out.push(n.data.content);
        if (Array.isArray(n.components)) n.components.forEach(walk);
        if (n.data && Array.isArray(n.data.components)) n.data.components.forEach(walk);
    };
    (p.components || []).forEach(walk);
    return out.join("\n");
}

(async () => {
    // ═══════════ FASE 1: config + migrasi ═══════════
    section("FASE 1 — Config load & migrasi key lama");
    fs.writeFileSync(path.join(DATA_DIR, "config.json"), JSON.stringify({
        handlerRoleId: "1434214694503055552",
        takeLogChannelId: "999000000000000001",
        doneLogChannelId: "999000000000000002",
        statusChannelId: "999000000000000003"
    }));
    const config = require("./Data/config");
    const cfg = config.getConfig();
    ok("takeLog+doneLog → logChannelId", cfg.logChannelId === "999000000000000001");
    ok("statusChannelId → announcementChannelId", cfg.announcementChannelId === "999000000000000003");
    ok("getMaxJobLimit default 2", config.getMaxJobLimit() === 2);
    config.updateConfig({ logChannelId: LOG_CH, announcementChannelId: ANN_CH });
    ok("updateConfig menerima key baru", config.getConfig().announcementChannelId === ANN_CH);

    // ═══════════ FASE 2: data handler ═══════════
    section("FASE 2 — Data handler: join/take/done/leave/reset");
    const handler = require("./Data/handlerData");

    ok("joinHandler U1 (maxJob 2)", handler.joinHandler(U1, 2) === true);
    handler.addService(U1, "PTHT"); handler.addService(U1, "PNB");
    ok("addService dedup", handler.getHandler(U1).services.length === 2);
    ok("addJob #1 (take)", handler.addJob(U1, { order: "PT 1", howMany: "1h", world: "w1", customerId: "c1" }) === true);
    ok("totalDone naik saat take", handler.getHandler(U1).totalDone === 1);
    ok("addJob #2", handler.addJob(U1, { order: "PT 2", howMany: "2h", world: "w2", customerId: "c2" }) === true);
    ok("addJob #3 ditolak (full)", handler.addJob(U1, { order: "x" }) === false);
    ok("removeJob (done)", handler.removeJob(U1, 0) === true);
    ok("currentJob 1 setelah done", handler.getHandler(U1).currentJob === 1);
    ok("totalDone tetap 2 setelah done", handler.getHandler(U1).totalDone === 2);

    const leaveRes = handler.leaveHandler(U1);
    ok("leaveHandler mengembalikan result", leaveRes && leaveRes.deducted === true && leaveRes.currentJob === 1);
    ok("leave memotong totalDone (2-1=1)", handler.getHandler(U1).totalDone === 1);
    ok("leave kosongkan job & maxJob", handler.getHandler(U1).jobs.length === 0 && handler.getHandler(U1).maxJob === 0);
    ok("leave handler tidak ada → null", handler.leaveHandler("000000000000000000") === null);

    handler.joinHandler(U2, 1); handler.addService(U2, "PNB");
    const exported = handler.exportData();
    ok("exportData berisi 2 handler", Object.keys(exported.handlers).length === 2);
    handler.removeHandler(U2);
    ok("removeHandler kosongkan (totalDone disimpan)", handler.getHandler(U2).maxJob === 0);
    const restored = handler.importData(exported);
    ok("importData restore", restored === 2 && handler.getHandler(U2).maxJob === 1);
    handler.resetHandler(U2);
    ok("resetHandler kosongkan totalDone", handler.getHandler(U2).totalDone === 0);

    // ═══════════ FASE 3: board announcement ═══════════
    section("FASE 3 — Board announcement (V2)");
    const board = require("./admin/handlerBoard");
    ok("markDirty saat client belum diset → tidak crash", (board.markDirty(), true));

    board.setClient(stubClient);
    await new Promise(r => setTimeout(r, 2700));
    ok("publish pertama: send", ops[0] === "send" && annMessages.size === 1);

    const msg1 = [...annMessages.values()][0];
    ok("pesan V2 (flags 32768)", msg1.flags === 32768);
    ok("board memuat kedua handler", flatText(msg1).includes(`<@${U1}>`) && flatText(msg1).includes(`<@${U2}>`));
    ok("legend status ada", flatText(msg1).includes("siap ambil job"));

    ops.length = 0;
    handler.leaveHandler(U1);
    await new Promise(r => setTimeout(r, 6000));
    ok("leave → board di-edit", ops.includes("edit"));
    ok("U1 jadi Offline di board", flatText(msg1).includes("❌ <@" + U1 + ">"));

    ops.length = 0;
    handler.joinHandler(U1, 2);
    await new Promise(r => setTimeout(r, 6000));
    ok("join lagi → board di-edit", ops.includes("edit"));
    ok("U1 kembali Ready di board", flatText(msg1).includes("🟢 <@" + U1 + ">"));

    const realFetch = annChannel.messages.fetch;
    annChannel.messages.fetch = async (q) => ({ id: "legacy", content: "board lama", embeds: [], components: [], delete: async () => ops.push("delete") });
    ops.length = 0;
    await board.publishNow();
    ok("pesan legacy → delete + send ulang", ops.join(",") === "delete,send");
    annChannel.messages.fetch = realFetch;

    let readyFlag = false;
    let readyFn = null;
    const offlineClient = {
        isReady: () => readyFlag,
        user: stubClient.user,
        channels: stubClient.channels,
        guilds: stubClient.guilds,
        once: (ev, fn) => { if (ev === "clientReady") readyFn = fn; }
    };
    board.setClient(offlineClient);
    handler.addService(U1, "PTHT2");
    annMessages.clear();
    readyFlag = true;
    await readyFn();
    await new Promise(r => setTimeout(r, 2700));
    ok("dirty-while-offline di-flush saat ready", annMessages.size === 1);
    board.setClient(stubClient);

    // ═══════════ FASE 4: slash commands ═══════════
    section("FASE 4 — Slash commands");
    const help = require("./commands/help");
    const ranking = require("./commands/ranking");
    const status = require("./commands/status");
    const join = require("./commands/join");
    const take = require("./commands/take");
    const done = require("./commands/done");
    const leave = require("./commands/leave");
    const autopost = require("./commands/autopost");

    const itHelp = makeInteraction(U1);
    await help.execute(itHelp);
    ok("/help reply V2 + daftar command", isV2(itHelp._state.replies[0]) && flatText(itHelp._state.replies[0]).includes("/join") && flatText(itHelp._state.replies[0]).includes("/done"));

    const itRank = makeInteraction(U1);
    await ranking.execute(itRank);
    ok("/ranking V2 + ada U1", isV2(itRank._state.replies[0]) && flatText(itRank._state.replies[0]).includes(`<@${U1}>`));

    // guard: non-handler ditolak di /ranking & /leave
    const itRankNo = makeInteraction(U1, { noRole: true });
    await ranking.execute(itRankNo);
    ok("/ranking non-handler ditolak", (itRankNo._state.replies[0].content || "").includes("khusus"));
    const itLeaveNo = makeInteraction(U1, { noRole: true });
    await leave.execute(itLeaveNo);
    ok("/leave non-handler ditolak", (itLeaveNo._state.replies[0].content || "").includes("khusus"));

    const itStatus = makeInteraction(U1);
    await status.execute(itStatus);
    ok("/status V2 + legend", isV2(itStatus._state.replies[0]) && flatText(itStatus._state.replies[0]).includes("Full Job"));

    const itJoinBad = makeInteraction(U3, { job: 99, ready_job: "PTHT" });
    await join.execute(itJoinBad);
    ok("/join maxJob > limit ditolak", (itJoinBad._state.replies[0].content || "").includes("Max Job"));
    const itJoinOver = makeInteraction(U3, { job: 1, ready_job: "A,B" });
    await join.execute(itJoinOver);
    ok("/join ready job > maxJob ditolak", (itJoinOver._state.replies[0].content || "").includes("melebihi"));
    const itJoin = makeInteraction(U3, { job: 1, ready_job: "PNB" });
    await join.execute(itJoin);
    ok("/join sukses", flatText(itJoin._state.replies[0]).includes("Handler Joined"));

    handler.addJob(U2, { order: "x", howMany: "1", world: "w", customerId: "c" });
    const itTakeFull = makeInteraction(U2, { order: "PT 3", how_many: "1h", world: "w3" });
    await take.execute(itTakeFull);
    ok("/take slot penuh ditolak", (itTakeFull._state.replies[0].content || "").includes("Slot job penuh"));
    handler.removeJob(U2, 0);
    const itTake = makeInteraction(U1, { order: "PT 9", how_many: "2h", world: "w9" });
    await take.execute(itTake);
    ok("/take sukses + log terkirim", flatText(itTake._state.replies[0]).includes("Service By AIO Helper") && logOps.includes("send"));
    ok("/take totalDone bertambah", handler.getHandler(U1).totalDone >= 1);

    const itDoneNoProof = makeInteraction(U1, { job: 1 });
    await done.execute(itDoneNoProof);
    ok("/done tanpa bukti ditolak", (itDoneNoProof._state.replies[0].content || "").includes("bukti"));
    const itDoneBad = makeInteraction(U1, { job: 9, attachment: { url: "https://x/p.png", name: "p.png", contentType: "image/png" } });
    await done.execute(itDoneBad);
    ok("/done job number invalid ditolak", (itDoneBad._state.replies[0].content || "").includes("Pilih job yang valid"));
    const itDone = makeInteraction(U1, { job: 1, attachment: { url: "https://x/proof.png", name: "proof.png", contentType: "image/png" } });
    await done.execute(itDone);
    ok("/done sukses + attachment", flatText(itDone._state.replies[0]).includes("Service By AIO Helper") && Array.isArray(itDone._state.replies[0].files));
    ok("/done currentJob turun", handler.getHandler(U1).currentJob === 0);

    const itLeave = makeInteraction(U3);
    await leave.execute(itLeave);
    ok("/leave sukses", flatText(itLeave._state.replies[0]).includes("Handler Left"));
    ok("/leave data dibersihkan", handler.getHandler(U3).maxJob === 0);
    const itLeaveNone = makeInteraction(U3);
    await leave.execute(itLeaveNone);
    ok("/leave dua kali → pesan gagal (gate baru)", flatText(itLeaveNone._state.replies[0]).includes("Leave Gagal"));

    const annSendSpy = [];
    const apChannel = { isTextBased: () => true, permissionsFor: () => ({ has: () => true }), toString: () => "<#ch>", send: async (p) => { annSendSpy.push(p); return { id: "ap" }; } };
    const itAp = makeInteraction(U1, { channel: apChannel });
    itAp.channel = apChannel;
    await autopost.execute(itAp);
    ok("/autopost panel terkirim V2", annSendSpy.length === 1 && annSendSpy[0].flags === 32768);
    ok("/autopost konfirmasi", (itAp._state.replies[0].content || "").includes("AutoPost panel"));

    // ═══════════ FASE 5+6: admin panel API + sync/backup ═══════════
    section("FASE 5+6 — Admin panel API, sync, backup");
    const server = require("./admin/server");
    server.startAdminServer(stubClient);
    await new Promise(r => setTimeout(r, 1500));
    const base = `http://127.0.0.1:${PORT}`;

    async function req(method, p, body, ck) {
        const res = await fetch(base + p, {
            method,
            headers: { "Content-Type": "application/json", ...(ck ? { cookie: ck } : {}) },
            body: body ? JSON.stringify(body) : undefined
        });
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch { data = text; }
        const unwrapped = (data && typeof data === "object" && data.success !== undefined && data.data !== undefined)
            ? data.data : data;
        return { status: res.status, data: unwrapped, raw: data, setCookie: res.headers.get("set-cookie") };
    }

    const unauth = await req("GET", "/api/config");
    ok("route terproteksi tanpa login", unauth.status === 401 || unauth.status === 403);
    const login = await req("POST", "/api/login", { password: "test123" });
    ok("login sukses", login.status === 200 && login.setCookie);
    const cookie = (login.setCookie || "").split(";")[0];

    const me = await req("GET", "/api/auth/me", null, cookie);
    ok("GET /api/auth/me", me.status === 200);
    const ver = await req("GET", "/api/version", null, cookie);
    ok("GET /api/version 1.5.0", ver.status === 200 && ver.data.version === "1.5.0");

    const cfgGet = await req("GET", "/api/config", null, cookie);
    ok("GET /api/config", cfgGet.status === 200 && cfgGet.data.announcementChannelId === ANN_CH);
    const cfgPut = await req("PUT", "/api/config", { logChannelId: LOG_CH, announcementChannelId: ANN_CH }, cookie);
    ok("PUT /api/config", cfgPut.status === 200);

    const mj = await req("PUT", "/api/config/max-job", { maxJobLimit: 3 }, cookie);
    ok("PUT max-job 3", mj.status === 200 && config.getMaxJobLimit() === 3);
    const mjBad = await req("PUT", "/api/config/max-job", { maxJobLimit: 99 }, cookie);
    ok("PUT max-job >10 ditolak", mjBad.status >= 400);

    const hList = await req("GET", "/api/handlers", null, cookie);
    ok("GET /api/handlers", hList.status === 200 && JSON.stringify(hList.data).includes(U1));
    const hPut = await req("PUT", "/api/handlers/" + U1, { totalDone: 42, maxJob: 2, services: ["PTHT"] }, cookie);
    ok("PUT /api/handlers/:id", hPut.status === 200 && hPut.data.totalDone === 42);
    const hReset = await req("POST", "/api/handlers/" + U2 + "/reset", null, cookie);
    ok("POST reset handler", hReset.status === 200);

    const note = await req("PUT", "/api/status-board/note", { note: "catatan test" }, cookie);
    ok("PUT note board", note.status === 200);
    const emojiPut = await req("PUT", "/api/status-board/emoji", { ready: "🟩" }, cookie);
    ok("PUT emoji board", emojiPut.status === 200 && emojiPut.data.emoji.ready === "🟩");
    const sbState = await req("GET", "/api/status-board", null, cookie);
    ok("GET status-board aktif", sbState.status === 200 && sbState.data.active === true);
    const pub = await req("POST", "/api/status-board/publish", null, cookie);
    ok("POST publish board", pub.status === 200);
    const pubPayload = [...annMessages.values()].pop();
    ok("board ter-publish berisi catatan custom", flatText(pubPayload).includes("catatan test"));

    const syncRes = await req("POST", "/api/sync-ranking", null, cookie);
    console.log("    [debug sync]", syncRes.status, JSON.stringify(syncRes.raw).slice(0,200));
    ok("POST sync-ranking jalan", syncRes.status === 200 && syncRes.data.updated >= 1);

    const backup = await req("GET", "/api/backup", null, cookie);
    ok("GET /api/backup", backup.status === 200 && JSON.stringify(backup.data).includes("handlers"));
    const restore = await req("POST", "/api/restore", backup.data, cookie);
    ok("POST /api/restore round-trip", restore.status === 200);

    const hDel = await req("DELETE", "/api/handlers/" + U2, null, cookie);
    ok("DELETE handler", hDel.status === 200);

    const detach = await req("DELETE", "/api/status-board", null, cookie);
    ok("DELETE status-board (detach)", detach.status === 200);
    const sbAfter = await req("GET", "/api/status-board", null, cookie);
    ok("board nonaktif setelah detach", sbAfter.status === 200 && sbAfter.data.active === false);
    // route publish punya cooldown 30s — tunggu habis sebelum publish ulang
    await new Promise(r => setTimeout(r, 31000));
    const rePub = await req("POST", "/api/status-board/publish", null, cookie);
    ok("publish ulang setelah detach", rePub.status === 200 && rePub.data.active !== false);

    const logs = await req("GET", "/api/logs", null, cookie);
    ok("GET /api/logs", logs.status === 200);
    const sys = await req("GET", "/api/system", null, cookie);
    ok("GET /api/system", sys.status === 200);
    const su = await req("GET", "/api/superusers", null, cookie);
    ok("GET /api/superusers", su.status === 200);

    // ═══════════ FASE 7: autopost & autoclick (sebelum logout) ═══════════
    section("FASE 7 — Autopost & autoclick config");
    const users = await req("GET", "/api/autopost/users", null, cookie);
    ok("GET /api/autopost/users", users.status === 200);
    const apStatus = await req("GET", "/api/autopost/status", null, cookie);
    ok("GET /api/autopost/status", apStatus.status === 200);
    const acCfg = await req("GET", "/api/autoclick/config", null, cookie);
    ok("GET /api/autoclick/config", acCfg.status === 200);
    const acPut = await req("PUT", "/api/autoclick/config", acCfg.data, cookie);
    ok("PUT /api/autoclick/config round-trip", acPut.status === 200);
    const acAccounts = await req("GET", "/api/autoclick/accounts", null, cookie);
    ok("GET /api/autoclick/accounts", acAccounts.status === 200);
    const acAdd = await req("POST", "/api/autoclick/accounts", { name: "testacc", token: "x" }, cookie);
    ok("POST tambah akun autoclick", acAdd.status === 200 || acAdd.status === 400);
    const acDel = await req("DELETE", "/api/autoclick/accounts/testacc", null, cookie);
    ok("DELETE akun autoclick", acDel.status === 200 || acDel.status === 404);
    const engine = require("./admin/autopost/engine");
    engine.setClient(stubClient);
    ok("engine.setClient + getStatuses", Array.isArray(engine.getStatuses()));

    // logout (paling akhir)
    const out = await req("POST", "/api/logout", null, cookie);
    ok("POST /api/logout", out.status === 200);

    // ═══════════ selesai ═══════════
    console.log(`\n${"=".repeat(50)}\nHASIL: ${pass} lulus, ${fail} gagal`);
    if (failures.length) { console.log("GAGAL:\n - " + failures.join("\n - ")); process.exitCode = 1; }
    process.exit(process.exitCode || 0);
})().catch(e => { console.error("FATAL:", e); process.exit(1); });
