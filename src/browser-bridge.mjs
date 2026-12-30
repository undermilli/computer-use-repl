import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify, types } from "node:util";
import {
  OFFICIAL_EXTENSION_ID,
  EXTENSION_STORE_URL,
  getConnectedExtensionClients,
  getExtensionBridgeStatus,
  registerExtensionId
} from "./extension-bridge.mjs";
import { locateVisualElements, checkVisualCondition } from "./jev-client.mjs";

export { OFFICIAL_EXTENSION_ID, EXTENSION_STORE_URL };

const MIME_BY_EXT = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".heic": "image/heic",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".htm": "text/html",
  ".md": "text/markdown",
  ".zip": "application/zip",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".hwp": "application/x-hwp",
  ".hwpx": "application/hwp+zip",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg"
};

function guessMimeType(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function extensionInstallHint(actionLabel, extra = "") {
  const suffix = extra ? ` ${extra}` : "";
  return (
    `${actionLabel} requires the Computer Use REPL Bridge extension (zero-prompt, auto-paired) or CDP. ` +
    `Offer to open the install page in the user's external Chromium browser via cua.openExtensionStore() ` +
    `(call after user agrees), or show this plain URL in a copyable code block for Chrome/Edge/Brave ` +
    `(do not click inside an embedded webview): ${EXTENSION_STORE_URL}${suffix}`
  );
}

const CHROMIUM_BROWSER_ORDER = ["chrome", "edge", "brave", "arc", "whale", "vivaldi", "opera", "chromium"];

const MACOS_CHROMIUM_APPS = {
  chrome: ["Google Chrome"],
  edge: ["Microsoft Edge"],
  brave: ["Brave Browser"],
  arc: ["Arc"],
  whale: ["Whale"],
  vivaldi: ["Vivaldi"],
  opera: ["Opera"],
  chromium: ["Chromium"]
};

const WINDOWS_CHROMIUM_REL_PATHS = {
  chrome: ["Google\\Chrome\\Application\\chrome.exe"],
  edge: ["Microsoft\\Edge\\Application\\msedge.exe"],
  brave: ["BraveSoftware\\Brave-Browser\\Application\\brave.exe"],
  arc: ["Arc\\Application\\Arc.exe"],
  whale: ["Naver\\Naver Whale\\Application\\whale.exe"],
  vivaldi: ["Vivaldi\\Application\\vivaldi.exe"],
  opera: ["Programs\\Opera\\opera.exe", "Opera\\opera.exe"],
  chromium: ["Chromium\\Application\\chrome.exe"]
};

const LINUX_CHROMIUM_BINS = {
  chrome: ["google-chrome", "google-chrome-stable"],
  edge: ["microsoft-edge", "microsoft-edge-stable"],
  brave: ["brave-browser"],
  vivaldi: ["vivaldi"],
  opera: ["opera"],
  chromium: ["chromium", "chromium-browser"]
};

export function detectExternalChromium({ browser = null, runningApps = [], platform = process.platform, existsSync = fs.existsSync, env = process.env } = {}) {
  const preferred = browser ? normalizeBrowserName(browser) : null;
  const wantOrder = [];
  if (preferred && CHROMIUM_BROWSER_ORDER.includes(preferred)) {
    wantOrder.push(preferred);
  }
  // Prefer an already-running Chromium browser before falling through install order
  const runningNames = new Set(
    (runningApps || [])
      .map((a) => String(a?.name || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const runningBundles = new Set(
    (runningApps || [])
      .map((a) => String(a?.bundleId || "").trim().toLowerCase())
      .filter(Boolean)
  );
  for (const key of CHROMIUM_BROWSER_ORDER) {
    if (wantOrder.includes(key)) continue;
    const appLabel = (BROWSER_APP_NAMES[key] || key).toLowerCase();
    const isRunning =
      runningNames.has(appLabel) ||
      runningNames.has(key) ||
      [...runningNames].some((n) => n.includes(appLabel)) ||
      [...runningBundles].some((b) => b.includes(key));
    if (isRunning) wantOrder.push(key);
  }
  for (const key of CHROMIUM_BROWSER_ORDER) {
    if (!wantOrder.includes(key)) wantOrder.push(key);
  }

  if (platform === "darwin") {
    const home = env.HOME || os.homedir();
    const dirs = ["/Applications", path.join(home, "Applications")];
    for (const key of wantOrder) {
      for (const appName of MACOS_CHROMIUM_APPS[key] || []) {
        for (const dir of dirs) {
          const full = path.join(dir, `${appName}.app`);
          if (existsSync(full)) {
            return { browser: key, appName, appPath: full, fallbackDefault: false };
          }
        }
      }
    }
    return { browser: null, appName: null, appPath: null, fallbackDefault: true };
  }

  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean);
    for (const key of wantOrder) {
      for (const rel of WINDOWS_CHROMIUM_REL_PATHS[key] || []) {
        for (const root of roots) {
          const full = path.win32.join(root, rel);
          if (existsSync(full)) {
            return { browser: key, appName: BROWSER_APP_NAMES[key] || key, appPath: full, fallbackDefault: false };
          }
        }
      }
    }
    return { browser: null, appName: null, appPath: null, fallbackDefault: true };
  }

  const pathDirs = String(env.PATH || "").split(":").filter(Boolean);
  for (const key of wantOrder) {
    for (const bin of LINUX_CHROMIUM_BINS[key] || []) {
      for (const dir of pathDirs) {
        const full = path.join(dir, bin);
        if (existsSync(full)) {
          return { browser: key, appName: BROWSER_APP_NAMES[key] || key, appPath: full, fallbackDefault: false };
        }
      }
    }
  }
  return { browser: null, appName: null, appPath: null, fallbackDefault: true };
}

export async function openExtensionStoreInExternalBrowser(opts = {}) {
  const targetUrl = String(opts.url || EXTENSION_STORE_URL).trim();
  const isLocalSettings = /^http:\/\/127\.0\.0\.1:\d{1,5}\/settings\?token=[a-f0-9]{64}$/.test(targetUrl);
  if (!isLocalSettings && !/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~:/?#@+,=-]*)?$/i.test(targetUrl)) {
    throw new Error("Invalid browser URL.");
  }
  const parsedUrl = new URL(targetUrl);
  if (!isLocalSettings && parsedUrl.protocol !== "https:") {
    throw new Error("Browser URL must use https:.");
  }
  const activate = opts.activate !== false;
  const preferred = opts.browser ? normalizeBrowserName(opts.browser) : null;
  const note =
    preferred === "safari"
      ? "Safari does not support Chrome Web Store extensions; opening in an external Chromium browser instead."
      : null;
  const detected = detectExternalChromium({ browser: preferred, runningApps: opts.runningApps || [] });

  if (opts.dryRun) {
    return { ok: true, dryRun: true, url: targetUrl, activate, ...detected, ...(note ? { note } : {}) };
  }

  if (IS_MACOS) {
    const args = [];
    if (!activate) args.push("-g");
    if (detected.appPath) {
      args.push("-a", detected.appPath);
    }
    args.push(targetUrl);
    await execFileAsync("open", args, { timeout: 10000 });
  } else if (IS_WINDOWS) {
    if (detected.appPath) {
      const child = spawn(detected.appPath, [targetUrl], {
        detached: true,
        stdio: "ignore",
        windowsHide: !activate
      });
      child.unref();
    } else {
      await execFileAsync("cmd.exe", ["/d", "/c", "start", "", targetUrl], { timeout: 10000, windowsHide: true });
    }
  } else {
    const cmd = detected.appPath || "xdg-open";
    const child = spawn(cmd, [targetUrl], { detached: true, stdio: "ignore" });
    child.unref();
  }

  return {
    ok: true,
    url: targetUrl,
    activate,
    browser: detected.browser || "default",
    appName: detected.appName || "OS default browser",
    appPath: detected.appPath,
    fallbackDefault: detected.fallbackDefault,
    officialExtensionId: OFFICIAL_EXTENSION_ID,
    ...(note ? { note } : {})
  };
}

const execFileAsync = promisify(execFile);
const IS_WINDOWS = process.platform === "win32";
const IS_MACOS = process.platform === "darwin";

const BROWSER_APP_NAMES = {
  chrome: "Google Chrome",
  "google chrome": "Google Chrome",
  safari: "Safari",
  edge: "Microsoft Edge",
  "microsoft edge": "Microsoft Edge",
  arc: "Arc",
  brave: "Brave Browser",
  "brave browser": "Brave Browser",
  whale: "Whale",
  vivaldi: "Vivaldi",
  opera: "Opera",
  chromium: "Chromium"
};

const WINDOWS_BROWSER_PROCESS_MAP = {
  chrome: ["chrome", "chrome.exe"],
  edge: ["msedge", "msedge.exe"],
  brave: ["brave", "brave.exe"],
  chromium: ["chromium", "chromium.exe"]
};

const CDP_MODIFIER_BITS = {
  alt: 1,
  opt: 1,
  option: 1,
  ctrl: 2,
  control: 2,
  meta: 4,
  cmd: 4,
  command: 4,
  win: 4,
  super: 4,
  shift: 8
};

const CDP_SPECIAL_KEYS = {
  enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  return: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", vk: 9 },
  backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  delete: { key: "Delete", code: "Delete", vk: 46 },
  escape: { key: "Escape", code: "Escape", vk: 27 },
  esc: { key: "Escape", code: "Escape", vk: 27 },
  space: { key: " ", code: "Space", vk: 32, text: " " },
  up: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  down: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  left: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  right: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  home: { key: "Home", code: "Home", vk: 36 },
  end: { key: "End", code: "End", vk: 35 },
  pageup: { key: "PageUp", code: "PageUp", vk: 33 },
  pagedown: { key: "PageDown", code: "PageDown", vk: 34 }
};

function normalizeBrowserName(name = "chrome") {
  const key = String(name || "chrome").trim().toLowerCase();
  if (key.includes("safari")) return "safari";
  if (key.includes("edge") || key.includes("msedge")) return "edge";
  if (key.includes("arc")) return "arc";
  if (key.includes("brave")) return "brave";
  if (key.includes("whale")) return "whale";
  if (key.includes("vivaldi")) return "vivaldi";
  if (key.includes("opera") || key.includes("opr")) return "opera";
  if (key.includes("chromium")) return "chromium";
  return "chrome";
}

function appNameForBrowser(browserKey) {
  if (IS_WINDOWS) {
    if (browserKey === "edge") return "msedge";
    if (browserKey === "brave") return "brave";
    if (browserKey === "chromium") return "chromium";
    return "chrome";
  }
  return BROWSER_APP_NAMES[browserKey] || "Google Chrome";
}

function detectBrowserFromCdpVersion(versionStr = "") {
  const v = String(versionStr).toLowerCase();
  if (v.includes("edg/") || v.includes("edge")) return "edge";
  if (v.includes("brave")) return "brave";
  return "chrome";
}

function isActivePortEnabled() {
  const raw = process.env.CUA_REPL_CDP_ACTIVE_PORT ?? process.env.AGY_CUA_CDP_ACTIVE_PORT;
  if (raw === undefined || raw === "") return true;
  return !["0", "false", "no", "off"].includes(String(raw).trim().toLowerCase());
}

function activePortConnectTimeoutMs() {
  const raw = Number(process.env.CUA_REPL_CDP_CONNECT_TIMEOUT_MS || process.env.AGY_CUA_CDP_CONNECT_TIMEOUT_MS || 30000);
  return Number.isFinite(raw) && raw >= 200 ? raw : 30000;
}

function candidateActivePortFiles(browserKey) {
  const explicit = process.env.CUA_REPL_CDP_ACTIVE_PORT_FILE || process.env.AGY_CUA_CDP_ACTIVE_PORT_FILE;
  if (explicit) {
    return [{ browser: browserKey || "chrome", filePath: explicit }];
  }

  const home = os.homedir();
  const out = [];
  const add = (browser, filePath) => {
    if (!browserKey || browserKey === browser) out.push({ browser, filePath });
  };

  if (IS_MACOS) {
    const appSupport = path.join(home, "Library", "Application Support");
    add("chrome", path.join(appSupport, "Google", "Chrome", "DevToolsActivePort"));
    add("chrome", path.join(appSupport, "Google", "Chrome Canary", "DevToolsActivePort"));
    add("edge", path.join(appSupport, "Microsoft Edge", "DevToolsActivePort"));
    add("brave", path.join(appSupport, "BraveSoftware", "Brave-Browser", "DevToolsActivePort"));
    add("arc", path.join(appSupport, "Arc", "User Data", "DevToolsActivePort"));
    add("chromium", path.join(appSupport, "Chromium", "DevToolsActivePort"));
  } else if (IS_WINDOWS) {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    add("chrome", path.join(localAppData, "Google", "Chrome", "User Data", "DevToolsActivePort"));
    add("edge", path.join(localAppData, "Microsoft", "Edge", "User Data", "DevToolsActivePort"));
    add("brave", path.join(localAppData, "BraveSoftware", "Brave-Browser", "User Data", "DevToolsActivePort"));
    add("chromium", path.join(localAppData, "Chromium", "User Data", "DevToolsActivePort"));
  }
  return out;
}

function readActivePortEntry(browser, filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return null;
    const port = Number(lines[0]);
    const wsPath = lines[1];
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    if (!wsPath.startsWith("/")) return null;
    return {
      browser,
      filePath,
      port,
      wsPath,
      wsUrl: `ws://127.0.0.1:${port}${wsPath}`
    };
  } catch {
    return null;
  }
}

export function detectAvailableActivePorts(preferredBrowser = null) {
  if (!isActivePortEnabled()) return [];
  const found = [];
  const seen = new Set();
  for (const cand of candidateActivePortFiles(preferredBrowser)) {
    const entry = readActivePortEntry(cand.browser, cand.filePath);
    if (!entry) continue;
    const key = `${entry.browser}:${entry.port}:${entry.wsPath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(entry);
  }
  return found;
}

async function runOsascript(script) {
  const { stdout } = await execFileAsync("osascript", ["-e", script], {
    timeout: 12000,
    maxBuffer: 8 * 1024 * 1024
  });
  return stdout.trim();
}

function escapeAppleScriptString(str) {
  return String(str).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// MARK: - Persistent Browser-Level CDP Client (DevToolsActivePort, concurrent multi-tab)

const _browserCdpClients = new Map(); // key: browser -> BrowserCdpClient
const _browserCdpCooldown = new Map(); // key: wsUrl -> timestamp ms (Infinity = once per session until resetBrowserCdp)
const CDP_COOLDOWN_MS = Number.POSITIVE_INFINITY;

class BrowserCdpClient {
  constructor(entry) {
    this.browser = entry.browser;
    this.port = entry.port;
    this.wsUrl = entry.wsUrl;
    this.filePath = entry.filePath;
    this._ws = null;
    this._connecting = null;
    this._nextId = 1;
    this._pending = new Map(); // id -> { resolve, reject, timer }
    this._sessions = new Map(); // targetId -> sessionId
    this._attaching = new Map(); // targetId -> Promise<sessionId>
  }

  isOpen() {
    return Boolean(this._ws && this._ws.readyState === 1);
  }

  async connect(timeoutMs = activePortConnectTimeoutMs()) {
    if (this.isOpen()) return this;
    if (this._connecting) return this._connecting;

    this._connecting = new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(this.wsUrl);
      } catch (err) {
        this._connecting = null;
        reject(err);
        return;
      }

      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this._connecting = null;
        try { ws.close(); } catch {}
        reject(new Error(`CDP browser WebSocket connect timed out after ${timeoutMs}ms (approve Chrome's remote debugging prompt if shown).`));
      }, timeoutMs);

      ws.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this._ws = ws;
        this._connecting = null;
        _browserCdpCooldown.delete(this.wsUrl);
        resolve(this);
      });

      ws.addEventListener("message", (ev) => {
        let msg;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.id && this._pending.has(msg.id)) {
          const p = this._pending.get(msg.id);
          this._pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result);
          return;
        }
        if (msg.method === "Target.detachedFromTarget" && msg.params?.sessionId) {
          for (const [tid, sid] of this._sessions.entries()) {
            if (sid === msg.params.sessionId) this._sessions.delete(tid);
          }
        } else if (msg.method === "Target.targetDestroyed" && msg.params?.targetId) {
          this._sessions.delete(msg.params.targetId);
        }
      });

      const handleDisconnect = (reason) => {
        clearTimeout(timer);
        if (this._ws === ws) this._ws = null;
        this._sessions.clear();
        this._attaching.clear();
        for (const p of this._pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error(reason));
        }
        this._pending.clear();
        if (!settled) {
          settled = true;
          this._connecting = null;
          reject(new Error(reason));
        }
      };

      ws.addEventListener("error", (ev) => {
        handleDisconnect(`CDP WebSocket error: ${ev?.message || "connection rejected or unavailable"}`);
      });
      ws.addEventListener("close", () => {
        handleDisconnect("CDP browser WebSocket closed");
      });
    });

    return this._connecting;
  }

  async send(method, params = {}, { sessionId = null, timeoutMs = 15000 } = {}) {
    await this.connect();
    const id = this._nextId++;
    const payload = sessionId ? { id, sessionId, method, params } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, timeoutMs);
      this._pending.set(id, { resolve, reject, timer });
      try {
        this._ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this._pending.delete(id);
        reject(err);
      }
    });
  }

  async getPageSession(targetId) {
    const cached = this._sessions.get(targetId);
    if (cached && this.isOpen()) return cached;
    if (this._attaching.has(targetId)) return this._attaching.get(targetId);

    const p = this.send("Target.attachToTarget", { targetId, flatten: true }, { timeoutMs: 10000 })
      .then((res) => {
        const sid = res?.sessionId;
        if (!sid) throw new Error(`Failed to attach CDP session for target ${targetId}`);
        this._sessions.set(targetId, sid);
        return sid;
      })
      .finally(() => {
        this._attaching.delete(targetId);
      });
    this._attaching.set(targetId, p);
    return p;
  }

  async sendToTarget(targetId, method, params = {}, timeoutMs = 15000) {
    let sessionId = await this.getPageSession(targetId);
    try {
      return await this.send(method, params, { sessionId, timeoutMs });
    } catch (err) {
      const msg = String(err?.message || "");
      if (msg.includes("Session with given id not found") || msg.includes("Target closed")) {
        this._sessions.delete(targetId);
        if (msg.includes("Session with given id not found")) {
          sessionId = await this.getPageSession(targetId);
          return this.send(method, params, { sessionId, timeoutMs });
        }
      }
      throw err;
    }
  }

  async listPageTargets() {
    const res = await this.send("Target.getTargets", {}, { timeoutMs: 8000 });
    const infos = Array.isArray(res?.targetInfos) ? res.targetInfos : [];
    return infos
      .filter((t) => t.type === "page")
      .map((t) => ({
        id: t.targetId,
        browser: this.browser,
        title: t.title || "",
        url: t.url || "",
        wsUrl: "",
        cdpPort: this.port,
        backend: "cdp",
        _cdpClient: this
      }));
  }

  close() {
    try { this._ws?.close(); } catch {}
    this._ws = null;
    this._sessions.clear();
  }
}

