import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";

export const execStore = new AsyncLocalStorage();

export const IS_WINDOWS = process.platform === "win32";
export const IS_MACOS = process.platform === "darwin";

export const STATE_DIR =
  process.env.CUA_REPL_STATE_DIR ||
  process.env.MAC_CUA_STATE_DIR ||
  process.env.PLUGIN_DATA ||
  path.join(os.homedir(), ".computer-use-repl");

export const BIN_DIR =
  process.env.CUA_REPL_BIN_DIR ||
  process.env.MAC_CUA_BIN_DIR ||
  path.join(STATE_DIR, "bin");

export const GUARDIAN_SOCKET = path.join(STATE_DIR, "guardian.sock");
export const GUARDIAN_ENDPOINT_FILE = path.join(STATE_DIR, "guardian.json");
export const CANCEL_FLAG_PATH = path.join(STATE_DIR, "cancel.flag");
export const GUARDIAN_BIN = IS_WINDOWS
  ? path.join(BIN_DIR, "WinCuaGuardian.exe")
  : path.join(BIN_DIR, "MacCuaGuardian.app", "Contents", "MacOS", "MacCuaGuardian");

export function ensureStateDir() {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
}

export function isOverlayDisabled() {
  return (
    process.env.CUA_REPL_NO_OVERLAY === "1" ||
    process.env.CUA_REPL_NO_OVERLAY === "true" ||
    process.env.MAC_CUA_NO_OVERLAY === "1" ||
    process.env.MAC_CUA_NO_OVERLAY === "true"
  );
}

function resolveGuardianConnection() {
  if (IS_WINDOWS) {
    if (!fs.existsSync(GUARDIAN_ENDPOINT_FILE)) return null;
    try {
      const meta = JSON.parse(fs.readFileSync(GUARDIAN_ENDPOINT_FILE, "utf8"));
      if (!meta || !meta.port) return null;
      return {
        connectOpts: { host: meta.host || "127.0.0.1", port: Number(meta.port) },
        token: meta.token || ""
      };
    } catch {
      return null;
    }
  }
  if (!fs.existsSync(GUARDIAN_SOCKET)) return null;
  return { connectOpts: GUARDIAN_SOCKET, token: null };
}

export function sendGuardianCommand(payload, timeoutMs = 1200) {
  return new Promise((resolve) => {
    const conn = resolveGuardianConnection();
    if (!conn) {
      resolve({ ok: false, error: "guardian_not_running" });
      return;
    }

    const client = net.createConnection(conn.connectOpts);
    let buf = "";
    let settled = false;

    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { client.destroy(); } catch {}
      resolve(res);
    };

    const timer = setTimeout(() => done({ ok: false, error: "guardian_timeout" }), timeoutMs);

    client.on("connect", () => {
      const wire = conn.token !== null ? { ...payload, token: conn.token } : payload;
      client.write(JSON.stringify(wire) + "\n");
    });
    client.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (buf.includes("\n")) {
        try {
          done(JSON.parse(buf.trim()));
        } catch {
          done({ ok: false, error: "invalid_guardian_json" });
        }
      }
    });
    client.on("error", (err) => done({ ok: false, error: err.message }));
    client.on("close", () => {
      if (!settled) done({ ok: false, error: "guardian_closed" });
    });
  });
}

export async function ensureGuardianRunning() {
  if (isOverlayDisabled()) return false;
  ensureStateDir();

  const ping = await sendGuardianCommand({ cmd: "ping" }, 400);
  if (ping.ok) return true;

  if (!fs.existsSync(GUARDIAN_BIN)) return false;

  // Clean up stale endpoint file on Windows before spawning fresh guardian
  if (IS_WINDOWS) {
    try {
      if (fs.existsSync(GUARDIAN_ENDPOINT_FILE)) fs.unlinkSync(GUARDIAN_ENDPOINT_FILE);
    } catch {}
  }

  try {
    const child = spawn(GUARDIAN_BIN, [], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...process.env,
        CUA_REPL_STATE_DIR: STATE_DIR,
        MAC_CUA_STATE_DIR: STATE_DIR
      }
    });
    child.unref();
  } catch {
    return false;
  }

  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 80));
    const res = await sendGuardianCommand({ cmd: "ping" }, 300);
    if (res.ok) return true;
  }
  return false;
}

export async function notifySessionStart(title = "") {
  if (isOverlayDisabled()) return;
  const ok = await ensureGuardianRunning();
  if (!ok) return;
  await sendGuardianCommand({ cmd: "session_start", title }, 600);
}

export function isCursorOverlayDisabled() {
  return (
    process.env.CUA_REPL_NO_CURSOR === "1" ||
    process.env.CUA_REPL_NO_CURSOR === "true" ||
    process.env.AGY_CUA_NO_CURSOR === "1" ||
    process.env.AGY_CUA_NO_CURSOR === "true" ||
    process.env.MAC_CUA_NO_CURSOR === "1" ||
    process.env.MAC_CUA_NO_CURSOR === "true"
  );
}

export async function glideCursor(x, y, title = "", target = {}) {
  if (isCanceled() || execStore.getStore()?.aborted) return;
  if (isOverlayDisabled() || isCursorOverlayDisabled()) return;
  const payload = { cmd: "cursor_move", x, y, title };
  if (target?.windowId) payload.windowId = target.windowId;
  if (target?.pid) payload.pid = target.pid;
  // Fire-and-forget so visual overlay updates never add IPC latency to actions
  void sendGuardianCommand(payload, 350).catch(() => {});
}

export async function pulseClick(x, y, title = "", target = {}) {
  if (isCanceled() || execStore.getStore()?.aborted) return;
  if (isOverlayDisabled() || isCursorOverlayDisabled()) return;
  const payload = { cmd: "cursor_click", x, y, title };
  if (target?.windowId) payload.windowId = target.windowId;
  if (target?.pid) payload.pid = target.pid;
  // Fire-and-forget so visual overlay updates never add IPC latency to actions
  void sendGuardianCommand(payload, 350).catch(() => {});
}

export async function notifyTurnEnded() {
  await sendGuardianCommand({ cmd: "turn_ended" }, 600);
}

export function clearCancelFlag() {
  try {
    if (fs.existsSync(CANCEL_FLAG_PATH)) fs.unlinkSync(CANCEL_FLAG_PATH);
  } catch {}
}

export function isCanceled() {
  return fs.existsSync(CANCEL_FLAG_PATH);
}

export function assertNotCanceled() {
  if (isCanceled()) {
    const err = new Error("CANCELED_BY_USER: Computer use action was canceled via Esc key.");
    err.code = "CANCELED_BY_USER";
    throw err;
  }
  if (execStore.getStore()?.aborted) {
    const err = new Error("EXEC_TIMEOUT_ABORTED: Computer use execution was aborted after timeout.");
    err.code = "EXEC_TIMEOUT_ABORTED";
    throw err;
  }
}
