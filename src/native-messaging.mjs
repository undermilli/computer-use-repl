// Cross-platform Chrome Native Messaging Host auto-installer for Computer Use REPL Bridge.
// Enables zero-copy automatic pairing: Chromium verifies the extension ID via `allowed_origins`
// and fetches the local port + 256-bit shared token once over stdio, then connects over
// ws://127.0.0.1:<port>/ (avoiding the 1 MiB Native Messaging frame limit for large screenshots).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { STATE_DIR, ensureStateDir } from "./guardian-client.mjs";

export const NATIVE_HOST_NAME = "com.undermilli.computer_use_repl";
export const NATIVE_HOST_DESCRIPTION = "Computer Use REPL Bridge local pairing host";

// Official published Chromium extension IDs (Chrome Web Store / Edge Add-ons).
export const OFFICIAL_EXTENSION_ID = "lfgcjpbmjdmgaopajdlhkhfbhgkihdfk";
export const OFFICIAL_EXTENSION_IDS = [OFFICIAL_EXTENSION_ID];
export const EXTENSION_STORE_URL =
  `https://chromewebstore.google.com/detail/computer-use-repl-bridge/${OFFICIAL_EXTENSION_ID}`;

export const EXTENSION_ID_RE = /^[a-p]{32}$/;
export const BRIDGE_CONFIG_PATH = path.join(STATE_DIR, "extension-config.json");
export const ALLOWED_IDS_PATH = path.join(STATE_DIR, "extension-allowed-ids.json");

