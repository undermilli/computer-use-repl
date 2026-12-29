// Zero-dependency authenticated localhost RFC6455 WebSocket server
// hosting connections from the Computer Use REPL Bridge Chromium extension.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR, ensureStateDir } from "./guardian-client.mjs";
import {
  NATIVE_HOST_NAME,
  OFFICIAL_EXTENSION_ID,
  EXTENSION_STORE_URL,
  ensureNativeMessagingHost,
  getNativeMessagingStatus,
  registerAllowedExtensionId
} from "./native-messaging.mjs";
import {
  JEV_CONFIG_PATH,
  DEFAULT_JEV_ENDPOINT,
  DEFAULT_JEV_MODEL,
  DEFAULT_JEV_MIN_CONFIDENCE,
  validateJevEndpoint,
  getJevStatus,
  saveJevConfig,
  clearJevConfig,
  testJevConnection
} from "./jev-client.mjs";

export { OFFICIAL_EXTENSION_ID, EXTENSION_STORE_URL };

const BRIDGE_VERSION = "1.2.1";

const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 32 * 1024 * 1024; // 32 MiB (large full-page PNG screenshots)
const DEFAULT_PORT = 19222;
const AUTH_TIMEOUT_MS = 4000;
const KEEPALIVE_MS = 20000;

export const EXTENSION_TOKEN_PATH = path.join(STATE_DIR, "extension-token.txt");

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function encodeWsText(str) {
  return encodeWsFrame(0x1, Buffer.from(str, "utf8"));
}

function encodeWsClose(code = 1000, reason = "") {
  const rBuf = Buffer.from(reason, "utf8").subarray(0, 120);
  const body = Buffer.alloc(2 + rBuf.length);
  body.writeUInt16BE(code, 0);
  rBuf.copy(body, 2);
  return encodeWsFrame(0x8, body);
}

function isAllowedOrigin(origin) {
  if (!origin) return true; // non-browser tests or extensions omitting Origin
  const o = String(origin).trim().toLowerCase();
  return o.startsWith("chrome-extension://") || o.startsWith("extension://") || o.startsWith("moz-extension://");
}