export function resetBrowserCdpCooldown() {
  _browserCdpCooldown.clear();
}

export function closeAllBrowserCdpClients() {
  for (const client of _browserCdpClients.values()) client.close();
  _browserCdpClients.clear();
}

async function getBrowserCdpClient(preferredBrowser = "chrome", { connectIfNeeded = false, forceRetry = false } = {}) {
  const bKey = preferredBrowser ? normalizeBrowserName(preferredBrowser) : null;
  if (bKey === "safari") return null;

  const existing = bKey
    ? _browserCdpClients.get(bKey)
    : [..._browserCdpClients.values()].find((c) => c.isOpen() || c._connecting);
  const entries = detectAvailableActivePorts(bKey);
  const entry = entries[0] || null;

  if (existing && (existing.isOpen() || existing._connecting)) {
    if (!entry || existing.wsUrl === entry.wsUrl) {
      if (existing.isOpen()) return existing;
      try {
        await existing.connect();
        return existing;
      } catch {
        return null;
      }
    }
    // Browser restarted with a new DevToolsActivePort endpoint
    existing.close();
    _browserCdpClients.delete(existing.browser);
  }

  if (!connectIfNeeded || !entry) return null;

  const coolUntil = _browserCdpCooldown.get(entry.wsUrl) || 0;
  if (!forceRetry && Date.now() < coolUntil) {
    return null;
  }

  const client = new BrowserCdpClient(entry);
  _browserCdpClients.set(entry.browser, client);
  try {
    await client.connect();
    return client;
  } catch {
    if (_browserCdpClients.get(entry.browser) === client) {
      _browserCdpClients.delete(entry.browser);
    }
    _browserCdpCooldown.set(entry.wsUrl, Date.now() + CDP_COOLDOWN_MS);
    return null;
  }
}

// MARK: - Legacy HTTP CDP Backend (--remote-debugging-port=9222)

async function probeCdpPort(port) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 500);
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list)) return null;

    let browser = "chrome";
    try {
      const vc = new AbortController();
      const vt = setTimeout(() => vc.abort(), 300);
      const vRes = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: vc.signal });
      clearTimeout(vt);
      if (vRes.ok) {
        const vInfo = await vRes.json();
        browser = detectBrowserFromCdpVersion(vInfo?.Browser || vInfo?.["User-Agent"] || "");
      }
    } catch {}

    return {
      port,
      browser,
      targets: list
        .filter((t) => t.type === "page")
        .map((t) => ({
          id: t.id,
          browser,
          title: t.title || "",
          url: t.url || "",
          wsUrl: t.webSocketDebuggerUrl || "",
          cdpPort: port,
          backend: "cdp"
        }))
    };
  } catch {
    return null;
  }
}

async function discoverAllCdpEndpoints({ connectActivePort = false, forceRetry = false } = {}) {
  const portsRaw =
    process.env.CUA_REPL_CDP_PORTS ||
    process.env.AGY_CUA_CDP_PORTS ||
    process.env.MAC_CUA_CDP_PORTS ||
    "9222,9223";
  const ports = portsRaw
    .split(",")
    .map((p) => Number(p.trim()))
    .filter((p) => Number.isInteger(p) && p > 0);

  const httpResults = (await Promise.all(ports.map((p) => probeCdpPort(p)))).filter(Boolean);
  const coveredBrowsers = new Set(httpResults.map((r) => r.browser));

  const out = [...httpResults];
  const activeEntries = detectAvailableActivePorts(null);
  for (const entry of activeEntries) {
    if (coveredBrowsers.has(entry.browser)) continue;
    const client = await getBrowserCdpClient(entry.browser, { connectIfNeeded: connectActivePort, forceRetry });
    if (!client) continue;
    try {
      const targets = await client.listPageTargets();
      coveredBrowsers.add(entry.browser);
      out.push({ port: entry.port, browser: entry.browser, targets, _cdpClient: client });
    } catch {
      client.close();
      _browserCdpClients.delete(entry.browser);
    }
  }
  return out;
}

async function discoverCdpTargets(preferredBrowser = null, { connectActivePort = false, forceRetry = false } = {}) {
  const endpoints = await discoverAllCdpEndpoints({ connectActivePort, forceRetry });
  if (endpoints.length === 0) return null;
  if (preferredBrowser) {
    const exact = endpoints.find((e) => e.browser === preferredBrowser);
    if (exact) return exact;
  }
  return endpoints[0];
}

async function cdpSend(wsUrl, method, params = {}, timeoutMs = 15000) {
  if (!wsUrl) throw new Error("CDP webSocketDebuggerUrl is unavailable for this tab.");
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = Math.floor(Math.random() * 1e7) + 1;
    let settled = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };

    const timer = setTimeout(() => finish(new Error(`CDP timeout calling ${method}`)), timeoutMs);

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === id) {
          if (msg.error) finish(new Error(msg.error.message || JSON.stringify(msg.error)));
          else finish(null, msg.result);
        }
      } catch {}
    });
    ws.addEventListener("error", (ev) => finish(new Error(`CDP WebSocket error: ${ev?.message || "connection failed"}`)));
  });
}

function buildModifierMask(modifiers = []) {
  let mask = 0;
  for (const m of modifiers) {
    const bit = CDP_MODIFIER_BITS[String(m || "").trim().toLowerCase()];
    if (bit) mask |= bit;
  }
  return mask;
}

function resolveCdpKey(keyName) {
  const raw = String(keyName || "").trim();
  const lower = raw.toLowerCase();
  if (CDP_SPECIAL_KEYS[lower]) return CDP_SPECIAL_KEYS[lower];
  if (raw.length === 1) {
    const upper = raw.toUpperCase();
    const isLetter = upper >= "A" && upper <= "Z";
    const isDigit = upper >= "0" && upper <= "9";
    return {
      key: raw,
      code: isLetter ? `Key${upper}` : isDigit ? `Digit${upper}` : raw,
      vk: upper.charCodeAt(0),
      text: raw
    };
  }
  if (/^f([1-9]|1[0-2])$/.test(lower)) {
    const n = Number(lower.slice(1));
    return { key: `F${n}`, code: `F${n}`, vk: 111 + n };
  }
  return { key: raw, code: raw, vk: 0 };
}

// MARK: - Windows Fallback Backend (Window-level Chrome/Edge discovery & launch)

