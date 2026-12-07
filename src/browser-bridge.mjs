import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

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
  chromium: "Chromium"
};

const WINDOWS_BROWSER_PROCESS_MAP = {
  chrome: ["chrome", "chrome.exe"],
  edge: ["msedge", "msedge.exe"],
  brave: ["brave", "brave.exe"],
  chromium: ["chromium", "chromium.exe"]
};

function normalizeBrowserName(name = "chrome") {
  const key = String(name || "chrome").trim().toLowerCase();
  if (key.includes("safari")) return "safari";
  if (key.includes("edge") || key.includes("msedge")) return "edge";
  if (key.includes("arc")) return "arc";
  if (key.includes("brave")) return "brave";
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

// MARK: - CDP Backend (Cross-platform Chrome / Edge / Brave via Node native fetch + WebSocket)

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

async function discoverAllCdpEndpoints() {
  const portsRaw = process.env.CUA_REPL_CDP_PORTS || process.env.MAC_CUA_CDP_PORTS || "9222,9223";
  const ports = portsRaw
    .split(",")
    .map((p) => Number(p.trim()))
    .filter((p) => Number.isInteger(p) && p > 0);

  const results = await Promise.all(ports.map((p) => probeCdpPort(p)));
  return results.filter(Boolean);
}

async function discoverCdpTargets(preferredBrowser = null) {
  const endpoints = await discoverAllCdpEndpoints();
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
    ws.addEventListener("error", (ev) => finish(new Error(`CDP WebSocket error: ${ev.message || "connection failed"}`)));
  });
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

export async function listAllBrowserTabs(opts = {}) {
  const endpoints = await discoverAllCdpEndpoints();
  const tabs = [];
  const cdpBrowsers = new Set();
  for (const ep of endpoints) {
    cdpBrowsers.add(ep.browser);
    tabs.push(...ep.targets);
  }

  if (IS_MACOS) {
    const browsersToProbe = ["chrome", "safari", "arc", "edge", "brave"].filter((b) => !cdpBrowsers.has(b));
    const results = await Promise.all(browsersToProbe.map((b) => listBrowserTabsAppleScript(b)));
    for (const list of results) tabs.push(...list);
    return tabs;
  }

  if (IS_WINDOWS && Array.isArray(opts.apps)) {
    const winTabs = listWindowsBrowserFallbackFromApps(opts.apps).filter((t) => !cdpBrowsers.has(t.browser));
    tabs.push(...winTabs);
  }
  return tabs;
}

export class TabHandle {
  constructor(meta, runtime) {
    this.id = meta.id;
    this.browser = meta.browser;
    this.url = meta.url || "";
    this.title = meta.title || "";
    this.windowIndex = meta.windowIndex || 1;
    this.tabIndex = meta.tabIndex || 1;
    this.windowId = meta.windowId || null;
    this.pid = meta.pid || null;
    this.wsUrl = meta.wsUrl || "";
    this.cdpPort = meta.cdpPort || null;
    this.backend = meta.backend || (IS_WINDOWS ? "window" : "applescript");
    this._runtime = runtime;
  }

  async _getBrowserApp() {
    const target = this.pid || appNameForBrowser(this.browser);
    return this._runtime.getApp(target, { quiet: true, snapshot: false, launch: false });
  }