function timingSafeTokenMatch(expected, actual) {
  const a = Buffer.from(String(expected || ""), "utf8");
  const b = Buffer.from(String(actual || ""), "utf8");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function ensureExtensionToken() {
  const envToken = (process.env.CUA_REPL_EXT_TOKEN || process.env.AGY_CUA_EXT_TOKEN || "").trim();
  if (envToken) return envToken;
  ensureStateDir();
  try {
    if (fs.existsSync(EXTENSION_TOKEN_PATH)) {
      const existing = fs.readFileSync(EXTENSION_TOKEN_PATH, "utf8").trim();
      if (existing.length >= 16) return existing;
    }
  } catch {}
  const fresh = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(EXTENSION_TOKEN_PATH, fresh + "\n", { mode: 0o600 });
  try { fs.chmodSync(EXTENSION_TOKEN_PATH, 0o600); } catch {}
  return fresh;
}

class ExtensionClient {
  constructor(id, socket, expectedToken, onAuthenticated, onClosed) {
    this.id = id;
    this.socket = socket;
    this.browser = "chrome";
    this.version = "";
    this.extensionId = "";
    this.authenticated = false;
    this.connectedAt = Date.now();
    this.lastSeenAt = Date.now();
    this._expectedToken = expectedToken;
    this._onAuthenticated = onAuthenticated;
    this._onClosed = onClosed;
    this._buf = Buffer.alloc(0);
    this._fragOpcode = 0;
    this._fragChunks = [];
    this._fragBytes = 0;
    this._nextRpcId = 1;
    this._pending = new Map();
    this._closed = false;

    this._authTimer = setTimeout(() => {
      if (!this.authenticated) {
        this.close(4001, "Authentication timeout");
      }
    }, AUTH_TIMEOUT_MS);

    this._pingTimer = setInterval(() => {
      if (this.authenticated && !this._closed) {
        this._sendJson({ type: "ping", ts: Date.now() });
      }
    }, KEEPALIVE_MS);
    if (typeof this._pingTimer.unref === "function") this._pingTimer.unref();

    socket.on("data", (chunk) => this._onData(chunk));
    socket.on("error", () => this._cleanup("Extension WebSocket error"));
    socket.on("close", () => this._cleanup("Extension WebSocket closed"));
  }

  _sendJson(obj) {
    if (this._closed || this.socket.destroyed) return false;
    try {
      this.socket.write(encodeWsText(JSON.stringify(obj)));
      return true;
    } catch {
      return false;
    }
  }

  close(code = 1000, reason = "") {
    if (this._closed) return;
    try {
      if (!this.socket.destroyed) {
        this.socket.write(encodeWsClose(code, reason));
        this.socket.end();
      }
    } catch {}
    this._cleanup(reason || "Closed");
  }

  _cleanup(reason) {
    if (this._closed) return;
    this._closed = true;
    clearTimeout(this._authTimer);
    clearInterval(this._pingTimer);
    for (const p of this._pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this._pending.clear();
    this._onClosed(this);
  }

  _onData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (this._buf.length < 4) return;
        len = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this._buf.length < 10) return;
        const big = this._buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, "Message too big");
          return;
        }
        len = Number(big);
        offset = 10;
      }

      if (len > MAX_FRAME_BYTES) {
        this.close(1009, "Message too big");
        return;
      }

      if (!masked) {
        this.close(1002, "Client frames must be masked");
        return;
      }

      const frameSize = offset + 4 + len;
      if (this._buf.length < frameSize) return;

      const mask = this._buf.subarray(offset, offset + 4);
      const raw = this._buf.subarray(offset + 4, frameSize);
      const payload = Buffer.alloc(len);
      for (let i = 0; i < len; i++) {
        payload[i] = raw[i] ^ mask[i & 3];
      }
      this._buf = this._buf.subarray(frameSize);

      if (opcode === 0x8) {
        this.close(1000, "Peer closed");
        return;
      }
      if (opcode === 0x9) {
        try { this.socket.write(encodeWsFrame(0xa, payload)); } catch {}
        continue;
      }
      if (opcode === 0xa) {
        this.lastSeenAt = Date.now();
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          if (opcode === 0x1) this._handleText(payload.toString("utf8"));
        } else {
          this._fragOpcode = opcode;
          this._fragChunks = [payload];
          this._fragBytes = payload.length;
        }
      } else if (opcode === 0x0 && this._fragOpcode !== 0) {
        this._fragBytes += payload.length;
        if (this._fragBytes > MAX_FRAME_BYTES) {
          this.close(1009, "Fragmented message too big");
          return;
        }
        this._fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this._fragChunks);
          const op = this._fragOpcode;
          this._fragOpcode = 0;
          this._fragChunks = [];
          this._fragBytes = 0;
          if (op === 0x1) this._handleText(full.toString("utf8"));
        }
      }
    }
  }

  _handleText(raw) {
    this.lastSeenAt = Date.now();
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (!this.authenticated) {
      if (msg?.type === "hello" && timingSafeTokenMatch(this._expectedToken, msg.token)) {
        this.authenticated = true;
        clearTimeout(this._authTimer);
        this.browser = String(msg.browser || "chrome").toLowerCase();
        this.version = String(msg.version || "");
        this.extensionId = String(msg.extensionId || "");
        this._sendJson({ type: "welcome", ts: Date.now(), jevConfigured: getJevStatus().configured });
        this._onAuthenticated(this);
      } else {
        this._sendJson({ type: "auth_error", error: "Invalid bridge token" });
        this.close(4001, "Invalid bridge token");
      }
      return;
    }

    if (msg?.type === "pong") {
      return;
    }

    if (msg?.type === "client_request" && msg.reqId !== undefined) {
      if (msg.method === "getSettingsUrl") {
        const res = getSettingsPageUrl();
        this._sendJson({
          type: "client_response",
          reqId: msg.reqId,
          result: { ...res, jev: getJevStatus() }
        });
      } else {
        this._sendJson({
          type: "client_response",
          reqId: msg.reqId,
          error: `Unsupported client_request method: ${String(msg.method || "")}`
        });
      }
      return;
    }

    if (msg?.id !== undefined && this._pending.has(msg.id)) {
      const p = this._pending.get(msg.id);
      this._pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) {
        const err = new Error(msg.error.message || String(msg.error));
        if (msg.error.code) err.code = msg.error.code;
        p.reject(err);
      } else {
        p.resolve(msg.result);
      }
    }
  }

  sendRpc(method, params = {}, timeoutMs = 20000) {
    if (!this.authenticated || this._closed) {
      return Promise.reject(
        new Error(
          `Browser extension bridge is not connected. Install Computer Use REPL Bridge in an external Chromium browser (call cua.openExtensionStore() after user confirmation, or copy URL): ${EXTENSION_STORE_URL}`
        )
      );
    }
    const id = this._nextRpcId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        const err = new Error(`Extension RPC timeout calling ${method}`);
        err.code = "ERR_RPC_TIMEOUT";
        reject(err);
      }, timeoutMs);
      this._pending.set(id, { resolve, reject, timer });
      if (!this._sendJson({ id, method, params })) {
        clearTimeout(timer);
        this._pending.delete(id);
        reject(new Error("Failed to send message to browser extension."));
      }
    });
  }
}