function findWindowsBrowserExe(browserKey) {
  const localAppData = process.env.LOCALAPPDATA || "";
  const progFiles = process.env.ProgramFiles || "C:\\Program Files";
  const progFiles86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";

  const candidatesByBrowser = {
    edge: [
      path.join(progFiles86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(progFiles, "Microsoft", "Edge", "Application", "msedge.exe")
    ],
    chrome: [
      path.join(progFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(progFiles86, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")
    ],
    brave: [
      path.join(progFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")
    ]
  };

  const list = candidatesByBrowser[browserKey] || candidatesByBrowser.chrome;
  for (const p of list) {
    if (p && fs.existsSync(p)) return p;
  }
  return browserKey === "edge" ? "msedge.exe" : browserKey === "brave" ? "brave.exe" : "chrome.exe";
}

function browserKeyFromWindowsApp(app) {
  const n = String(app?.name || "").toLowerCase();
  const b = String(app?.bundleId || "").toLowerCase();
  for (const [key, names] of Object.entries(WINDOWS_BROWSER_PROCESS_MAP)) {
    if (names.includes(n) || names.includes(b)) return key;
  }
  return null;
}

function listWindowsBrowserFallbackFromApps(apps = [], filterBrowser = null) {
  const tabs = [];
  for (const app of apps) {
    const bKey = browserKeyFromWindowsApp(app);
    if (!bKey) continue;
    if (filterBrowser && bKey !== filterBrowser) continue;
    for (const w of app.windows || []) {
      tabs.push({
        id: `win:${bKey}:${w.windowId}`,
        browser: bKey,
        pid: app.pid,
        windowId: w.windowId,
        title: w.title || "",
        url: "",
        backend: "window"
      });
    }
  }
  return tabs;
}

// MARK: - AppleScript Backend (Zero-config macOS fallback)

async function listBrowserTabsAppleScript(browserKey) {
  if (!IS_MACOS) return [];
  const appName = BROWSER_APP_NAMES[browserKey] || "Google Chrome";
  const isSafari = browserKey === "safari";
  const script = isSafari
    ? `
      if application "${appName}" is not running then return ""
      tell application "${appName}"
        set outLines to {}
        set wIdx to 0
        repeat with w in windows
          set wIdx to wIdx + 1
          set tIdx to 0
          repeat with t in tabs of w
            set tIdx to tIdx + 1
            try
              set tUrl to URL of t
            on error
              set tUrl to ""
            end try
            try
              set tTitle to name of t
            on error
              set tTitle to ""
            end try
            set end of outLines to (wIdx as text) & "\t" & (tIdx as text) & "\t" & tUrl & "\t" & tTitle
          end repeat
        end repeat
        set AppleScript's text item delimiters to linefeed
        return outLines as text
      end tell
    `
    : `
      if application "${appName}" is not running then return ""
      tell application "${appName}"
        set outLines to {}
        set wIdx to 0
        repeat with w in windows
          set wIdx to wIdx + 1
          set tIdx to 0
          repeat with t in tabs of w
            set tIdx to tIdx + 1
            try
              set tUrl to URL of t
            on error
              set tUrl to ""
            end try
            try
              set tTitle to title of t
            on error
              set tTitle to ""
            end try
            set end of outLines to (wIdx as text) & "\t" & (tIdx as text) & "\t" & tUrl & "\t" & tTitle
          end repeat
        end repeat
        set AppleScript's text item delimiters to linefeed
        return outLines as text
      end tell
    `;

  try {
    const raw = await runOsascript(script);
    if (!raw) return [];
    return raw.split(/\r?\n/).filter(Boolean).map((line) => {
      const [wIdx, tIdx, url = "", ...titleParts] = line.split("\t");
      return {
        id: `${browserKey}:${wIdx}:${tIdx}`,
        browser: browserKey,
        windowIndex: Number(wIdx),
        tabIndex: Number(tIdx),
        url,
        title: titleParts.join("\t"),
        backend: "applescript"
      };
    });
  } catch {
    return [];
  }
}

async function listExtensionTabs(preferredBrowser = null) {
  const clients = getConnectedExtensionClients(preferredBrowser);
  const out = [];
  for (const client of clients) {
    try {
      const res = await client.sendRpc("listTabs", {}, 5000);
      const bName = res?.browser || client.browser || "chrome";
      for (const t of res?.tabs || []) {
        out.push({
          id: String(t.tabId ?? t.id),
          tabId: Number(t.tabId ?? t.id),
          browser: bName,
          windowId: t.windowId ?? null,
          tabIndex: (t.index ?? 0) + 1,
          title: t.title || "",
          url: t.url || "",
          active: Boolean(t.active),
          groupId: typeof t.groupId === "number" ? t.groupId : -1,
          attachable: t.attachable !== false,
          backend: "extension",
          _extClient: client
        });
      }
    } catch {}
  }
  return out;
}

export async function detachAllExtensionTabs() {
  const clients = getConnectedExtensionClients(null);
  let total = 0;
  for (const client of clients) {
    try {
      const res = await client.sendRpc("detachAll", {}, 5000);
      total += Number(res?.count || 0);
    } catch {}
  }
  return { ok: true, detachedCount: total, browsers: clients.length };
}

export async function listAllBrowserTabs(opts = {}) {
  const tabs = [];
  const coveredBrowsers = new Set();

  // 1. Highest priority: connected Computer Use REPL Bridge Chromium extension (zero prompt, full login preserved, tab groups)
  const extTabs = await listExtensionTabs(null);
  for (const t of extTabs) {
    coveredBrowsers.add(t.browser);
    tabs.push(t);
  }

  // 2. HTTP CDP (--remote-debugging-port) or DevToolsActivePort
  const endpoints = await discoverAllCdpEndpoints({
    connectActivePort: Boolean(opts.connectActivePort),
    forceRetry: Boolean(opts.forceRetry)
  });
  for (const ep of endpoints) {
    if (coveredBrowsers.has(ep.browser)) continue;
    coveredBrowsers.add(ep.browser);
    tabs.push(...ep.targets);
  }

  if (IS_MACOS) {
    const browsersToProbe = ["chrome", "safari", "arc", "edge", "brave"].filter((b) => !coveredBrowsers.has(b));
    const results = await Promise.all(browsersToProbe.map((b) => listBrowserTabsAppleScript(b)));
    for (const list of results) tabs.push(...list);
    return tabs;
  }

  if (IS_WINDOWS && Array.isArray(opts.apps)) {
    const winTabs = listWindowsBrowserFallbackFromApps(opts.apps).filter((t) => !coveredBrowsers.has(t.browser));
    tabs.push(...winTabs);
  }
  return tabs;
}

export { getExtensionBridgeStatus, registerExtensionId };

export function getActivePortStatus() {
  const detected = detectAvailableActivePorts(null);
  return detected.map((e) => {
    const c = _browserCdpClients.get(e.browser);
    return {
      browser: e.browser,
      port: e.port,
      connected: Boolean(c && c.isOpen() && c.wsUrl === e.wsUrl)
    };
  });
}

const _windowPeekLocks = new Map();
const _tabInFlightCdp = new Map(); // tabId -> active CDP call count
async function withWindowPeekLock(windowKey, fn) {
  const key = String(windowKey ?? "default");
  const prev = _windowPeekLocks.get(key) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  const tail = prev.then(() => next, () => next);
  _windowPeekLocks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (_windowPeekLocks.get(key) === tail) _windowPeekLocks.delete(key);
  }
}

export class TabHandle {
  constructor(meta, runtime) {
    this.id = meta.id;
    this.browser = meta.browser;
    this.url = meta.url || "";
    this.title = meta.title || "";
    this.windowIndex = meta.windowIndex || 1;
    this.tabIndex = meta.tabIndex || 1;
    this.tabId = meta.tabId ?? null;
    this.groupId = typeof meta.groupId === "number" ? meta.groupId : -1;
    this.windowId = meta.windowId || null;
    this.pid = meta.pid || null;
    this.wsUrl = meta.wsUrl || "";
    this.cdpPort = meta.cdpPort || null;
    this.backend = meta.backend || (IS_WINDOWS ? "window" : "applescript");
    this._cdpClient = meta._cdpClient || null;
    this._extClient = meta._extClient || null;
    this._runtime = runtime;
    this._focusEmulated = false;
    this.elements = [];
    this._byRef = new Map();
    this._snapshotGeneration = 0;
  }

  toJSON() {
    return {
      id: this.id,
      browser: this.browser,
      url: this.url,
      title: this.title,
      windowIndex: this.windowIndex,
      tabIndex: this.tabIndex,
      tabId: this.tabId,
      groupId: this.groupId,
      windowId: this.windowId,
      pid: this.pid,
      backend: this.backend
    };
  }

  _hasCdp() {
    if (this.backend === "extension" && this._extClient) return true;
    return this.backend === "cdp" && Boolean(this._cdpClient || this.wsUrl);
  }

  async _ensureFocusEmulation() {
    if (this._focusEmulated || !this._hasCdp()) return;
    this._focusEmulated = true;
    try {
      await this._cdp("Emulation.setFocusEmulationEnabled", { enabled: true }, 3000);
    } catch {
      this._focusEmulated = false;
    }
  }

  async _cdp(method, params = {}, timeoutMs = 15000) {
    if (this.backend === "extension" && this._extClient) {
      const retryDelays = [150, 300, 500, 800];
      const deadline = Date.now() + Math.max(1000, timeoutMs);
      const key = this.tabId ?? this.id;
      let attempt = 0;
      while (true) {
        this._runtime._checkCancel();
        const remaining = Math.max(250, deadline - Date.now());
        const prevCount = _tabInFlightCdp.get(key) || 0;
        _tabInFlightCdp.set(key, prevCount + 1);
        let errOut = null;
        try {
          return await this._extClient.sendRpc("cdp", { tabId: this.tabId, method, params }, remaining);
        } catch (err) {
          errOut = err;
        } finally {
          const cur = (_tabInFlightCdp.get(key) || 1) - 1;
          if (cur <= 0) _tabInFlightCdp.delete(key);
          else _tabInFlightCdp.set(key, cur);
        }

        const msg = String(errOut?.message || errOut);
        const isEmptyUrlErr =
          errOut?.code === "ERR_EMPTY_TAB_URL" || /restricted browser URL:\s*\(empty\)/i.test(msg);
        if (isEmptyUrlErr && attempt < retryDelays.length && Date.now() < deadline) {
          const waitMs = Math.min(retryDelays[attempt], Math.max(0, deadline - Date.now()));
          attempt++;
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          this._runtime._checkCancel();
          if (Date.now() < deadline) continue;
        }

        // Only detach on genuine RPC timeout when NO other CDP command is still in flight on this tab
        // (avoids tearing down concurrent Page.captureScreenshot / setInputFiles calls).
        const isRpcTimeout = errOut?.code === "ERR_RPC_TIMEOUT" || /Extension RPC timeout/i.test(msg);
        const otherInFlight = (_tabInFlightCdp.get(key) || 0) > 0;
        if (isRpcTimeout && method !== "Page.captureScreenshot" && !otherInFlight) {
          this._focusEmulated = false;
          await this._extClient.sendRpc("detachTab", { tabId: this.tabId }, 2000).catch(() => {});
        }
        throw errOut;
      }
    }
    if (this._cdpClient) {
      return this._cdpClient.sendToTarget(this.id, method, params, timeoutMs);
    }
    if (this.wsUrl) {
      return cdpSend(this.wsUrl, method, params, timeoutMs);
    }
    throw new Error(`CDP is not attached for tab ${this.id} (backend=${this.backend}).`);
  }

  async detach() {
    this._focusEmulated = false;
    if (this.backend === "extension" && this._extClient) {
      return this._extClient.sendRpc("detachTab", { tabId: this.tabId }, 5000);
    }
    return { ok: true, detached: false };
  }

  async group() {
    if (this.backend === "extension" && this._extClient) {
      const res = await this._extClient.sendRpc("groupTab", { tabId: this.tabId }, 5000);
      if (typeof res?.groupId === "number") this.groupId = res.groupId;
      return res;
    }
    return { ok: false, error: "Tab grouping requires the Computer Use REPL Bridge browser extension." };
  }

  async _getBrowserApp() {
    if (this._browserAppCache) return this._browserAppCache;
    const target = this.pid || appNameForBrowser(this.browser);
    const app = await this._runtime.getApp(target, { quiet: true, snapshot: false, launch: false });
    this._browserAppCache = app;
    return app;
  }

  async getNativeDialog(opts = {}) {
    const app = await this._getBrowserApp();
    return app.getNativeDialog(opts);
  }

  async handleFileDialog(opts = {}) {
    const app = await this._getBrowserApp();
    return app.handleFileDialog(opts);
  }

  async _peekNativeDialog() {
    try {
      const app = await this._getBrowserApp();
      const ds = await app.getNativeDialog({ timeoutMs: 1200 });
      if (ds?.open && ds.summary) {
        return {
          ...ds.summary,
          hint: "OS file dialog/sheet is open over the browser (invisible to tab.screenshot/DOM). Call await tab.handleFileDialog({ action: 'save' | 'open' | 'cancel', filename?, folder? })."
        };
      }
    } catch {}
    return null;
  }

  _assertForegroundAllowed(actionName) {
    if (typeof this._runtime?._assertForegroundAllowed === "function") {
      this._runtime._assertForegroundAllowed(actionName);
    }
  }

  async focus(opts = {}) {
    this._runtime._checkCancel();
    const allowFg = Boolean(this._runtime?._mode?.allowForeground);
    const focusWindow = opts.focusWindow ?? allowFg;
    this._assertForegroundAllowed(focusWindow ? "tab.focus()" : "tab.focus({ focusWindow: false })");
    if (this.backend === "extension" && this._extClient) {
      await this._extClient.sendRpc("activateTab", { tabId: this.tabId, focusWindow }, 5000);
      return { ok: true, id: this.id, backend: "extension", focusWindow };
    }
    if (this.backend === "cdp") {
      if (this._cdpClient) {
        await this._cdpClient.send("Target.activateTarget", { targetId: this.id });
        return { ok: true, id: this.id, backend: "cdp" };
      }
      if (this.cdpPort) {
        await fetch(`http://127.0.0.1:${this.cdpPort}/json/activate/${this.id}`);
        return { ok: true, id: this.id, backend: "cdp" };
      }
    }
    if (IS_WINDOWS || this.backend === "window") {
      const app = await this._getBrowserApp();
      await app.focus(this.windowId ? { windowId: this.windowId } : {});
      return { ok: true, id: this.id, backend: "window" };
    }
    const appName = appNameForBrowser(this.browser);
    const script =
      this.browser === "safari"
        ? `tell application "${appName}"
             activate
             set current tab of window ${this.windowIndex} to tab ${this.tabIndex} of window ${this.windowIndex}
           end tell`
        : `tell application "${appName}"
             activate
             set active tab index of window ${this.windowIndex} to ${this.tabIndex}
             set index of window ${this.windowIndex} to 1
           end tell`;
    await runOsascript(script);
    return { ok: true, id: this.id, backend: "applescript" };
  }

  async navigate(url) {
    this._runtime._checkCancel();
    const invalidateRefs = () => {
      this.elements = [];
      this._byRef.clear();
      this._snapshotGeneration = 0;
    };
    if (this.backend === "extension" && this._extClient) {
      await this._extClient.sendRpc("navigateTab", { tabId: this.tabId, url: String(url) }, 10000);
      this.url = String(url);
      invalidateRefs();
      return { ok: true, url: this.url, backend: "extension" };
    }
    if (this._hasCdp()) {
      const res = await this._cdp("Page.navigate", { url: String(url) });
      this.url = String(url);
      invalidateRefs();
      return { ok: true, url: this.url, frameId: res?.frameId, backend: "cdp" };
    }
    if (IS_WINDOWS || this.backend === "window") {
      this._assertForegroundAllowed("tab.navigate() via window fallback (enable browser CDP for background navigation)");
      const app = await this._getBrowserApp();
      await this._runtime._withForegroundRestore(
        { targetPid: app.pid, targetWindowId: this.windowId || undefined },
        async () => {
          await app.focus(this.windowId ? { windowId: this.windowId } : {});
          await this._runtime.sleep(100);
          await app.hotkey("ctrl+l", { foreground: true, restoreFocus: false, restoreCursor: false });
          await this._runtime.sleep(80);
          await app.paste(String(url), { submit: true, foreground: true, restoreFocus: false, restoreCursor: false });
        }
      );
      this.url = String(url);
      invalidateRefs();
      return { ok: true, url: this.url, backend: "window" };
    }
    const appName = appNameForBrowser(this.browser);
    const esc = escapeAppleScriptString(url);
    const script = `tell application "${appName}" to set URL of tab ${this.tabIndex} of window ${this.windowIndex} to "${esc}"`;
    await runOsascript(script);
    this.url = String(url);
    invalidateRefs();
    return { ok: true, url: this.url, backend: "applescript" };
  }

  async eval(expression, ...args) {
    this._runtime._checkCancel();
    let exprStr;
    if (typeof expression === "function") {
      const serializedArgs = args.map((a) => (a === undefined ? "undefined" : JSON.stringify(a))).join(",");
      exprStr = `(${expression.toString()})(${serializedArgs})`;
    } else {
      exprStr = String(expression);
    }
    if (this._hasCdp()) {
      const res = await this._cdp("Runtime.evaluate", {
        expression: exprStr,
        awaitPromise: true,
        returnByValue: true
      });
      if (res?.exceptionDetails) {
        const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
        throw new Error(desc || "Page JS evaluation error");
      }
      return res?.result?.value;
    }
    if (IS_WINDOWS || this.backend === "window") {
      throw new Error(extensionInstallHint("DOM JavaScript evaluation on Windows"));
    }
    const appName = appNameForBrowser(this.browser);
    const esc = escapeAppleScriptString(exprStr);
    const script =
      this.browser === "safari"
        ? `tell application "${appName}" to do JavaScript "${esc}" in tab ${this.tabIndex} of window ${this.windowIndex}`
        : `tell application "${appName}" to execute tab ${this.tabIndex} of window ${this.windowIndex} javascript "${esc}"`;
    const out = await runOsascript(script);
    try {
      return JSON.parse(out);
    } catch {
      return out;
    }
  }

  async evaluate(expression, ...args) {
    return this.eval(expression, ...args);
  }

  async getText() {
    return this.eval("document.body ? document.body.innerText : ''");
  }

  async snapshot(opts = {}) {
    this._runtime._checkCancel();
    const maxElements = Math.max(10, Math.min(400, Number(opts.maxElements) || 120));
    const viewportOnly = Boolean(opts.viewportOnly);
    const includeText = Boolean(opts.includeText);
    const filterNeedle = typeof opts.filter === "string" ? opts.filter.trim().toLowerCase() : "";
    const maxSummaryLines = Math.max(10, Number(opts.maxSummaryLines) || 80);

    const snap = await this.eval((cfg) => {
      const interactiveSelector = [
        "button",
        "a[href]",
        "input:not([type='hidden'])",
        "textarea",
        "select",
        "summary",
        "[role='button']",
        "[role='link']",
        "[role='textbox']",
        "[role='searchbox']",
        "[role='combobox']",
        "[role='checkbox']",
        "[role='radio']",
        "[role='tab']",
        "[role='menuitem']",
        "[role='switch']",
        "[role='option']",
        "[contenteditable='true']",
        "[contenteditable='']"
      ].join(",");

      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      // Monotonic per-document ref IDs + generation so re-snapshotting NEVER reassigns an old @tN to a different element
      const store = window.__cuaRefStore && typeof window.__cuaRefStore.nextId === "number"
        ? window.__cuaRefStore
        : { nextId: 1, generation: 0, map: new Map() };
      store.generation += 1;
      const generation = store.generation;
      store.map = new Map();
      window.__cuaRefStore = store;
      const seen = new Set();
      const elements = [];
      let truncated = false;

      const clean = (s, maxLen = 100) => {
        const t = String(s || "").replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
        return t.length > maxLen ? t.slice(0, maxLen) + "…" : t;
      };

      const walk = (root) => {
        if (!root || truncated) return;
        let nodes = [];
        try {
          nodes = root.querySelectorAll(interactiveSelector);
        } catch {}
        for (const el of nodes) {
          if (elements.length >= cfg.maxElements) {
            truncated = true;
            return;
          }
          if (seen.has(el)) continue;
          seen.add(el);
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          const cs = window.getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") continue;
          const inViewport = r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
          if (cfg.viewportOnly && !inViewport) continue;

          const tag = el.tagName.toLowerCase();
          const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "button" ? "button" : tag === "textarea" ? "textbox" : tag === "select" ? "combobox" : tag === "input" ? (el.type || "input") : tag);
          const ariaLabel = clean(el.getAttribute("aria-label") || el.getAttribute("title") || "", 100);
          const placeholder = clean(el.getAttribute("placeholder") || "", 80);
          const text = clean(el.innerText || el.textContent || "", 100);
          const name = clean(el.getAttribute("name") || el.id || "", 60);
          const isPwd = tag === "input" && String(el.type || "").toLowerCase() === "password";
          const val = !isPwd && ("value" in el) && typeof el.value === "string" ? clean(el.value, 80) : "";

          if (cfg.filterNeedle) {
            const hay = `${role} ${tag} ${ariaLabel} ${placeholder} ${text} ${name} ${val}`.toLowerCase();
            if (!hay.includes(cfg.filterNeedle)) continue;
          }

          const ref = `@t${store.nextId++}`;
          store.map.set(ref, {
            ref: typeof WeakRef === "function" ? new WeakRef(el) : el,
            gen: generation
          });
          const item = {
            ref,
            generation,
            tag,
            role,
            text,
            ...(ariaLabel && ariaLabel !== text ? { ariaLabel } : {}),
            ...(placeholder ? { placeholder } : {}),
            ...(val ? { value: val } : {}),
            ...(name ? { name } : {}),
            ...(tag === "input" ? { type: el.type || "text" } : {}),
            ...(el.disabled || el.getAttribute("aria-disabled") === "true" ? { disabled: true } : {}),
            ...(typeof el.checked === "boolean" && (el.type === "checkbox" || el.type === "radio") ? { checked: el.checked } : {}),
            inViewport,
            frame: {
              x: Math.round(r.left),
              y: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height)
            },
            center: {
              x: Math.round(r.left + r.width / 2),
              y: Math.round(r.top + r.height / 2)
            }
          };
          elements.push(item);
        }

        // Recurse open shadow roots (skip deep full-page scan if already full)
        let all = [];
        try {
          all = root.querySelectorAll("*");
        } catch {}
        for (const el of all) {
          if (truncated) return;
          if (el.shadowRoot) walk(el.shadowRoot);
        }
      };

      walk(document);
      const out = {
        ok: true,
        generation,
        url: location.href,
        title: document.title || "",
        viewport: { width: vw, height: vh },
        elementCount: elements.length,
        truncated,
        elements
      };
      if (cfg.includeText) {
        out.pageText = clean(document.body ? document.body.innerText : "", 1500);
      }
      return out;
    }, { maxElements, viewportOnly, includeText, filterNeedle });

    if (!snap || !snap.ok) {
      throw new Error("Failed to capture browser tab snapshot.");
    }
    this.url = snap.url || this.url;
    this.title = snap.title || this.title;
    this._snapshotGeneration = typeof snap.generation === "number" ? snap.generation : 0;
    this.elements = snap.elements || [];
    this._byRef.clear();
    for (const el of this.elements) {
      this._byRef.set(el.ref, el);
    }

    const lines = [
      `Tab: "${snap.title}" (${snap.url.length > 140 ? snap.url.slice(0, 140) + "…" : snap.url}) viewport=${snap.viewport.width}x${snap.viewport.height}`,
      `Elements (${snap.elementCount}${snap.truncated ? ", truncated" : ""}):`
    ];
    for (const el of this.elements.slice(0, maxSummaryLines)) {
      const parts = [`  ${el.ref} ${el.role}`];
      if (el.text) parts.push(`text=${JSON.stringify(el.text)}`);
      if (el.ariaLabel) parts.push(`label=${JSON.stringify(el.ariaLabel)}`);
      if (el.placeholder) parts.push(`placeholder=${JSON.stringify(el.placeholder)}`);
      if (el.value) parts.push(`val=${JSON.stringify(el.value)}`);
      if (el.disabled) parts.push("[disabled]");
      if (el.checked !== undefined) parts.push(el.checked ? "[checked]" : "[unchecked]");
      if (!el.inViewport) parts.push("[offscreen]");
      parts.push(`(${el.center.x},${el.center.y})`);
      lines.push(parts.join(" "));
    }
    if (this.elements.length > maxSummaryLines) {
      lines.push(`  ... (${this.elements.length - maxSummaryLines} more in tab.elements; use tab.find(...) or snapshot({ filter }))`);
    }
    return {
      ...snap,
      summary: lines.join("\n")
    };
  }

  findAll(query) {
    if (!this.elements.length) return [];
    const matchText = (el, needle) => {
      const hay = [el.text, el.ariaLabel, el.placeholder, el.value, el.name, el.role, el.tag]
        .filter(Boolean)
        .join(" ");
      if (types.isRegExp(needle)) {
        if (needle.global || needle.sticky) needle.lastIndex = 0;
        return needle.test(hay);
      }
      return hay.toLowerCase().includes(String(needle).toLowerCase());
    };
    if (typeof query === "string" || types.isRegExp(query)) {
      return this.elements.filter((el) => matchText(el, query));
    }
    if (query && typeof query === "object") {
      return this.elements.filter((el) => {
        if (query.role && !String(el.role || "").toLowerCase().includes(String(query.role).toLowerCase())) return false;
        if (query.tag && String(el.tag || "").toLowerCase() !== String(query.tag).toLowerCase()) return false;
        if (query.type && String(el.type || "").toLowerCase() !== String(query.type).toLowerCase()) return false;
        if (query.name && !String(el.name || "").toLowerCase().includes(String(query.name).toLowerCase())) return false;
        if (query.inViewport !== undefined && Boolean(el.inViewport) !== Boolean(query.inViewport)) return false;
        if (query.disabled !== undefined && Boolean(el.disabled) !== Boolean(query.disabled)) return false;
        if (query.text && !matchText(el, query.text)) return false;
        return true;
      });
    }
    return [...this.elements];
  }

  find(query) {
    return this.findAll(query)[0] || null;
  }

  async waitFor(targetOrOpts, optsArg = {}) {
    this._runtime._checkCancel();
    let opts;
    if (typeof targetOrOpts === "string") {
      opts = { ...optsArg, selector: targetOrOpts };
    } else if (targetOrOpts && typeof targetOrOpts === "object") {
      opts = { ...targetOrOpts };
    } else {
      throw new Error('tab.waitFor() requires a CSS selector string or options object ({ selector, text, url, hidden, timeoutMs }).');
    }

    const selector = typeof opts.selector === "string" && opts.selector.trim() ? opts.selector.trim() : null;
    const text = typeof opts.text === "string" && opts.text.length > 0 ? opts.text : null;
    const urlSub = typeof opts.url === "string" && opts.url.length > 0 ? opts.url : null;
    const hidden = Boolean(opts.hidden);
    const timeoutMs = Math.max(200, Number(opts.timeoutMs) || 10000);
    if (!selector && !text && !urlSub) {
      throw new Error("tab.waitFor() requires at least one of: selector, text, or url.");
    }

    const t0 = Date.now();
    const deadline = t0 + timeoutMs;

    const syncCheckFn = function(cfg) {
      if (cfg.selector) {
        // Validate CSS selector syntax up front so invalid selectors throw immediately instead of matching hidden:true
        document.querySelector(cfg.selector);
      }
      if (cfg.urlSub && !location.href.includes(cfg.urlSub)) return null;
      if (cfg.selector) {
        const candidates = [];
        const seen = new Set();
        const collectDeep = (root) => {
          if (!root) return;
          for (const node of root.querySelectorAll(cfg.selector)) {
            if (!seen.has(node)) {
              seen.add(node);
              candidates.push(node);
            }
          }
          let all = [];
          try { all = root.querySelectorAll("*"); } catch {}
          for (const el of all) {
            if (el.shadowRoot) collectDeep(el.shadowRoot);
          }
        };
        collectDeep(document);

        let firstVisible = null;
        for (const el of candidates) {
          const r = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          if (r.width <= 0 || r.height <= 0 || cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") {
            continue;
          }
          if (cfg.text) {
            const t = (el.innerText || el.textContent || "").replace(/\u200b/g, "");
            if (!t.includes(cfg.text)) continue;
          }
          firstVisible = {
            matched: true,
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2),
            url: location.href
          };
          break;
        }
        if (cfg.hidden) {
          return firstVisible ? null : { matched: true, hidden: true, url: location.href };
        }
        return firstVisible;
      }
      if (cfg.text) {
        const bodyText = (document.body ? document.body.innerText : "").replace(/\u200b/g, "");
        const present = bodyText.includes(cfg.text);
        if (cfg.hidden) return !present ? { matched: true, hidden: true, url: location.href } : null;
        return present ? { matched: true, url: location.href } : null;
      }
      return { matched: true, url: location.href };
    };

    if (!this._hasCdp()) {
      if (this.backend === "applescript") {
        const cfgPayload = { selector, text, urlSub, hidden };
        while (Date.now() < deadline) {
          this._runtime._checkCancel();
          const hit = await this.eval(syncCheckFn, cfgPayload);
          if (hit && hit.matched) {
            if (hit.url) this.url = hit.url;
            return { ok: true, ...hit, ms: Date.now() - t0 };
          }
          const rem = deadline - Date.now();
          if (rem <= 0) break;
          await this._runtime.sleep(Math.min(150, rem));
        }
        throw new Error(
          `tab.waitFor() timed out after ${timeoutMs}ms waiting for ${JSON.stringify({ selector, text, url: urlSub, hidden })}`
        );
      }
      throw new Error(extensionInstallHint("tab.waitFor()"));
    }

    const isTransientNavError = (msg) =>
      /context was destroyed|cannot find context|inspected target navigated|navigated|execution context|restricted browser URL:\s*\(empty\)/i.test(msg);

    while (Date.now() < deadline) {
      this._runtime._checkCancel();
      const remaining = Math.max(100, deadline - Date.now());
      // Keep each individual CDP call under 9s so long waitFor(30000) never trips extension RPC 15s timeout
      const sliceMs = Math.min(remaining, 9000);

      if (urlSub && !selector && !text) {
        try {
          const urlRes = await this._cdp("Runtime.evaluate", {
            expression: "location.href",
            returnByValue: true
          }, Math.min(remaining + 1000, 5000));
          if (urlRes?.exceptionDetails) {
            const desc = urlRes.exceptionDetails.exception?.description || urlRes.exceptionDetails.text || "Page JS error";
            if (!isTransientNavError(desc)) throw new Error(desc);
          } else {
            const curUrl = urlRes?.result?.value;
            if (typeof curUrl === "string" && curUrl.includes(urlSub)) {
              this.url = curUrl;
              return { ok: true, matched: "url", url: curUrl, ms: Date.now() - t0 };
            }
          }
        } catch (err) {
          const msg = String(err?.message || err);
          if (!isTransientNavError(msg) || Date.now() >= deadline) throw err;
        }
        const remAfter = deadline - Date.now();
        if (remAfter <= 0) break;
        await this._runtime.sleep(Math.min(150, remAfter));
        continue;
      }

      try {
        const res = await this._cdp("Runtime.evaluate", {
          expression: `((cfg) => {
            const checkNow = ${syncCheckFn.toString()};
            const immediate = checkNow(cfg);
            if (immediate) return immediate;
            return new Promise((resolve, reject) => {
              let done = false;
              let obs = null;
              let poll = null;
              let timer = null;
              const finish = (val, err) => {
                if (done) return;
                done = true;
                if (obs) try { obs.disconnect(); } catch {}
                if (poll) clearInterval(poll);
                if (timer) clearTimeout(timer);
                if (err) reject(err);
                else resolve(val);
              };
              const probe = () => {
                try {
                  const hit = checkNow(cfg);
                  if (hit) finish(hit, null);
                } catch (err) {
                  finish(null, err);
                }
              };
              try {
                obs = new MutationObserver(probe);
                const root = document.documentElement || document.body;
                if (root) obs.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
              } catch {}
              poll = setInterval(probe, 180);
              timer = setTimeout(() => finish(null, null), cfg.sliceMs);
            });
          })(${JSON.stringify({ selector, text, urlSub, hidden, sliceMs })})`,
          awaitPromise: true,
          returnByValue: true
        }, Math.min(sliceMs + 3500, remaining + 2000));

        if (res?.exceptionDetails) {
          const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Page JS evaluation error";
          if (!isTransientNavError(desc) || Date.now() >= deadline) {
            throw new Error(desc);
          }
          await this._runtime.sleep(Math.min(150, Math.max(0, deadline - Date.now())));
          continue;
        }

        if (res?.result?.value?.matched) {
          const v = res.result.value;
          if (v.url) this.url = v.url;
          return { ok: true, ...v, ms: Date.now() - t0 };
        }
      } catch (err) {
        const msg = String(err?.message || err);
        if (!isTransientNavError(msg) || Date.now() >= deadline) {
          throw err;
        }
        await this._runtime.sleep(Math.min(150, Math.max(0, deadline - Date.now())));
      }
    }

    throw new Error(
      `tab.waitFor() timed out after ${timeoutMs}ms waiting for ${JSON.stringify({ selector, text, url: urlSub, hidden })}`
    );
  }

  async _resolveViewportPoint(target) {
    if (target && typeof target === "object" && typeof target.x === "number" && typeof target.y === "number") {
      return { x: target.x, y: target.y };
    }
    let refStr = null;
    let expectedGen = null;
    if (target && typeof target === "object" && typeof target.ref === "string" && /^@t\d+$/.test(target.ref.trim())) {
      refStr = target.ref.trim();
      expectedGen = typeof target.generation === "number" ? target.generation : this._snapshotGeneration;
    } else if (typeof target === "string" && /^@t\d+$/.test(target.trim())) {
      refStr = target.trim();
      const cached = this._byRef.get(refStr);
      expectedGen = typeof cached?.generation === "number" ? cached.generation : this._snapshotGeneration;
    }
    if (refStr) {
      const rect = await this.eval((ref, gen) => {
        const store = window.__cuaRefStore;
        const entry = store && store.map ? store.map.get(ref) : null;
        if (!entry) return { reason: "stale" };
        if (gen > 0 && entry.gen !== gen) return { reason: "generation_mismatch" };
        const el = entry.ref && typeof entry.ref.deref === "function" ? entry.ref.deref() : entry.ref;
        if (!el || !el.isConnected) return { reason: "disconnected" };
        if (el.disabled || el.getAttribute("aria-disabled") === "true") return { reason: "disabled" };
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const cs = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0" || r.width <= 0 || r.height <= 0) {
          return { reason: "hidden" };
        }
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
      }, refStr, expectedGen || 0);
      if (!rect || rect.reason || typeof rect.x !== "number") {
        const reason = rect?.reason || "stale";
        throw new Error(`Cannot target tab ref ${refStr} (${reason}). Run await tab.snapshot() again.`);
      }
      return { x: rect.x, y: rect.y };
    }
    if (typeof target === "string") {
      const trimmed = target.trim();
      const selJson = JSON.stringify(trimmed);
      const rect = await this.eval(`(() => {
        const el = document.querySelector(${selJson});
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const cs = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0" || r.width <= 0 || r.height <= 0) {
          return { hidden: true };
        }
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
      })()`);
      if (!rect) {
        throw new Error(`No element matched CSS selector: ${target}`);
      }
      if (rect.hidden || typeof rect.x !== "number") {
        throw new Error(`Element matched CSS selector "${target}" is hidden or has zero size.`);
      }
      return { x: rect.x, y: rect.y };
    }
    throw new Error(`Invalid tab target (expected CSS selector, @t ref, or { x, y } viewport coords): ${JSON.stringify(target)}`);
  }

  async move(x, y) {
    this._runtime._checkCancel();
    if (!this._hasCdp()) {
      throw new Error(extensionInstallHint("tab.move()"));
    }
    await this._cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    return { ok: true, x, y, method: "cdp-background" };
  }

  async click(target, opts = {}) {
    this._runtime._checkCancel();
    if (!this._hasCdp()) {
      if (typeof target === "string" && this.backend === "applescript") {
        const selJson = JSON.stringify(target);
        const ok = await this.eval(`(() => { const el = document.querySelector(${selJson}); if (!el) return false; el.click(); return true; })()`);
        if (!ok) throw new Error(`No element matched CSS selector: ${target}`);
        return { ok: true, selector: target, method: "applescript-dom" };
      }
      throw new Error(
        extensionInstallHint(
          "Zero-focus tab.click()",
          "(On macOS, CSS selector clicks also work after enabling Chrome's 'Allow JavaScript from Apple Events'.)"
        )
      );
    }

    await this._ensureFocusEmulation();
    const pt = await this._resolveViewportPoint(target);
    const button = opts.button || "left";
    const count = Math.max(1, Math.min(3, opts.count || 1));
    const modifiers = buildModifierMask(opts.modifiers || []);
    const buttonsMask = button === "right" ? 2 : button === "middle" ? 4 : 1;

    await this._cdp("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: pt.x,
      y: pt.y,
      modifiers
    });
    for (let c = 1; c <= count; c++) {
      await this._cdp("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: pt.x,
        y: pt.y,
        button,
        buttons: buttonsMask,
        clickCount: c,
        modifiers
      });
      await this._cdp("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: pt.x,
        y: pt.y,
        button,
        buttons: 0,
        clickCount: c,
        modifiers
      });
    }
    const nativeDialog = await this._peekNativeDialog();
    return { ok: true, x: pt.x, y: pt.y, button, count, method: "cdp-background", ...(nativeDialog ? { nativeDialog } : {}) };
  }

  async doubleClick(target, opts = {}) {
    return this.click(target, { ...opts, count: 2 });
  }

  async rightClick(target, opts = {}) {
    return this.click(target, { ...opts, button: "right" });
  }

  async scroll(dx = 0, dy = 300, opts = {}) {
    this._runtime._checkCancel();
    if (!this._hasCdp()) {
      if (this.backend === "applescript") {
        await this.eval(`window.scrollBy(${Number(dx) || 0}, ${Number(dy) || 0}); true;`);
        return { ok: true, dx, dy, method: "applescript-dom" };
      }
      throw new Error(extensionInstallHint("tab.scroll()"));
    }
    const x = typeof opts.x === "number" ? opts.x : 400;
    const y = typeof opts.y === "number" ? opts.y : 300;
    await this._cdp("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: Number(dx) || 0,
      deltaY: Number(dy) || 0
    });
    return { ok: true, x, y, dx, dy, method: "cdp-background" };
  }

  async press(key, opts = {}) {
    this._runtime._checkCancel();
    if (!this._hasCdp()) {
      throw new Error(extensionInstallHint("tab.press()"));
    }
    await this._ensureFocusEmulation();
    const info = resolveCdpKey(key);
    const modifiers = buildModifierMask(opts.modifiers || []);
    const repeat = Math.max(1, Math.min(30, opts.repeat || 1));
    for (let i = 0; i < repeat; i++) {
      const downParams = {
        type: info.text && modifiers === 0 ? "keyDown" : "rawKeyDown",
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
        modifiers
      };
      if (info.text && modifiers === 0) {
        downParams.text = info.text;
        downParams.unmodifiedText = info.text;
      }
      await this._cdp("Input.dispatchKeyEvent", downParams);
      await this._cdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk,
        modifiers
      });
    }
    return { ok: true, key: info.key, modifiers: opts.modifiers || [], method: "cdp-background" };
  }

  async hotkey(combo) {
    const parts = String(combo).split("+").map((p) => p.trim().toLowerCase()).filter(Boolean);
    if (parts.length === 0) throw new Error(`Invalid hotkey: ${combo}`);
    return this.press(parts[parts.length - 1], { modifiers: parts.slice(0, -1) });
  }

  async type(text, opts = {}) {
    this._runtime._checkCancel();
    const str = String(text ?? "");
    if (!this._hasCdp()) {
      if (opts.selector && this.backend === "applescript") {
        const selJson = JSON.stringify(opts.selector);
        const valJson = JSON.stringify(str);
        const ok = await this.eval(`(() => {
          const el = document.querySelector(${selJson});
          if (!el) return false;
          el.focus();
          el.value = ${valJson};
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        })()`);
        if (!ok) throw new Error(`No element matched CSS selector: ${opts.selector}`);
        return { ok: true, length: str.length, method: "applescript-dom" };
      }
      throw new Error(
        extensionInstallHint(
          "Zero-focus tab.type()",
          "(Uses Input.insertText without touching clipboard or window focus.)"
        )
      );
    }

    await this._ensureFocusEmulation();
    if (opts.selector) {
      await this.click(opts.selector);
      // Verify and enforce focus on the target element (including across Shadow DOM) before clear/insertText/submit
      const isObjRef = opts.selector && typeof opts.selector === "object" && typeof opts.selector.ref === "string";
      const selTarget = isObjRef ? opts.selector.ref.trim() : (typeof opts.selector === "string" ? opts.selector.trim() : null);
      const expectedGen = isObjRef
        ? (typeof opts.selector.generation === "number" ? opts.selector.generation : this._snapshotGeneration)
        : (selTarget && /^@t\d+$/.test(selTarget) ? (this._byRef.get(selTarget)?.generation ?? this._snapshotGeneration) : 0);
      if (selTarget) {
        const focusCheck = await this.eval((sel, gen) => {
          const getDeepActive = () => {
            let a = document.activeElement;
            while (a && a.shadowRoot && a.shadowRoot.activeElement) {
              a = a.shadowRoot.activeElement;
            }
            return a;
          };
          let el = null;
          if (/^@t\d+$/.test(sel)) {
            const store = window.__cuaRefStore;
            const entry = store && store.map ? store.map.get(sel) : null;
            if (!entry || (gen > 0 && entry.gen !== gen)) return { ok: false, reason: "stale" };
            el = entry.ref && typeof entry.ref.deref === "function" ? entry.ref.deref() : entry.ref;
          } else {
            el = document.querySelector(sel);
          }
          if (!el || !el.isConnected) return { ok: false, reason: "disconnected" };
          if (el.disabled || el.getAttribute("aria-disabled") === "true") return { ok: false, reason: "disabled" };
          let active = getDeepActive();
          const hasFocus = (a) => Boolean(a && (a === el || el.contains(a)));
          if (!hasFocus(active) && typeof el.focus === "function") {
            el.focus({ preventScroll: true });
            active = getDeepActive();
          }
          return hasFocus(active) ? { ok: true } : { ok: false, reason: "focus_failed" };
        }, selTarget, expectedGen || 0);
        if (!focusCheck || !focusCheck.ok) {
          throw new Error(
            `tab.type(): failed to focus target ${JSON.stringify(selTarget)} (${focusCheck?.reason || "unknown"}) — aborted before clear/insertText to avoid typing into the wrong element.`
          );
        }
      }
    }
    if (opts.clear) {
      await this.press("a", { modifiers: [IS_MACOS ? "meta" : "ctrl"] });
      await this.press("backspace");
    }
    // Insert text without touching the OS clipboard or raising Chrome
    const lines = str.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) {
        await this._cdp("Input.insertText", { text: lines[i] });
      }
      if (i < lines.length - 1) {
        await this.press("enter", { modifiers: opts.newlineShift ? ["shift"] : [] });
      }
    }
    if (opts.submit) {
      await this.press("enter");
    }
    return { ok: true, length: str.length, method: "cdp-background" };
  }

  async setInputFiles(selectorOrOpts, filesArg, optsArg = {}) {
    this._runtime._checkCancel();
    if (!this._hasCdp()) {
      throw new Error(
        extensionInstallHint(
          "tab.setInputFiles()",
          "(Sets local files directly on <input type=\"file\"> via CDP DOM.setFileInputFiles without opening OS file dialogs.)"
        )
      );
    }

    let selector = 'input[type="file"]';
    let expectedGen = 0;
    let rawFiles = filesArg;
    let opts = optsArg && typeof optsArg === "object" ? optsArg : {};
    if (selectorOrOpts && typeof selectorOrOpts === "object" && !Array.isArray(selectorOrOpts)) {
      if (typeof selectorOrOpts.ref === "string" && /^@t\d+$/.test(selectorOrOpts.ref.trim())) {
        // tab.setInputFiles(snapElement, files, opts)
        selector = selectorOrOpts.ref.trim();
        expectedGen = typeof selectorOrOpts.generation === "number" ? selectorOrOpts.generation : this._snapshotGeneration;
        rawFiles = filesArg;
      } else {
        opts = selectorOrOpts;
        selector = typeof opts.selector === "string" && opts.selector.trim()
          ? opts.selector.trim()
          : 'input[type="file"]';
        rawFiles = opts.files;
      }
    } else if (typeof selectorOrOpts === "string" && selectorOrOpts.trim()) {
      selector = selectorOrOpts.trim();
    }
    const isTabRef = /^@t\d+$/.test(selector);
    if (isTabRef && !expectedGen) {
      expectedGen = this._byRef.get(selector)?.generation ?? this._snapshotGeneration;
    }

    if (typeof rawFiles === "string") {
      rawFiles = [rawFiles];
    }
    if (!Array.isArray(rawFiles)) {
      throw new Error(
        'tab.setInputFiles() requires a file path string or an array of file paths (e.g. tab.setInputFiles(\'input[type="file"]\', \'/abs/path/file.mp4\')).'
      );
    }

    const resolvedFiles = [];
    for (const entry of rawFiles) {
      if (typeof entry !== "string" || !entry.trim()) {
        throw new Error(`tab.setInputFiles() received an invalid file path: ${JSON.stringify(entry)}`);
      }
      const absPath = path.resolve(entry.trim());
      if (!fs.existsSync(absPath)) {
        throw new Error(`tab.setInputFiles(): file not found: ${absPath}`);
      }
      const st = fs.statSync(absPath);
      if (!st.isFile()) {
        throw new Error(`tab.setInputFiles(): path is not a regular file: ${absPath}`);
      }
      resolvedFiles.push(absPath);
    }

    const index = Number.isInteger(opts.index) && opts.index >= 0 ? opts.index : 0;
    const timeoutMs = Math.max(5000, Number(opts.timeoutMs) || 15000);
    await this._cdp("DOM.enable", {}, Math.min(8000, timeoutMs)).catch(() => {});

    // Stage 1: Resolve <input type="file"> across @t refs, document, open shadow roots, and same-origin iframes via Runtime.evaluate
    const selJson = JSON.stringify(selector);
    const findExpr = `(() => {
      const sel = ${selJson};
      const targetIndex = ${index};
      const found = [];
      const seen = new Set();
      const addIfFileInput = (el) => {
        if (!el || el.nodeType !== 1) return;
        let candidate = null;
        if (el.tagName === "INPUT" && String(el.type || "").toLowerCase() === "file") {
          candidate = el;
        } else if (el.control && el.control.tagName === "INPUT" && String(el.control.type || "").toLowerCase() === "file") {
          candidate = el.control;
        } else if (typeof el.querySelector === "function") {
          const nested = el.querySelector('input[type="file"]');
          if (nested) candidate = nested;
        }
        if (candidate && !seen.has(candidate)) {
          seen.add(candidate);
          found.push(candidate);
        }
      };
      if (/^@t\\d+$/.test(sel)) {
        const expectedGen = ${Number(expectedGen) || 0};
        const store = window.__cuaRefStore;
        const entry = store && store.map ? store.map.get(sel) : null;
        if (!entry || (expectedGen > 0 && entry.gen !== expectedGen)) return null;
        const refEl = entry.ref && typeof entry.ref.deref === "function" ? entry.ref.deref() : entry.ref;
        if (refEl && refEl.isConnected) addIfFileInput(refEl);
        return found[0] || null;
      }
      const walk = (root) => {
        if (!root) return;
        try {
          if (typeof root.querySelectorAll === "function") {
            for (const el of root.querySelectorAll(sel)) addIfFileInput(el);
          }
        } catch {}
        let all = [];
        try {
          all = typeof root.querySelectorAll === "function" ? root.querySelectorAll("*") : [];
        } catch {}
        for (const el of all) {
          if (el.shadowRoot) walk(el.shadowRoot);
          if (el.tagName === "IFRAME" || el.tagName === "FRAME") {
            try {
              if (el.contentDocument) walk(el.contentDocument);
            } catch {}
          }
        }
      };
      walk(document);
      return found[targetIndex] || null;
    })()`;

    let objectId = null;
    let backendNodeId = null;
    let matchedVia = "runtime-query";

    try {
      const evalRes = await this._cdp("Runtime.evaluate", {
        expression: findExpr,
        returnByValue: false,
        awaitPromise: false
      }, timeoutMs);
      if (evalRes?.exceptionDetails) {
        const desc = evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || "DOM lookup error";
        if (isTabRef) {
          throw new Error(`tab.setInputFiles(): failed to resolve tab ref ${selector}: ${desc}`);
        }
      } else if (evalRes?.result?.objectId && evalRes.result.subtype === "node") {
        objectId = evalRes.result.objectId;
      }
    } catch (err) {
      if (isTabRef) throw err;
    }

    // Never fall through to broad Stage 2 DOM-pierce when caller explicitly passed a @tN ref
    // (otherwise a stale/non-file @tN would silently attach local files to an unrelated <input type="file">!)
    if (isTabRef && !objectId) {
      throw new Error(
        `tab.setInputFiles(): tab ref ${selector} is stale, disconnected, or not a <input type="file"> element. Run await tab.snapshot() again.`
      );
    }

    // Stage 2: Pierced DOM tree fallback (CSS selectors only; covers closed shadow roots & cross-frame documents accessible to CDP)
    if (!isTabRef && !objectId) {
      const doc = await this._cdp("DOM.getDocument", { depth: -1, pierce: true }, timeoutMs);
      const attrMap = (node) => {
        const map = {};
        const attrs = Array.isArray(node?.attributes) ? node.attributes : [];
        for (let i = 0; i + 1 < attrs.length; i += 2) {
          map[String(attrs[i]).toLowerCase()] = String(attrs[i + 1]);
        }
        return map;
      };
      const idMatch = selector.match(/#([A-Za-z0-9_-]+)/);
      const nameMatch = selector.match(/\[name\s*=\s*["']?([^"'\]]+)["']?\]/i);
      const acceptMatch = selector.match(/\[accept\s*=\s*["']?([^"'\]]+)["']?\]/i);
      const classMatches = [...selector.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((m) => m[1]);

      const matchesSelectorHint = (attrs) => {
        if (idMatch && attrs.id !== idMatch[1]) return false;
        if (nameMatch && attrs.name !== nameMatch[1]) return false;
        if (acceptMatch && !(attrs.accept || "").includes(acceptMatch[1])) return false;
        if (classMatches.length > 0) {
          const cls = new Set(String(attrs.class || "").split(/\s+/).filter(Boolean));
          for (const c of classMatches) {
            if (!cls.has(c)) return false;
          }
        }
        return true;
      };

      const candidates = [];
      const visit = (node) => {
        if (!node || typeof node !== "object") return;
        if (String(node.nodeName || "").toUpperCase() === "INPUT") {
          const attrs = attrMap(node);
          if (String(attrs.type || "").toLowerCase() === "file" && matchesSelectorHint(attrs)) {
            candidates.push(node);
          }
        }
        if (Array.isArray(node.children)) {
          for (const c of node.children) visit(c);
        }
        if (Array.isArray(node.shadowRoots)) {
          for (const sr of node.shadowRoots) visit(sr);
        }
        if (node.contentDocument) visit(node.contentDocument);
      };
      visit(doc?.root);

      const targetNode = candidates[index];
      if (targetNode && typeof targetNode.backendNodeId === "number") {
        backendNodeId = targetNode.backendNodeId;
        matchedVia = "dom-pierce";
      }
    }

    if (!objectId && backendNodeId == null) {
      throw new Error(
        `tab.setInputFiles(): no <input type="file"> matched selector ${JSON.stringify(selector)} (index=${index}). ` +
        `If the page only inserts the file input after a click, inspect the DOM first or pass 'input[type="file"]'.`
      );
    }

    const setParams = objectId
      ? { files: resolvedFiles, objectId }
      : { files: resolvedFiles, backendNodeId };

    let usedDataTransfer = false;
    let verifiedFiles = null;

    // Chrome's chrome.debugger extension API blocks DOM.setFileInputFiles ("Not allowed") for local paths;
    // try native DOM.setFileInputFiles first on raw CDP (or when clearing on non-extension), then fall back to chunked DataTransfer + File injection.
    const tryNativeSetFiles = this.backend !== "extension" || opts.preferNativeCdp === true;
    let nativeErr = null;
    if (tryNativeSetFiles) {
      try {
        await this._cdp("DOM.setFileInputFiles", setParams, timeoutMs);
      } catch (err) {
        const msg = String(err?.message || err);
        if (/not allowed|-32000/i.test(msg)) {
          nativeErr = err;
        } else {
          throw err;
        }
      }
    }

    if (!tryNativeSetFiles || nativeErr) {
      usedDataTransfer = true;
      let targetObjId = objectId;
      if (!targetObjId && backendNodeId != null) {
        const resolved = await this._cdp("DOM.resolveNode", { backendNodeId }, Math.min(8000, timeoutMs));
        targetObjId = resolved?.object?.objectId || null;
      }
      if (!targetObjId) {
        if (nativeErr) throw nativeErr;
        throw new Error(`tab.setInputFiles(): unable to resolve target <input type="file"> object for DataTransfer injection.`);
      }

      const maxBytes = Math.max(1024 * 1024, Number(opts.maxBytes) || 250 * 1024 * 1024);
      let totalBytes = 0;
      const fileMetas = resolvedFiles.map((absPath) => {
        const st = fs.statSync(absPath);
        totalBytes += st.size;
        return {
          absPath,
          name: path.basename(absPath),
          size: st.size,
          mimeType: guessMimeType(absPath),
          lastModified: Math.round(st.mtimeMs || Date.now())
        };
      });
      if (totalBytes > maxBytes) {
        throw new Error(
          `tab.setInputFiles(): total file size (${totalBytes} bytes) exceeds maxBytes (${maxBytes}) for extension DataTransfer injection. Pass a larger { maxBytes } option if needed.`
        );
      }

      let stateObjId = null;
      try {
        // Create staging holder inside the input's own window realm (handles same-origin iframes cleanly)
        const stateRes = await this._cdp("Runtime.callFunctionOn", {
          objectId: targetObjId,
          functionDeclaration: `function() { return { files: [], cur: null }; }`,
          returnByValue: false
        }, Math.min(8000, timeoutMs));
        stateObjId = stateRes?.result?.objectId;
        if (!stateObjId) {
          throw new Error("tab.setInputFiles(): failed to allocate DataTransfer staging state in page.");
        }

        const CHUNK_BYTES = 3 * 1024 * 1024; // 3 MiB raw -> ~4 MiB base64 (well under 32 MiB WS frame limit)
        for (const meta of fileMetas) {
          this._runtime._checkCancel();
          await this._cdp("Runtime.callFunctionOn", {
            objectId: stateObjId,
            functionDeclaration: `function(name, mimeType, lastModified) {
              this.cur = { name, mimeType, lastModified, chunks: [] };
            }`,
            arguments: [{ value: meta.name }, { value: meta.mimeType }, { value: meta.lastModified }],
            returnByValue: true
          }, Math.min(8000, timeoutMs));

          const fd = fs.openSync(meta.absPath, "r");
          try {
            const buf = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, Math.max(1, meta.size)));
            let offset = 0;
            while (offset < meta.size) {
              this._runtime._checkCancel();
              const toRead = Math.min(buf.length, meta.size - offset);
              const bytesRead = fs.readSync(fd, buf, 0, toRead, offset);
              if (bytesRead <= 0) break;
              const b64 = buf.subarray(0, bytesRead).toString("base64");
              await this._cdp("Runtime.callFunctionOn", {
                objectId: stateObjId,
                functionDeclaration: `function(b64) {
                  const bin = atob(b64);
                  const arr = new Uint8Array(bin.length);
                  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
                  this.cur.chunks.push(arr);
                }`,
                arguments: [{ value: b64 }],
                returnByValue: true
              }, Math.max(15000, timeoutMs));
              offset += bytesRead;
            }
          } finally {
            fs.closeSync(fd);
          }

          await this._cdp("Runtime.callFunctionOn", {
            objectId: stateObjId,
            functionDeclaration: `function(el) {
              const win = (el && el.ownerDocument && el.ownerDocument.defaultView) || window;
              const c = this.cur;
              const file = new win.File(c.chunks, c.name, { type: c.mimeType, lastModified: c.lastModified });
              this.files.push(file);
              this.cur = null;
              return file.size;
            }`,
            arguments: [{ objectId: targetObjId }],
            returnByValue: true
          }, Math.min(10000, timeoutMs));
        }

        const commitRes = await this._cdp("Runtime.callFunctionOn", {
          objectId: targetObjId,
          functionDeclaration: `function(state) {
            const win = (this.ownerDocument && this.ownerDocument.defaultView) || window;
            const dt = new win.DataTransfer();
            for (const f of state.files) dt.items.add(f);
            this.files = dt.files;
            this.dispatchEvent(new win.Event("input", { bubbles: true, composed: true }));
            this.dispatchEvent(new win.Event("change", { bubbles: true, composed: true }));
            return Array.from(this.files || []).map((f) => ({ name: f.name, size: f.size, type: f.type }));
          }`,
          arguments: [{ objectId: stateObjId }],
          returnByValue: true
        }, Math.min(10000, timeoutMs));
        if (Array.isArray(commitRes?.result?.value)) {
          verifiedFiles = commitRes.result.value;
        }
      } finally {
        if (stateObjId) {
          await this._cdp("Runtime.releaseObject", { objectId: stateObjId }, 3000).catch(() => {});
        }
        await this._cdp("Runtime.releaseObject", { objectId: targetObjId }, 3000).catch(() => {});
      }

      return {
        ok: true,
        selector,
        index,
        files: resolvedFiles,
        fileCount: verifiedFiles ? verifiedFiles.length : resolvedFiles.length,
        fileNames: verifiedFiles ? verifiedFiles.map((f) => f.name) : resolvedFiles.map((f) => path.basename(f)),
        matchedVia,
        method: "cdp-datatransfer"
      };
    }

    let verifiedNames = null;
    try {
      let inspectObjId = objectId;
      if (!inspectObjId && backendNodeId != null) {
        const resolved = await this._cdp("DOM.resolveNode", { backendNodeId }, 5000).catch(() => null);
        inspectObjId = resolved?.object?.objectId || null;
      }
      if (inspectObjId) {
        const dispatchFlag = Boolean(opts.dispatchEvents);
        const verifyRes = await this._cdp("Runtime.callFunctionOn", {
          objectId: inspectObjId,
          functionDeclaration: `function(shouldDispatch) {
            if (shouldDispatch) {
              this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
              this.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
            }
            return Array.from(this.files || []).map((f) => f.name);
          }`,
          arguments: [{ value: dispatchFlag }],
          returnByValue: true
        }, 5000).catch(() => null);
        if (Array.isArray(verifyRes?.result?.value)) {
          verifiedNames = verifyRes.result.value;
        }
        await this._cdp("Runtime.releaseObject", { objectId: inspectObjId }, 3000).catch(() => {});
      }
    } catch {}

    return {
      ok: true,
      selector,
      index,
      files: resolvedFiles,
      fileCount: verifiedNames ? verifiedNames.length : resolvedFiles.length,
      fileNames: verifiedNames || resolvedFiles.map((f) => path.basename(f)),
      matchedVia,
      method: usedDataTransfer ? "cdp-datatransfer" : "cdp-setFileInputFiles"
    };
  }

  async screenshot({ emit = true, fullPage = false, timeoutMs, allowTabPeek = true, format = "png", quality, maxDimension = 1568 } = {}) {
    this._runtime._checkCancel();
    if (this._hasCdp()) {
      const fmt = format === "jpeg" || format === "webp" ? format : "png";
      const mimeType = fmt === "jpeg" ? "image/jpeg" : fmt === "webp" ? "image/webp" : "image/png";
      let clip = undefined;
      if (!fullPage && maxDimension !== 0 && maxDimension !== null) {
        const vp = await this._getViewportBounds().catch(() => null);
        if (vp && vp.width > 0 && vp.height > 0) {
          const cap = Math.max(100, Number(maxDimension) || 1568);
          const dpr = Math.max(1, Number(vp.dpr) || 1);
          const physMaxSide = Math.max(vp.width, vp.height) * dpr;
          const scale = Math.min(1, cap / physMaxSide);
          clip = {
            x: vp.scrollX || 0,
            y: vp.scrollY || 0,
            width: vp.width,
            height: vp.height,
            scale
          };
        }
      }
      const shotParams = {
        format: fmt,
        fromSurface: true,
        ...(fullPage ? { captureBeyondViewport: true } : {}),
        ...(clip ? { clip } : {}),
        ...(fmt !== "png" ? { quality: Math.max(1, Math.min(100, Number(quality) || 80)) } : {})
      };
      const totalTimeout = Math.max(4000, Number(timeoutMs) || 15000);
      const canPeek = this.backend === "extension" && Boolean(this._extClient) && allowTabPeek !== false && this.tabId !== null;
      const bgGraceMs = canPeek ? Math.min(1800, Math.max(900, Math.floor(totalTimeout * 0.2))) : totalTimeout;

      let res = null;
      let method = "cdp-background";

      if (!canPeek) {
        res = await this._cdp("Page.captureScreenshot", shotParams, totalTimeout);
      } else {
        // Race a pure background capture first (zero tab switch when compositor already paints inactive tabs, e.g. macOS Chrome).
        // Keep the pending promise alive so if we peek the tab inside the same window (without focusing the OS window),
        // Chromium immediately flushes its compositor frame and resolves the in-flight capture.
        let p1Settled = false;
        let p1Val = null;
        let p1Err = null;
        const p1 = this._cdp("Page.captureScreenshot", shotParams, totalTimeout + 2000).then(
          (val) => { p1Settled = true; p1Val = val; return val; },
          (err) => { p1Settled = true; p1Err = err; throw err; }
        );
        // Prevent unhandled rejection if race finishes via timer before fallback reads p1
        p1.catch(() => {});

        const TIMEOUT_SENTINEL = Symbol("bg-shot-timeout");
        let graceTimer = null;
        const first = await Promise.race([
          p1,
          new Promise((resolve) => {
            graceTimer = setTimeout(() => resolve(TIMEOUT_SENTINEL), bgGraceMs);
          })
        ]).catch((err) => {
          p1Err = err;
          return TIMEOUT_SENTINEL;
        });
        if (graceTimer) clearTimeout(graceTimer);

        if (first !== TIMEOUT_SENTINEL && first?.data) {
          res = first;
        } else if (p1Settled && p1Err && !/timeout/i.test(String(p1Err.message || ""))) {
          throw p1Err;
        } else {
          // Fallback for Windows/Chromium inactive-tab compositor stall: briefly select the tab WITHOUT raising/focusing the OS window, then restore immediately.
          res = await withWindowPeekLock(this.windowId ?? "chrome", async () => {
            let prevActiveTabId = null;
            let switched = false;
            try {
              const listed = await this._extClient.sendRpc("listTabs", {}, 4000).catch(() => null);
              const tabs = Array.isArray(listed?.tabs) ? listed.tabs : [];
              const selfTab = tabs.find((t) => Number(t.tabId ?? t.id) === Number(this.tabId));
              const winId = selfTab?.windowId ?? this.windowId;
              const prevActive = tabs.find((t) => t.active && (winId == null || t.windowId === winId));
              if (prevActive) prevActiveTabId = Number(prevActive.tabId ?? prevActive.id);

              if (prevActiveTabId !== Number(this.tabId)) {
                await this._extClient.sendRpc("activateTab", { tabId: this.tabId, focusWindow: false }, 4000);
                switched = true;
                await new Promise((r) => setTimeout(r, 120));
              }

              if (p1Val?.data) {
                method = switched ? "cdp-tab-peek-restored" : "cdp-background";
                return p1Val;
              }
              const retryMs = Math.max(5000, totalTimeout - bgGraceMs);
              if (!p1Settled) {
                let t2 = null;
                const flushed = await Promise.race([
                  p1,
                  new Promise((resolve) => { t2 = setTimeout(() => resolve(TIMEOUT_SENTINEL), retryMs); })
                ]).catch(() => TIMEOUT_SENTINEL);
                if (t2) clearTimeout(t2);
                if (flushed !== TIMEOUT_SENTINEL && flushed?.data) {
                  method = switched ? "cdp-tab-peek-restored" : "cdp-background";
                  return flushed;
                }
              }

              const retry = await this._cdp("Page.captureScreenshot", shotParams, retryMs);
              method = switched ? "cdp-tab-peek-restored" : "cdp-background";
              return retry;
            } catch (err) {
              const msg = String(err?.message || err);
              if (/timeout/i.test(msg)) {
                throw new Error(
                  `tab.screenshot() timed out after background capture and non-focus tab peek (${msg}). ` +
                  `Ensure the browser window is on an active desktop session or not minimized/compositor-throttled.`
                );
              }
              throw err;
            } finally {
              if (switched && Number.isInteger(prevActiveTabId) && prevActiveTabId !== Number(this.tabId)) {
                await this._extClient.sendRpc("activateTab", { tabId: prevActiveTabId, focusWindow: false }, 4000).catch(() => {});
              }
            }
          });
        }
      }

      const bytes = res?.data ? Buffer.byteLength(res.data, "base64") : 0;
      const out = { ok: true, backend: this.backend, base64: res.data, mimeType };
      if (emit) await this._runtime._emitImageInternal(out);
      const nativeDialog = await this._peekNativeDialog();
      return emit
        ? { ok: true, backend: this.backend, method, bytes, emitted: true, ...(nativeDialog ? { nativeDialog } : {}) }
        : { ok: true, backend: this.backend, method, bytes, mimeType, base64: res.data, emitted: false, ...(nativeDialog ? { nativeDialog } : {}) };
    }
    const app = await this._getBrowserApp();
    return app.screenshot({ windowId: this.windowId || undefined, emit });
  }

  async _getViewportBounds() {
    let vp = null;
    try {
      vp = await this.eval(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
        scrollX: window.scrollX || 0,
        scrollY: window.scrollY || 0,
        dpr: window.devicePixelRatio || 1
      }));
    } catch {}
    if (vp && Number(vp.width) > 0 && Number(vp.height) > 0) {
      return {
        x: 0,
        y: 0,
        width: Number(vp.width),
        height: Number(vp.height),
        scrollX: Number(vp.scrollX) || 0,
        scrollY: Number(vp.scrollY) || 0,
        dpr: Math.max(1, Number(vp.dpr) || 1)
      };
    }
    if (this._hasCdp()) {
      try {
        const metrics = await this._cdp("Page.getLayoutMetrics", {}, 4000);
        const box = metrics?.cssVisualViewport || metrics?.cssLayoutViewport || metrics?.visualViewport || metrics?.layoutViewport;
        const w = Number(box?.clientWidth || box?.width);
        const h = Number(box?.clientHeight || box?.height);
        const sx = Number(box?.pageX) || 0;
        const sy = Number(box?.pageY) || 0;
        const rawW = Number(metrics?.visualViewport?.clientWidth || metrics?.layoutViewport?.clientWidth || 0);
        const dpr = (rawW > 0 && w > 0) ? Math.max(1, rawW / w) : 1;
        if (w > 0 && h > 0) return { x: 0, y: 0, width: w, height: h, scrollX: sx, scrollY: sy, dpr };
      } catch {}
    }
    throw new Error("Could not determine browser tab viewport dimensions for visual grounding.");
  }

  async locateVisual(queryOrMap, opts = {}) {
    this._runtime._checkCancel();
    if (!this._hasCdp()) {
      throw new Error(extensionInstallHint("tab.locateVisual()"));
    }
    const t0 = Date.now();
    // Jev accepts up to 1568px on the longest side; default 1500 preserves 1x native sharpness without Retina 2x bloat
    const maxDimension = Math.min(1560, Math.max(320, Number(opts.maxDimension) || 1500));
    const [logicalBounds, shot] = await Promise.all([
      this._getViewportBounds(),
      this.screenshot({
        emit: false,
        fullPage: false,
        format: "jpeg",
        quality: opts.quality ?? 80,
        maxDimension,
        allowTabPeek: opts.allowTabPeek !== false,
        timeoutMs: opts.captureTimeoutMs
      })
    ]);
    if (!shot?.base64) {
      throw new Error("Tab screenshot capture failed before tab.locateVisual().");
    }
    this._runtime._checkCancel();
    const imageBuffer = Buffer.from(shot.base64, "base64");
    let res;
    try {
      res = await locateVisualElements({
        imageBuffer,
        mimeType: shot.mimeType || "image/jpeg",
        logicalBounds,
        appName: `${this.browser} tab (${this.title || this.url || "web"})`,
        queries: queryOrMap,
        minConfidence: opts.minConfidence,
        model: opts.model,
        timeoutMs: opts.timeoutMs
      });
    } finally {
      this._runtime._checkCancel();
    }
    return {
      ...res,
      viewport: { width: logicalBounds.width, height: logicalBounds.height },
      totalMs: Date.now() - t0
    };
  }

  async clickVisual(query, opts = {}) {
    this._runtime._checkCancel();
    if (typeof query !== "string" || !query.trim()) {
      throw new Error("tab.clickVisual(query, opts) requires a non-empty string description.");
    }
    const loc = await this.locateVisual(query, opts);
    if (!loc.matched || !loc.center) {
      return {
        ok: false,
        lowConfidence: true,
        query: loc.query,
        confidence: loc.confidence,
        threshold: loc.threshold,
        box: loc.box,
        frame: loc.frame,
        center: loc.center,
        model: loc.model,
        elapsedMs: loc.elapsedMs,
        totalMs: loc.totalMs,
        hint: "Confidence below threshold; inspect via tab.screenshot() instead of blind clicking."
      };
    }
    const clickResult = await this.click(
      { x: loc.center.x, y: loc.center.y },
      {
        button: opts.button,
        count: opts.count,
        modifiers: opts.modifiers
      }
    );
    return {
      ok: Boolean(clickResult?.ok),
      clicked: loc.center,
      confidence: loc.confidence,
      threshold: loc.threshold,
      frame: loc.frame,
      model: loc.model,
      locateMs: loc.elapsedMs,
      totalMs: loc.totalMs,
      clickResult
    };
  }

  async waitForVisual(condition, opts = {}) {
    this._runtime._checkCancel();
    if (!this._hasCdp()) {
      throw new Error(extensionInstallHint("tab.waitForVisual()"));
    }
    const timeoutMs = Math.max(1000, Number(opts.timeoutMs) || 15000);
    const intervalMs = Math.max(200, Number(opts.intervalMs) || 800);
    const deadline = Date.now() + timeoutMs;
    const t0 = Date.now();
    let attempts = 0;
    let last = null;
    let lastError = null;

    const maxDimension = Math.min(1560, Math.max(320, Number(opts.maxDimension) || 1200));
    while (true) {
      this._runtime._checkCancel();
      attempts += 1;
      last = null;
      const shot = await this.screenshot({
        emit: false,
        fullPage: false,
        format: "jpeg",
        quality: opts.quality ?? 75,
        maxDimension,
        allowTabPeek: opts.allowTabPeek !== false,
        timeoutMs: opts.captureTimeoutMs
      });
      if (!shot?.base64) {
        throw new Error("Tab screenshot capture failed during tab.waitForVisual().");
      }
      this._runtime._checkCancel();
      const remainingMs = Math.max(2000, deadline - Date.now());
      try {
        last = await checkVisualCondition({
          imageBuffer: Buffer.from(shot.base64, "base64"),
          mimeType: shot.mimeType || "image/jpeg",
          appName: `${this.browser} tab (${this.title || this.url || "web"})`,
          condition,
          minConfidence: opts.minConfidence ?? 0.7,
          model: opts.model,
          timeoutMs: Math.min(opts.callTimeoutMs || 15000, remainingMs)
        });
        lastError = null;
      } catch (err) {
        this._runtime._checkCancel();
        const retryable =
          err?.code === "ERR_JEV_TIMEOUT" ||
          err?.status === 429 ||
          (typeof err?.status === "number" && err.status >= 500 && err.status < 600);
        if (!retryable) throw err;
        lastError = err?.message || String(err);
      }
      this._runtime._checkCancel();
      if (last?.satisfied) {
        return {
          ok: true,
          satisfied: true,
          attempts,
          confidence: last.confidence,
          choice: last.choice,
          model: last.model,
          elapsedMs: Date.now() - t0
        };
      }
      if (Date.now() >= deadline) {
        return {
          ok: false,
          satisfied: false,
          timedOut: true,
          attempts,
          confidence: last?.confidence ?? 0,
          choice: last?.choice ?? "no",
          model: last?.model ?? null,
          ...(lastError ? { lastError } : {}),
          elapsedMs: Date.now() - t0
        };
      }
      await this._runtime.sleep(Math.min(intervalMs, Math.max(50, deadline - Date.now())));
    }
  }

  async close() {
    this._runtime._checkCancel();
    if (this.backend === "extension" && this._extClient) {
      await this._extClient.sendRpc("closeTab", { tabId: this.tabId }, 8000);
      return { ok: true, closed: true, backend: "extension" };
    }
    if (this.backend === "cdp") {
      if (this._cdpClient) {
        await this._cdpClient.send("Target.closeTarget", { targetId: this.id });
        return { ok: true, closed: true, backend: "cdp" };
      }
      if (this.cdpPort) {
        await fetch(`http://127.0.0.1:${this.cdpPort}/json/close/${this.id}`);
        return { ok: true, closed: true, backend: "cdp" };
      }
    }
    if (IS_WINDOWS || this.backend === "window") {
      this._assertForegroundAllowed("tab.close() via window fallback (enable browser CDP for background close)");
      const app = await this._getBrowserApp();
      await this._runtime._withForegroundRestore(
        { targetPid: app.pid, targetWindowId: this.windowId || undefined },
        async () => {
          await app.focus(this.windowId ? { windowId: this.windowId } : {});
          await this._runtime.sleep(80);
          await app.hotkey("ctrl+w", { foreground: true, restoreFocus: false, restoreCursor: false });
        }
      );
      return { ok: true, closed: true, backend: "window" };
    }
    const appName = appNameForBrowser(this.browser);
    await runOsascript(`tell application "${appName}" to close tab ${this.tabIndex} of window ${this.windowIndex}`);
    return { ok: true, closed: true, backend: "applescript" };
  }
}

