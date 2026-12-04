import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export const STATE_DIR =
  process.env.MAC_CUA_STATE_DIR ||
  process.env.PLUGIN_DATA ||
  path.join(os.homedir(), ".computer-use-repl");

export const BIN_DIR = process.env.MAC_CUA_BIN_DIR || path.join(STATE_DIR, "bin");
export const GUARDIAN_SOCKET = path.join(STATE_DIR, "guardian.sock");
export const CANCEL_FLAG_PATH = path.join(STATE_DIR, "cancel.flag");
export const GUARDIAN_BIN = path.join(BIN_DIR, "MacCuaGuardian.app", "Contents", "MacOS", "MacCuaGuardian");

export function ensureStateDir() {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
}

export function isOverlayDisabled() {
  return process.env.MAC_CUA_NO_OVERLAY === "1" || process.env.MAC_CUA_NO_OVERLAY === "true";
}

export function sendGuardianCommand(payload, timeoutMs = 1200) {
  return new Promise((resolve) => {
    if (!fs.existsSync(GUARDIAN_SOCKET)) {
      resolve({ ok: false, error: "guardian_not_running" });
      return;
    }
    const client = net.createConnection(GUARDIAN_SOCKET);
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
      client.write(JSON.stringify(payload) + "\n");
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

  try {
    const child = spawn(GUARDIAN_BIN, [], {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        MAC_CUA_STATE_DIR: STATE_DIR
      }
    });
    child.unref();
  } catch {
    return false;
  }

  for (let i = 0; i < 20; i++) {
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

export async function glideCursor(x, y, title = "") {
  if (isOverlayDisabled()) return;
  await sendGuardianCommand({ cmd: "cursor_move", x, y, title }, 500);
}

export async function pulseClick(x, y, title = "") {
  if (isOverlayDisabled()) return;
  await sendGuardianCommand({ cmd: "cursor_click", x, y, title }, 500);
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
}