  async focus() {
    this._runtime._checkCancel();
    if (this.backend === "cdp" && this.cdpPort) {
      await fetch(`http://127.0.0.1:${this.cdpPort}/json/activate/${this.id}`);
      return { ok: true, id: this.id, backend: "cdp" };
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
    if (this.backend === "cdp" && this.wsUrl) {
      const res = await cdpSend(this.wsUrl, "Page.navigate", { url });
      this.url = url;
      return { ok: true, url, frameId: res?.frameId, backend: "cdp" };
    }
    if (IS_WINDOWS || this.backend === "window") {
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
      this.url = url;
      return { ok: true, url, backend: "window" };
    }
    const appName = appNameForBrowser(this.browser);
    const esc = escapeAppleScriptString(url);
    const script = `tell application "${appName}" to set URL of tab ${this.tabIndex} of window ${this.windowIndex} to "${esc}"`;
    await runOsascript(script);
    this.url = url;
    return { ok: true, url, backend: "applescript" };
  }

  async eval(expression) {
    this._runtime._checkCancel();
    if (this.backend === "cdp" && this.wsUrl) {
      const res = await cdpSend(this.wsUrl, "Runtime.evaluate", {
        expression: String(expression),
        awaitPromise: true,
        returnByValue: true
      });
      if (res?.exceptionDetails) {
        throw new Error(res.exceptionDetails.text || "Page JS evaluation error");
      }
      return res?.result?.value;
    }
    if (IS_WINDOWS || this.backend === "window") {
      throw new Error(
        `DOM JavaScript evaluation on Windows requires Chrome/Edge remote debugging (CDP). Launch ${this.browser} with --remote-debugging-port=9222, or use app.snapshot() / tab.screenshot() for window-level control.`
      );
    }
    const appName = appNameForBrowser(this.browser);
    const esc = escapeAppleScriptString(expression);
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

  async getText() {
    return this.eval("document.body ? document.body.innerText : ''");
  }

  async screenshot({ emit = true } = {}) {
    this._runtime._checkCancel();
    if (this.backend === "cdp" && this.wsUrl) {
      const res = await cdpSend(this.wsUrl, "Page.captureScreenshot", { format: "png" });
      const out = { ok: true, backend: "cdp", base64: res.data, mimeType: "image/png" };
      if (emit) await this._runtime._emitImageInternal(out);
      return { ok: true, backend: "cdp", emitted: emit };
    }
    const app = await this._getBrowserApp();
    return app.screenshot({ windowId: this.windowId || undefined, emit });
  }

  async close() {
    this._runtime._checkCancel();
    if (this.backend === "cdp" && this.cdpPort) {
      await fetch(`http://127.0.0.1:${this.cdpPort}/json/close/${this.id}`);
      return { ok: true, closed: true };
    }
    if (IS_WINDOWS || this.backend === "window") {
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
    return { ok: true, closed: true };
  }
}

export class BrowserHandle {
  constructor(browserName, runtime) {
    this.name = normalizeBrowserName(browserName);
    this.appName = BROWSER_APP_NAMES[this.name] || appNameForBrowser(this.name);
    this._runtime = runtime;
  }

  async listTabs() {
    this._runtime._checkCancel();
    const endpoints = await discoverAllCdpEndpoints();
    const matching = endpoints.find((e) => e.browser === this.name) || (this.name === "chrome" ? endpoints[0] : null);
    if (matching && matching.targets.length > 0) {
      return matching.targets;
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

  async getTab(query) {
    const tabs = await this.listTabs();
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
    const cdp = await discoverCdpTargets(this.name);
    if (cdp) {
      let res = await fetch(`http://127.0.0.1:${cdp.port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
      if (!res.ok && res.status === 405) {
        res = await fetch(`http://127.0.0.1:${cdp.port}/json/new?${encodeURIComponent(url)}`);
      }
      if (res.ok) {
        const target = await res.json();
        return new TabHandle(
          {
            id: target.id,
            browser: cdp.browser,
            title: target.title || "",
            url: target.url || url,
            wsUrl: target.webSocketDebuggerUrl || "",
            cdpPort: cdp.port,
            backend: "cdp"
          },
          this._runtime
        );
      }
    }

    if (IS_WINDOWS) {
      const launchWinBrowser = async () => {
        const exe = findWindowsBrowserExe(this.name);
        try {
          const child = spawn(exe, [String(url)], {
            detached: true,
            stdio: "ignore",
            windowsHide: true
          });
          child.unref();
        } catch {
          await this._runtime.open(String(url), { activate: shouldActivate });
        }
        await this._runtime.sleep(800);
      };
      if (!shouldActivate && typeof this._runtime?._withForegroundRestore === "function") {
        await this._runtime._withForegroundRestore({ restoreFocus: true, restoreCursor: false }, launchWinBrowser);
      } else {
        await launchWinBrowser();
      }
      const tabs = await this.listTabs();
      const matched = tabs[0] || {
        id: `win:${this.name}:${Date.now()}`,
        browser: this.name,
        url: String(url),
        title: "",
        backend: "window"
      };
      return new TabHandle({ ...matched, url: String(url) }, this._runtime);
    }

    const esc = escapeAppleScriptString(url);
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
        url,
        title: "",
        backend: "applescript"
      },
      this._runtime
    );
  }
}

export { normalizeBrowserName };