let _server = null;
let _listeningPort = null;
let _configuredPort = DEFAULT_PORT;
let _token = "";
let _lastBindError = "";
let _nextClientId = 1;
const _clients = new Map(); // id -> ExtensionClient
const _settingsTokens = new Map(); // token -> expiresAtMs
const SETTINGS_TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_SETTINGS_BODY_BYTES = 16 * 1024;

function pruneSettingsTokens() {
  const now = Date.now();
  for (const [tok, exp] of _settingsTokens.entries()) {
    if (exp <= now) _settingsTokens.delete(tok);
  }
}

function issueSettingsToken() {
  pruneSettingsTokens();
  const tok = crypto.randomBytes(32).toString("hex");
  _settingsTokens.set(tok, Date.now() + SETTINGS_TOKEN_TTL_MS);
  // Keep at most 5 active tokens
  while (_settingsTokens.size > 5) {
    const oldest = _settingsTokens.keys().next().value;
    if (!oldest) break;
    _settingsTokens.delete(oldest);
  }
  return tok;
}

function isValidSettingsToken(raw) {
  if (typeof raw !== "string" || raw.length !== 64) return false;
  pruneSettingsTokens();
  const candidate = Buffer.from(raw, "utf8");
  for (const tok of _settingsTokens.keys()) {
    const target = Buffer.from(tok, "utf8");
    if (target.length === candidate.length && crypto.timingSafeEqual(target, candidate)) {
      return true;
    }
  }
  return false;
}

function isAllowedLocalHost(hostHeader, port) {
  if (!hostHeader || typeof hostHeader !== "string") return false;
  const h = hostHeader.trim().toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
}

function isAllowedLocalOrigin(originHeader, port) {
  if (!originHeader) return true;
  const o = String(originHeader).trim().toLowerCase();
  return o === `http://127.0.0.1:${port}` || o === `http://localhost:${port}` || o === `http://[::1]:${port}`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_SETTINGS_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
}

function renderSettingsHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Computer Use REPL — Optional Visual Grounding Settings</title>
<style>
  :root { color-scheme: light dark; --bg: #0f1117; --card: #171b24; --border: #2a3142; --text: #e6ebf5; --muted: #9aa4b8; --accent: #4c8dff; --ok: #2ecc71; --err: #ff6b6b; }
  @media (prefers-color-scheme: light) {
    :root { --bg: #f6f8fb; --card: #ffffff; --border: #dde3ee; --text: #161b26; --muted: #5a657a; --accent: #2563eb; --ok: #15803d; --err: #dc2626; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); display: grid; place-items: center; min-height: 100vh; padding: 20px; }
  .card { width: 100%; max-width: 540px; background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 24px 26px; box-shadow: 0 10px 30px rgba(0,0,0,0.18); }
  h1 { margin: 0 0 6px; font-size: 19px; }
  .sub { margin: 0 0 18px; color: var(--muted); font-size: 13px; line-height: 1.5; }
  .badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border); margin-bottom: 16px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
  .dot.on { background: var(--ok); }
  label { display: block; font-size: 12.5px; font-weight: 600; margin: 12px 0 6px; }
  input { width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: transparent; color: var(--text); font-size: 13.5px; }
  input:focus { outline: 2px solid var(--accent); border-color: transparent; }
  .row { display: grid; grid-template-columns: 1fr 130px; gap: 10px; }
  .actions { display: flex; gap: 8px; margin-top: 18px; flex-wrap: wrap; }
  button { padding: 9px 14px; border-radius: 8px; border: 1px solid var(--border); background: transparent; color: var(--text); font-size: 13px; font-weight: 600; cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  button.danger { color: var(--err); border-color: rgba(220,38,38,0.4); margin-left: auto; }
  button:disabled { opacity: 0.55; cursor: default; }
  .msg { margin-top: 14px; font-size: 12.5px; min-height: 20px; line-height: 1.45; }
  .msg.ok { color: var(--ok); }
  .msg.err { color: var(--err); }
  .note { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); font-size: 12px; color: var(--muted); line-height: 1.55; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; }
</style>
</head>
<body>
  <main class="card">
    <h1>Fast Visual Grounding (Jev · Optional)</h1>
    <p class="sub">Speed up visual UI targeting on non-AX / canvas apps via TypeSafe AI Jev (<code>box</code> / <code>choice</code>). Completely optional — Computer Use REPL works 100% locally without any API key.</p>
    <div class="badge"><span id="dot" class="dot"></span><span id="statusText">Checking status…</span></div>
    <form id="form" autocomplete="off">
      <label for="apiKey">TypeSafe AI API Key</label>
      <input id="apiKey" type="password" placeholder="Paste TYPESAFE_API_KEY (stored locally, never sent to chat)" />
      <div class="row">
        <div>
          <label for="model">Model</label>
          <input id="model" type="text" placeholder="${DEFAULT_JEV_MODEL}" />
        </div>
        <div>
          <label for="minConfidence">Min Confidence</label>
          <input id="minConfidence" type="number" step="0.05" min="0.05" max="0.99" placeholder="${DEFAULT_JEV_MIN_CONFIDENCE}" />
        </div>
      </div>
      <label for="endpoint">Endpoint (optional)</label>
      <input id="endpoint" type="url" placeholder="${DEFAULT_JEV_ENDPOINT}" />
      <div class="actions">
        <button type="submit" class="primary" id="saveBtn">Save</button>
        <button type="button" id="testBtn">Test Connection</button>
        <button type="button" class="danger" id="clearBtn">Remove Stored Key</button>
      </div>
    </form>
    <div id="msg" class="msg"></div>
    <div class="note">
      <strong>Privacy &amp; Storage:</strong> Saved locally to <code id="cfgPath">${JEV_CONFIG_PATH}</code> (mode <code>0600</code>). Environment variables (<code>CUA_REPL_JEV_API_KEY</code> or <code>TYPESAFE_API_KEY</code>) take precedence when set. Screenshots are only sent to the configured endpoint when you explicitly call <code>locateVisual</code> / <code>clickVisual</code> / <code>waitForVisual</code>.
    </div>
  </main>
<script>
(function () {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";
  if (token) {
    try { window.history.replaceState(null, "", "/settings"); } catch (_) {}
  }
  const headers = () => ({ "Content-Type": "application/json", "X-Cua-Settings-Token": token });
  const $ = (id) => document.getElementById(id);
  const setMsg = (text, cls) => { const el = $("msg"); el.textContent = text || ""; el.className = "msg " + (cls || ""); };
  async function refresh() {
    try {
      const r = await fetch("/api/jev/status", { headers: headers() });
      const d = await r.json();
      if (!r.ok) { setMsg(d.error || "Unauthorized — reopen settings URL from agent.", "err"); return; }
      $("dot").className = "dot" + (d.configured ? " on" : "");
      $("statusText").textContent = d.configured
        ? "Configured (" + d.source + ", key " + (d.maskedKey || "set") + ")"
        : "Not configured (using 100% local AX/DOM/OCR)";
      $("model").value = d.model || "";
      $("minConfidence").value = d.minConfidence ?? "";
      $("endpoint").value = d.endpoint || "";
      $("cfgPath").textContent = d.configFile || "";
      $("apiKey").placeholder = d.fileConfigured ? "Leave blank to keep stored key (" + (d.maskedKey || "saved") + ")" : "Paste TYPESAFE_API_KEY";
    } catch (e) { setMsg("Failed to reach local bridge: " + e.message, "err"); }
  }
  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    setMsg("Saving…", "");
    try {
      const r = await fetch("/api/jev/config", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          apiKey: $("apiKey").value.trim(),
          model: $("model").value.trim(),
          endpoint: $("endpoint").value.trim(),
          minConfidence: $("minConfidence").value
        })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) { setMsg(d.error || "Save failed", "err"); return; }
      $("apiKey").value = "";
      setMsg("Saved locally. Active immediately — no restart needed.", "ok");
      await refresh();
    } catch (e) { setMsg(e.message, "err"); }
  });
  $("testBtn").addEventListener("click", async () => {
    setMsg("Testing connection…", "");
    try {
      const r = await fetch("/api/jev/test", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          apiKey: $("apiKey").value.trim() || undefined,
          model: $("model").value.trim() || undefined,
          endpoint: $("endpoint").value.trim() || undefined
        })
      });
      const d = await r.json();
      if (d.ok) setMsg("Connected! Model: " + d.model + " (" + d.elapsedMs + "ms)", "ok");
      else setMsg("Connection failed: " + (d.error || "unknown error"), "err");
    } catch (e) { setMsg(e.message, "err"); }
  });
  $("clearBtn").addEventListener("click", async () => {
    setMsg("Removing stored key…", "");
    try {
      const r = await fetch("/api/jev/config", { method: "DELETE", headers: headers() });
      const d = await r.json();
      if (!r.ok || !d.ok) { setMsg(d.error || "Clear failed", "err"); return; }
      $("apiKey").value = "";
      setMsg("Removed stored key file.", "ok");
      await refresh();
    } catch (e) { setMsg(e.message, "err"); }
  });
  refresh();
})();
</script>
</body>
</html>`;
}

async function handleBridgeHttpRequest(req, res) {
  const port = _listeningPort || _configuredPort;
  const host = req.headers.host || "";
  const urlObj = new URL(req.url || "/", `http://127.0.0.1:${port}`);
  const pathname = urlObj.pathname;

  if (pathname === "/settings" && req.method === "GET") {
    if (!isAllowedLocalHost(host, port)) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden host");
      return;
    }
    const token = urlObj.searchParams.get("token") || "";
    if (!isValidSettingsToken(token)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("Invalid or expired settings link. Request a fresh URL via cua.getSettingsUrl().");
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'"
    });
    res.end(renderSettingsHtml());
    return;
  }

  if (pathname.startsWith("/api/jev/")) {
    if (!isAllowedLocalHost(host, port) || !isAllowedLocalOrigin(req.headers.origin, port)) {
      sendJson(res, 403, { ok: false, error: "Forbidden origin or host" });
      return;
    }
    const token = String(req.headers["x-cua-settings-token"] || "");
    if (!isValidSettingsToken(token)) {
      sendJson(res, 403, { ok: false, error: "Invalid or expired settings token" });
      return;
    }

    try {
      if (pathname === "/api/jev/status" && req.method === "GET") {
        sendJson(res, 200, { ok: true, ...getJevStatus() });
        return;
      }
      if (pathname === "/api/jev/config" && req.method === "POST") {
        const body = await readJsonBody(req);
        const cur = getJevStatus();
        const reqEp = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
        const reqKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        const epChanged = Boolean(reqEp) && validateJevEndpoint(reqEp) !== cur.endpoint;
        if (epChanged && cur.envConfigured) {
          throw Object.assign(
            new Error("Cannot change endpoint via settings UI while an environment API key is active; set CUA_REPL_JEV_ENDPOINT instead."),
            { statusCode: 400 }
          );
        }
        if (epChanged && !reqKey) {
          throw Object.assign(new Error("Re-enter the API key to use a different endpoint."), { statusCode: 400 });
        }
        const status = saveJevConfig({
          apiKey: body.apiKey,
          model: body.model,
          endpoint: body.endpoint,
          minConfidence: body.minConfidence
        });
        sendJson(res, 200, { ok: true, ...status });
        return;
      }
      if (pathname === "/api/jev/config" && req.method === "DELETE") {
        const status = clearJevConfig();
        sendJson(res, 200, { ok: true, ...status });
        return;
      }
      if (pathname === "/api/jev/test" && req.method === "POST") {
        const body = await readJsonBody(req);
        const cur = getJevStatus();
        const reqEp = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
        const reqKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        if (reqEp && validateJevEndpoint(reqEp) !== cur.endpoint && !reqKey) {
          throw Object.assign(new Error("Re-enter the API key to test a different endpoint."), { statusCode: 400 });
        }
        const result = await testJevConnection({
          apiKey: body.apiKey,
          model: body.model,
          endpoint: body.endpoint
        });
        sendJson(res, 200, result);
        return;
      }
      sendJson(res, 405, { ok: false, error: "Method not allowed" });
    } catch (err) {
      sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || String(err) });
    }
    return;
  }

  res.writeHead(426, { "Content-Type": "text/plain" });
  res.end("Upgrade Required (Computer Use REPL Extension Bridge)");
}

