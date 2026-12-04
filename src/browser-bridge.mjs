import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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

function normalizeBrowserName(name = "chrome") {
  const key = String(name || "chrome").trim().toLowerCase();
  if (key.includes("safari")) return "safari";
  if (key.includes("edge")) return "edge";
  if (key.includes("arc")) return "arc";
  if (key.includes("brave")) return "brave";
  return "chrome";
}

function appNameForBrowser(browserKey) {
  return BROWSER_APP_NAMES[browserKey] || "Google Chrome";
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

// MARK: - CDP Backend (Node 24 native fetch + WebSocket)

async function discoverCdpTargets() {
  const portsRaw = process.env.MAC_CUA_CDP_PORTS || "9222,9223";
  const ports = portsRaw
    .split(",")
    .map((p) => Number(p.trim()))
    .filter((p) => Number.isInteger(p) && p > 0);

  for (const port of ports) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 500);
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const list = await res.json();
      if (Array.isArray(list)) {
        return {
          port,
          targets: list
            .filter((t) => t.type === "page")
            .map((t) => ({
              id: t.id,
              browser: "chrome",
              title: t.title || "",
              url: t.url || "",
              wsUrl: t.webSocketDebuggerUrl || "",
              cdpPort: port,
              backend: "cdp"
            }))
        };
      }
    } catch {
      // CDP not listening on this port
    }
  }
  return null;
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

// MARK: - AppleScript Backend (Zero-config macOS fallback)

async function listBrowserTabsAppleScript(browserKey) {
  const appName = appNameForBrowser(browserKey);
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

export async function listAllBrowserTabs() {
  const cdp = await discoverCdpTargets();
  const tabs = [];
  if (cdp) tabs.push(...cdp.targets);

  const browsersToProbe = cdp ? ["safari", "arc", "edge", "brave"] : ["chrome", "safari", "arc", "edge", "brave"];
  const results = await Promise.all(browsersToProbe.map((b) => listBrowserTabsAppleScript(b)));
  for (const list of results) tabs.push(...list);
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
    this.wsUrl = meta.wsUrl || "";
    this.cdpPort = meta.cdpPort || null;
    this.backend = meta.backend || "applescript";
    this._runtime = runtime;
  }

  async focus() {
    this._runtime._checkCancel();
    if (this.backend === "cdp" && this.cdpPort) {
      await fetch(`http://127.0.0.1:${this.cdpPort}/json/activate/${this.id}`);
      return { ok: true, id: this.id, backend: "cdp" };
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
    const app = await this._runtime.getApp(appNameForBrowser(this.browser), { quiet: true, snapshot: false });
    return app.screenshot({ emit });
  }

  async close() {
    this._runtime._checkCancel();
    if (this.backend === "cdp" && this.cdpPort) {
      await fetch(`http://127.0.0.1:${this.cdpPort}/json/close/${this.id}`);
      return { ok: true, closed: true };
    }
    const appName = appNameForBrowser(this.browser);
    await runOsascript(`tell application "${appName}" to close tab ${this.tabIndex} of window ${this.windowIndex}`);
    return { ok: true, closed: true };
  }
}

export class BrowserHandle {
  constructor(browserName, runtime) {
    this.name = normalizeBrowserName(browserName);
    this.appName = appNameForBrowser(this.name);
    this._runtime = runtime;
  }

  async listTabs() {
    this._runtime._checkCancel();
    if (this.name === "chrome") {
      const cdp = await discoverCdpTargets();
      if (cdp && cdp.targets.length > 0) return cdp.targets;
    }
    return listBrowserTabsAppleScript(this.name);
  }

  async getTab(query) {
    const tabs = await this.listTabs();
    let match = null;
    if (typeof query === "string") {
      match = tabs.find((t) => t.id === query || t.url.includes(query) || t.title.toLowerCase().includes(query.toLowerCase()));
    } else if (query && typeof query === "object") {
      if (query.id) match = tabs.find((t) => t.id === query.id);
      else if (query.url) match = tabs.find((t) => t.url.includes(query.url));
      else if (query.title) match = tabs.find((t) => t.title.toLowerCase().includes(String(query.title).toLowerCase()));
    } else {
      match = tabs[0] || null;
    }
    if (!match) {
      throw new Error(`No matching tab found in ${this.appName} for query: ${JSON.stringify(query)}`);
    }
    return new TabHandle(match, this._runtime);
  }

  async createTab(url) {
    this._runtime._checkCancel();
    if (this.name === "chrome") {
      const cdp = await discoverCdpTargets();
      if (cdp) {
        const res = await fetch(`http://127.0.0.1:${cdp.port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
        if (res.ok) {
          const target = await res.json();
          return new TabHandle(
            {
              id: target.id,
              browser: "chrome",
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
    }

    const esc = escapeAppleScriptString(url);
    const script =
      this.name === "safari"
        ? `tell application "${this.appName}"
             if (count of windows) is 0 then make new document
             set newTab to make new tab at end of tabs of front window with properties {URL:"${esc}"}
             set current tab of front window to newTab
             return "1\t" & (count of tabs of front window)
           end tell`
        : `tell application "${this.appName}"
             if (count of windows) is 0 then make new window
             set newTab to make new tab at end of tabs of front window with properties {URL:"${esc}"}
             set active tab index of front window to (count of tabs of front window)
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