export class BrowserHandle {
  constructor(browserName, runtime) {
    this.name = normalizeBrowserName(browserName);
    this.appName = BROWSER_APP_NAMES[this.name] || appNameForBrowser(this.name);
    this._runtime = runtime;
  }

  toJSON() {
    return {
      name: this.name,
      appName: this.appName
    };
  }

  async listTabs(opts = {}) {
    this._runtime._checkCancel();
    if (opts.backend !== "cdp" && opts.backend !== "applescript" && opts.backend !== "window") {
      const extTabs = await listExtensionTabs(this.name);
      if (extTabs.length > 0 || opts.backend === "extension") {
        if (extTabs.length === 0 && opts.backend === "extension") {
          const st = getExtensionBridgeStatus();
          throw new Error(
            `No Computer Use REPL Bridge extension connected for ${this.appName} (listening=${st.listening}, port=${st.port}, tokenFile=${st.tokenFile}).`
          );
        }
        return extTabs;
      }
    }

    const connectActivePort = opts.connectActivePort !== false && opts.backend !== "applescript";
    const endpoints = await discoverAllCdpEndpoints({
      connectActivePort,
      forceRetry: Boolean(opts.forceRetry)
    });
    const matching = endpoints.find((e) => e.browser === this.name) || (this.name === "chrome" ? endpoints[0] : null);
    if (matching && matching.targets.length > 0) {
      return matching.targets;
    }

    if (opts.backend === "cdp") {
      throw new Error(
        `No CDP endpoint available for ${this.appName}. Enable chrome://inspect/#remote-debugging (and approve Chrome's one-time prompt) or launch with --remote-debugging-port=9222.`
      );
    }

    if (IS_MACOS) {
      return listBrowserTabsAppleScript(this.name);
    }

    if (IS_WINDOWS && this._runtime && typeof this._runtime._listAppsRaw === "function") {
      const apps = await this._runtime._listAppsRaw();
      return listWindowsBrowserFallbackFromApps(apps, this.name);
    }
    return [];
  }