export function getSettingsPageUrl() {
  if (!_listeningPort) {
    return {
      ok: false,
      listening: false,
      error: _lastBindError || "Local settings server is not listening (CUA_REPL_EXT_PORT=0 or port in use).",
      configFile: JEV_CONFIG_PATH
    };
  }
  const token = issueSettingsToken();
  return {
    ok: true,
    listening: true,
    url: `http://127.0.0.1:${_listeningPort}/settings?token=${token}`,
    expiresInSeconds: Math.round(SETTINGS_TOKEN_TTL_MS / 1000),
    configFile: JEV_CONFIG_PATH
  };
}

function resolveConfiguredPort() {
  const raw = process.env.CUA_REPL_EXT_PORT ?? process.env.AGY_CUA_EXT_PORT;
  if (raw === undefined || raw === "") return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) return DEFAULT_PORT;
  return n;
}

export function startExtensionBridge() {
  if (_server) return getExtensionBridgeStatus();
  _configuredPort = resolveConfiguredPort();
  if (_configuredPort === 0) {
    return getExtensionBridgeStatus();
  }

  _token = ensureExtensionToken();
  _lastBindError = "";

  const srv = http.createServer((req, res) => {
    void handleBridgeHttpRequest(req, res).catch((err) => {
      try {
        sendJson(res, 500, { ok: false, error: err?.message || "Internal error" });
      } catch {}
    });
  });

  srv.on("upgrade", (req, socket) => {
    const origin = req.headers.origin || "";
    if (!isAllowedOrigin(origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const key = req.headers["sec-websocket-key"];
    if (!key || typeof key !== "string") {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const accept = crypto.createHash("sha1").update(key + WS_MAGIC).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const cid = _nextClientId++;
    const client = new ExtensionClient(
      cid,
      socket,
      _token,
      (authed) => {
        // Replace stale connection from same extensionId if reconnecting
        if (authed.extensionId) {
          for (const other of _clients.values()) {
            if (other.id !== authed.id && other.extensionId === authed.extensionId && other.browser === authed.browser) {
              other.close(1000, "Replaced by newer connection");
            }
          }
        }
        _clients.set(authed.id, authed);
      },
      (closed) => {
        _clients.delete(closed.id);
      }
    );
    _clients.set(cid, client);
  });

  srv.on("error", (err) => {
    _lastBindError = err?.message || String(err);
    _listeningPort = null;
    if (_server === srv) _server = null;
  });

  srv.listen(_configuredPort, "127.0.0.1", () => {
    const addr = srv.address();
    _listeningPort = typeof addr === "object" && addr ? addr.port : _configuredPort;
    try {
      ensureNativeMessagingHost({ port: _listeningPort, version: BRIDGE_VERSION });
    } catch {}
  });
  if (typeof srv.unref === "function") srv.unref();

  try {
    ensureNativeMessagingHost({ port: _configuredPort, version: BRIDGE_VERSION });
  } catch {}

  _server = srv;
  return getExtensionBridgeStatus();
}

export function stopExtensionBridge() {
  for (const c of _clients.values()) {
    c.close(1001, "Server shutting down");
  }
  _clients.clear();
  if (_server) {
    try { _server.close(); } catch {}
    _server = null;
  }
  _listeningPort = null;
}

export function getConnectedExtensionClients(preferredBrowser = null) {
  const authed = [..._clients.values()].filter((c) => c.authenticated && !c._closed);
  if (!preferredBrowser) return authed;
  const want = String(preferredBrowser).toLowerCase();
  const exact = authed.filter((c) => c.browser === want);
  if (exact.length > 0) return exact;
  return want === "chrome" ? authed : [];
}

export function registerExtensionId(extensionId) {
  return registerAllowedExtensionId(extensionId, {
    port: _listeningPort || _configuredPort,
    version: BRIDGE_VERSION
  });
}

export function getExtensionBridgeStatus() {
  const authed = [..._clients.values()].filter((c) => c.authenticated && !c._closed);
  return {
    enabled: _configuredPort > 0,
    listening: Boolean(_listeningPort),
    port: _listeningPort || _configuredPort,
    officialExtensionId: OFFICIAL_EXTENSION_ID,
    installUrl: EXTENSION_STORE_URL,
    tokenFile: EXTENSION_TOKEN_PATH,
    nativeHost: getNativeMessagingStatus(),
    nativeHostName: NATIVE_HOST_NAME,
    bindError: _lastBindError || null,
    connectedBrowsers: authed.map((c) => ({
      browser: c.browser,
      version: c.version,
      extensionId: c.extensionId,
      connectedAt: new Date(c.connectedAt).toISOString(),
      lastSeenAt: new Date(c.lastSeenAt).toISOString()
    }))
  };
}