function isDisabledByEnv() {
  const v = String(
    process.env.CUA_REPL_DISABLE_NATIVE_HOST ?? process.env.AGY_CUA_DISABLE_NATIVE_HOST ?? ""
  ).trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function normalizeExtensionId(raw) {
  const s = String(raw || "").trim().toLowerCase();
  const match = s.match(/^chrome-extension:\/\/([a-p]{32})\/?$/);
  const id = match ? match[1] : s;
  return EXTENSION_ID_RE.test(id) ? id : null;
}

function readStoredAllowedIds() {
  try {
    if (!fs.existsSync(ALLOWED_IDS_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(ALLOWED_IDS_PATH, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeExtensionId).filter(Boolean);
  } catch {
    return [];
  }
}

export function collectAllowedExtensionIds() {
  const out = new Set();
  for (const id of OFFICIAL_EXTENSION_IDS) {
    const n = normalizeExtensionId(id);
    if (n) out.add(n);
  }
  const envRaw =
    process.env.CUA_REPL_EXTENSION_IDS || process.env.AGY_CUA_EXTENSION_IDS || "";
  if (envRaw) {
    for (const part of envRaw.split(/[\s,;]+/)) {
      const n = normalizeExtensionId(part);
      if (n) out.add(n);
    }
  }
  for (const id of readStoredAllowedIds()) {
    out.add(id);
  }
  return [...out];
}

function writeAtomic(filePath, content, mode = 0o600) {
  try {
    if (fs.existsSync(filePath) && fs.readFileSync(filePath, "utf8") === content) {
      return;
    }
  } catch {}
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, content, { mode });
  try { fs.chmodSync(tmp, mode); } catch {}
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    // Windows fallback if destination is momentarily locked by another reader
    try { fs.writeFileSync(filePath, content, { mode }); } finally {
      try { fs.unlinkSync(tmp); } catch {}
    }
    if (!fs.existsSync(filePath)) throw err;
  }
}

function shellSingleQuote(str) {
  return `'${String(str).replace(/'/g, "'\\''")}'`;
}

function buildNativeHostScriptSource(stateDir, hostName) {
  return `// Auto-generated short-lived Native Messaging Host for ${hostName}
// Reads 1 length-prefixed JSON request from stdin, replies with localhost bridge config, and exits.
import fs from "node:fs";
import path from "node:path";

const STATE_DIR = ${JSON.stringify(stateDir)};
const HOST_NAME = ${JSON.stringify(hostName)};
const TOKEN_PATH = path.join(STATE_DIR, "extension-token.txt");
const CONFIG_PATH = path.join(STATE_DIR, "extension-config.json");
const MAX_REQ_BYTES = 65536;

function sendMessageAndExit(obj) {
  const payload = Buffer.from(JSON.stringify(obj), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  const frame = Buffer.concat([header, payload]);
  // Windows stdout pipes are asynchronous in libuv; wait for flush callback before exiting.
  const guard = setTimeout(() => process.exit(0), 1500);
  if (typeof guard.unref === "function") guard.unref();
  process.stdout.end(frame, () => {
    clearTimeout(guard);
    process.exit(0);
  });
}

function readBridgeConfig() {
  let port = 19222;
  let version = "";
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      const p = Number(cfg?.port);
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) port = p;
      if (typeof cfg?.version === "string") version = cfg.version;
    }
  } catch {}
  let token = "";
  try {
    if (fs.existsSync(TOKEN_PATH)) {
      token = fs.readFileSync(TOKEN_PATH, "utf8").trim();
    }
  } catch {}
  if (token.length < 16) {
    return { ok: false, error: "token_not_initialized", port, host: "127.0.0.1", hostName: HOST_NAME };
  }
  return { ok: true, host: "127.0.0.1", port, token, version, hostName: HOST_NAME };
}

function handleRequest(msg) {
  const type = String(msg?.type || "get_config");
  if (type === "ping") {
    return { ok: true, pong: true, hostName: HOST_NAME };
  }
  if (type === "get_config") {
    return readBridgeConfig();
  }
  return { ok: false, error: "unknown_request_type" };
}

let buf = Buffer.alloc(0);
let handled = false;
const timer = setTimeout(() => {
  if (!handled) process.exit(0);
}, 3000);
if (typeof timer.unref === "function") timer.unref();

process.stdin.on("data", (chunk) => {
  if (handled) return;
  buf = Buffer.concat([buf, chunk]);
  if (buf.length < 4) return;
  const len = buf.readUInt32LE(0);
  if (len > MAX_REQ_BYTES) {
    handled = true;
    sendMessageAndExit({ ok: false, error: "request_too_large" });
    return;
  }
  if (buf.length < 4 + len) return;
  handled = true;
  clearTimeout(timer);
  let req = {};
  try {
    req = len > 0 ? JSON.parse(buf.subarray(4, 4 + len).toString("utf8")) : {};
  } catch {
    sendMessageAndExit({ ok: false, error: "invalid_json" });
    return;
  }
  sendMessageAndExit(handleRequest(req));
});

process.stdin.on("end", () => {
  if (!handled) process.exit(0);
});
process.stdin.resume();
`;
}

function getPosixBrowserManifestDirs() {
  const home = os.homedir();
  if (process.platform === "darwin") {
    const appSupport = path.join(home, "Library", "Application Support");
    return [
      { browser: "chrome", base: path.join(appSupport, "Google", "Chrome") },
      { browser: "chrome-beta", base: path.join(appSupport, "Google", "Chrome Beta") },
      { browser: "chrome-canary", base: path.join(appSupport, "Google", "Chrome Canary") },
      { browser: "chromium", base: path.join(appSupport, "Chromium") },
      { browser: "edge", base: path.join(appSupport, "Microsoft Edge") },
      { browser: "brave", base: path.join(appSupport, "BraveSoftware", "Brave-Browser") },
      { browser: "arc", base: path.join(appSupport, "Arc", "User Data") },
      { browser: "vivaldi", base: path.join(appSupport, "Vivaldi") },
      { browser: "opera", base: path.join(appSupport, "com.operasoftware.Opera") },
      { browser: "whale", base: path.join(appSupport, "Naver", "Whale") }
    ];
  }
  // Linux fallback
  const cfg = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return [
    { browser: "chrome", base: path.join(cfg, "google-chrome") },
    { browser: "chromium", base: path.join(cfg, "chromium") },
    { browser: "edge", base: path.join(cfg, "microsoft-edge") },
    { browser: "brave", base: path.join(cfg, "BraveSoftware", "Brave-Browser") },
    { browser: "vivaldi", base: path.join(cfg, "vivaldi") }
  ];
}

function getWindowsRegistryTargets() {
  return [
    { browser: "chrome", parent: "HKCU\\Software\\Google\\Chrome", always: true },
    { browser: "edge", parent: "HKCU\\Software\\Microsoft\\Edge", always: true },
    { browser: "brave", parent: "HKCU\\Software\\BraveSoftware\\Brave-Browser", always: false },
    { browser: "chromium", parent: "HKCU\\Software\\Chromium", always: false },
    { browser: "vivaldi", parent: "HKCU\\Software\\Vivaldi", always: false },
    { browser: "opera", parent: "HKCU\\Software\\Opera Software\\Opera Stable", always: false },
    { browser: "whale", parent: "HKCU\\Software\\Naver\\Whale", always: false }
  ];
}

function hasWindowsRegistryKey(keyPath) {
  try {
    execFileSync("reg", ["query", keyPath], {
      stdio: "ignore",
      windowsHide: true,
      timeout: 2000
    });
    return true;
  } catch {
    return false;
  }
}

export function writeBridgeConfig({ port, version = "" } = {}) {
  ensureStateDir();
  const payload = {
    host: "127.0.0.1",
    port: Number(port) || 19222,
    version: String(version || ""),
    updatedAt: new Date().toISOString()
  };
  writeAtomic(BRIDGE_CONFIG_PATH, JSON.stringify(payload, null, 2) + "\n", 0o600);
  return payload;
}

let _lastStatus = {
  installed: false,
  hostName: NATIVE_HOST_NAME,
  allowedIds: [],
  manifests: [],
  launcherPath: null,
  reason: "not_initialized",
  errors: []
};

export function getNativeMessagingStatus() {
  return { ..._lastStatus, allowedIds: [..._lastStatus.allowedIds], manifests: [..._lastStatus.manifests], errors: [..._lastStatus.errors] };
}

export function ensureNativeMessagingHost({ port = 19222, version = "", customManifestDir = null } = {}) {
  try {
    writeBridgeConfig({ port, version });
  } catch {}

  if (isDisabledByEnv()) {
    _lastStatus = {
      installed: false,
      hostName: NATIVE_HOST_NAME,
      allowedIds: [],
      manifests: [],
      launcherPath: null,
      reason: "disabled_by_env",
      errors: []
    };
    return getNativeMessagingStatus();
  }

  const allowedIds = collectAllowedExtensionIds();
  if (allowedIds.length === 0) {
    _lastStatus = {
      installed: false,
      hostName: NATIVE_HOST_NAME,
      allowedIds: [],
      manifests: [],
      launcherPath: null,
      reason: "no_allowed_extension_ids",
      errors: []
    };
    return getNativeMessagingStatus();
  }

  const errors = [];
  const manifests = [];
  const allowedOrigins = allowedIds.map((id) => `chrome-extension://${id}/`);

  try {
    ensureStateDir();
    const scriptPath = path.join(STATE_DIR, "native-host.mjs");
    writeAtomic(scriptPath, buildNativeHostScriptSource(STATE_DIR, NATIVE_HOST_NAME), 0o600);

    const nodeBin = process.execPath;
    let launcherPath;

    if (process.platform === "win32") {
      launcherPath = path.join(STATE_DIR, "native-host.cmd");
      const safeNode = nodeBin.replace(/"/g, "").replace(/%/g, "%%");
      const safeScript = scriptPath.replace(/"/g, "").replace(/%/g, "%%");
      const cmdContent = `@echo off\r\n"${safeNode}" "${safeScript}"\r\n`;
      writeAtomic(launcherPath, cmdContent, 0o600);

      const manifestObj = {
        name: NATIVE_HOST_NAME,
        description: NATIVE_HOST_DESCRIPTION,
        path: launcherPath,
        type: "stdio",
        allowed_origins: allowedOrigins
      };
      const manifestPath = customManifestDir
        ? path.join(customManifestDir, `${NATIVE_HOST_NAME}.json`)
        : path.join(STATE_DIR, `${NATIVE_HOST_NAME}.json`);
      writeAtomic(manifestPath, JSON.stringify(manifestObj, null, 2) + "\n", 0o644);

      if (customManifestDir) {
        manifests.push(manifestPath);
      } else {
        for (const t of getWindowsRegistryTargets()) {
          try {
            if (!t.always && !hasWindowsRegistryKey(t.parent)) continue;
            const key = `${t.parent}\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`;
            execFileSync("reg", ["add", key, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"], {
              stdio: "ignore",
              windowsHide: true,
              timeout: 3000
            });
            manifests.push(key);
          } catch (err) {
            errors.push(`${t.browser}: ${err?.message || String(err)}`);
          }
        }
      }
    } else {
      launcherPath = path.join(STATE_DIR, "native-host.sh");
      const shContent = `#!/bin/sh\nexec ${shellSingleQuote(nodeBin)} ${shellSingleQuote(scriptPath)}\n`;
      writeAtomic(launcherPath, shContent, 0o700);

      const manifestObj = {
        name: NATIVE_HOST_NAME,
        description: NATIVE_HOST_DESCRIPTION,
        path: launcherPath,
        type: "stdio",
        allowed_origins: allowedOrigins
      };
      const manifestJson = JSON.stringify(manifestObj, null, 2) + "\n";

      if (customManifestDir) {
        const dest = path.join(customManifestDir, `${NATIVE_HOST_NAME}.json`);
        writeAtomic(dest, manifestJson, 0o644);
        manifests.push(dest);
      } else {
        for (const t of getPosixBrowserManifestDirs()) {
          try {
            if (!fs.existsSync(t.base)) continue;
            const dest = path.join(t.base, "NativeMessagingHosts", `${NATIVE_HOST_NAME}.json`);
            writeAtomic(dest, manifestJson, 0o644);
            manifests.push(dest);
          } catch (err) {
            errors.push(`${t.browser}: ${err?.message || String(err)}`);
          }
        }
      }
    }

    _lastStatus = {
      installed: manifests.length > 0,
      hostName: NATIVE_HOST_NAME,
      allowedIds,
      manifests,
      launcherPath,
      reason: manifests.length > 0 ? "ok" : "no_chromium_browser_profiles_found",
      errors
    };
  } catch (err) {
    errors.push(err?.message || String(err));
    _lastStatus = {
      installed: false,
      hostName: NATIVE_HOST_NAME,
      allowedIds,
      manifests,
      launcherPath: null,
      reason: "install_error",
      errors
    };
  }

  return getNativeMessagingStatus();
}

export function registerAllowedExtensionId(rawId, { port = 19222, version = "", customManifestDir = null } = {}) {
  const id = normalizeExtensionId(rawId);
  if (!id) {
    throw new Error("Invalid Chromium extension ID. Expected a 32-character lowercase [a-p] ID.");
  }
  ensureStateDir();
  const current = new Set(readStoredAllowedIds());
  current.add(id);
  writeAtomic(ALLOWED_IDS_PATH, JSON.stringify([...current], null, 2) + "\n", 0o600);
  const nativeHost = ensureNativeMessagingHost({ port, version, customManifestDir });
  return { ok: true, extensionId: id, nativeHost };
}
