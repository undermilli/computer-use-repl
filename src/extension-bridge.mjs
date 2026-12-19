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

export { OFFICIAL_EXTENSION_ID, EXTENSION_STORE_URL };

const BRIDGE_VERSION = "1.1.12";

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
        this._sendJson({ type: "welcome", ts: Date.now() });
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

  const srv = http.createServer((_req, res) => {
    res.writeHead(426, { "Content-Type": "text/plain" });
    res.end("Upgrade Required (Computer Use REPL Extension Bridge)");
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