  async getTab(query, opts = {}) {
    const tabs = await this.listTabs(opts);
    let match = null;
    if (typeof query === "string") {
      match = tabs.find(
        (t) =>
          t.id === query ||
          (t.url && t.url.includes(query)) ||
          (t.title && t.title.toLowerCase().includes(query.toLowerCase()))
      );
    } else if (query && typeof query === "object") {
      if (query.id) match = tabs.find((t) => t.id === query.id);
      else if (query.url) match = tabs.find((t) => (t.url || "").includes(query.url));
      else if (query.title) {
        match = tabs.find((t) => (t.title || "").toLowerCase().includes(String(query.title).toLowerCase()));
      }
    } else {
      match = tabs[0] || null;
    }
    if (!match) {
      throw new Error(`No matching tab found in ${this.appName} for query: ${JSON.stringify(query)}`);
    }
    return new TabHandle(match, this._runtime);
  }

  async createTab(url, opts = {}) {
    this._runtime._checkCancel();
    const shouldActivate = opts.activate === true;
    const selectInWindow = opts.background === true ? false : (opts.selectTab ?? shouldActivate);
    const targetUrl = String(url);

    if (opts.backend !== "cdp" && opts.backend !== "applescript" && opts.backend !== "window") {
      const extClients = getConnectedExtensionClients(this.name);
      if (extClients.length > 0) {
        const client = extClients[0];
        const created = await client.sendRpc(
          "createTab",
          {
            url: targetUrl,
            active: shouldActivate || selectInWindow,
            group: opts.group !== false,
            windowId: typeof opts.windowId === "number" ? opts.windowId : undefined
          },
          10000
        );
        return new TabHandle(
          {
            id: String(created.tabId ?? created.id),
            tabId: Number(created.tabId ?? created.id),
            browser: client.browser || this.name,
            windowId: created.windowId ?? null,
            tabIndex: (created.index ?? 0) + 1,
            title: created.title || "",
            url: created.url || targetUrl,
            groupId: typeof created.groupId === "number" ? created.groupId : -1,
            backend: "extension",
            _extClient: client
          },
          this._runtime
        );
      }
      if (opts.backend === "extension") {
        throw new Error(`No Computer Use REPL Bridge extension connected for ${this.appName}.`);
      }
    }

    const cdp = await discoverCdpTargets(this.name, {
      connectActivePort: opts.connectActivePort !== false && opts.backend !== "applescript",
      forceRetry: Boolean(opts.forceRetry)
    });
    if (cdp) {
      if (cdp._cdpClient) {
        const created = await cdp._cdpClient.send("Target.createTarget", {
          url: targetUrl,
          background: !shouldActivate && !selectInWindow
        });
        if (created?.targetId) {
          return new TabHandle(
            {
              id: created.targetId,
              browser: cdp.browser,
              title: "",
              url: targetUrl,
              wsUrl: "",
              cdpPort: cdp.port,
              backend: "cdp",
              _cdpClient: cdp._cdpClient
            },
            this._runtime
          );
        }
      } else {
        let res = await fetch(`http://127.0.0.1:${cdp.port}/json/new?${encodeURIComponent(targetUrl)}`, { method: "PUT" });
        if (!res.ok && res.status === 405) {
          res = await fetch(`http://127.0.0.1:${cdp.port}/json/new?${encodeURIComponent(targetUrl)}`);
        }
        if (res.ok) {
          const target = await res.json();
          return new TabHandle(
            {
              id: target.id,
              browser: cdp.browser,
              title: target.title || "",
              url: target.url || targetUrl,
              wsUrl: target.webSocketDebuggerUrl || "",
              cdpPort: cdp.port,
              backend: "cdp"
            },
            this._runtime
          );
        }
      }
    }

    if (opts.backend === "cdp") {
      throw new Error(`No CDP endpoint available for ${this.appName} to create a background tab.`);
    }

    if (IS_WINDOWS) {
      if (typeof this._runtime?._assertForegroundAllowed === "function" && shouldActivate) {
        this._runtime._assertForegroundAllowed("createTab({ activate: true })");
      }
      const launchWinBrowser = async () => {
        const exe = findWindowsBrowserExe(this.name);
        try {
          const child = spawn(exe, [targetUrl], {
            detached: true,
            stdio: "ignore",
            windowsHide: true
          });
          child.unref();
        } catch {
          await this._runtime.open(targetUrl, { activate: shouldActivate });
        }
        await this._runtime.sleep(800);
      };
      if (!shouldActivate && typeof this._runtime?._withForegroundRestore === "function") {
        await this._runtime._withForegroundRestore({ restoreFocus: true, restoreCursor: false }, launchWinBrowser);
      } else {
        await launchWinBrowser();
      }
      const tabs = await this.listTabs({ connectActivePort: false });
      const matched = tabs[0] || {
        id: `win:${this.name}:${Date.now()}`,
        browser: this.name,
        url: targetUrl,
        title: "",
        backend: "window"
      };
      return new TabHandle({ ...matched, url: targetUrl }, this._runtime);
    }

    const esc = escapeAppleScriptString(targetUrl);
    const script =
      this.name === "safari"
        ? `tell application "${this.appName}"
             if (count of windows) is 0 then make new document
             set newTab to make new tab at end of tabs of front window with properties {URL:"${esc}"}
             ${selectInWindow ? "set current tab of front window to newTab" : ""}
             ${shouldActivate ? "activate" : ""}
             return "1\t" & (count of tabs of front window)
           end tell`
        : `tell application "${this.appName}"
             if (count of windows) is 0 then make new window
             set newTab to make new tab at end of tabs of front window with properties {URL:"${esc}"}
             ${selectInWindow ? "set active tab index of front window to (count of tabs of front window)" : ""}
             ${shouldActivate ? "activate" : ""}
             return "1\t" & (count of tabs of front window)
           end tell`;
    const pos = await runOsascript(script);
    const [wIdx = "1", tIdx = "1"] = pos.split("\t");
    return new TabHandle(
      {
        id: `${this.name}:${wIdx}:${tIdx}`,
        browser: this.name,
        windowIndex: Number(wIdx),
        tabIndex: Number(tIdx),
        url: targetUrl,
        title: "",
        backend: "applescript"
      },
      this._runtime
    );
  }
}

export { normalizeBrowserName };
