// Computer Use REPL Bridge — MV3 Service Worker
// Connects to the local authenticated localhost WebSocket hosted by the MCP server,
// groups agent-operated tabs into a dedicated tab group, and relays chrome.debugger CDP commands.

const DEFAULT_CONFIG = {
  port: 19222,
  token: "",
  tokenSource: "", // "" | "native" | "manual"
  autoPair: true,
  groupTitle: "CUA",
  groupColor: "blue",
  autoGroupCreated: true,
  autoGroupAttached: true,
  enabled: true
};

const ALARM_NAME = "cua-bridge-reconnect";
const NATIVE_HOST_NAME = "com.undermilli.computer_use_repl";
const NATIVE_PAIR_COOLDOWN_MS = 15000;
const NATIVE_PAIR_TIMEOUT_MS = 4000;
const RESTRICTED_URL_RE = /^(chrome|chrome-extension|chrome-untrusted|devtools|edge|brave|vivaldi|opera|whale|about|view-source):/i;

let ws = null;
let connecting = false;
let authenticated = false;
let lastStatus = "disconnected"; // disconnected | connecting | connected | auth_failed | no_token | disabled
let lastError = "";
let lastNativePairAt = 0;
let lastNativeError = "";
let reconnectDelayMs = 1500;
let reconnectTimer = null;
let lastPingAt = 0;

const attachedTabs = new Set(); // Set<number>
const attachingTabs = new Map(); // Map<number, Promise<void>>
const detachingTabs = new Map(); // Map<number, Promise<object>>
const pendingBridgeReqs = new Map(); // Map<number, { resolve, reject, timer }>
let nextBridgeReqId = 1;
const SETTINGS_URL_RE = /^http:\/\/127\.0\.0\.1:\d{1,5}\/settings\?token=[a-f0-9]{64}$/;

function detectBrowserName() {
  const ua = (navigator.userAgent || "").toLowerCase();
  if (ua.includes("edg/")) return "edge";
  if (ua.includes("whale/")) return "whale";
  if (ua.includes("opr/") || ua.includes("opera")) return "opera";
  if (ua.includes("vivaldi")) return "vivaldi";
  if (navigator.brave) return "brave";
  return "chrome";
}

async function loadConfig() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_CONFIG));
  return { ...DEFAULT_CONFIG, ...stored };
}

async function saveConfig(patch) {
  const next = { ...(await loadConfig()), ...patch };
  await chrome.storage.local.set(next);
  return next;
}

function updateBadge() {
  try {
    if (lastStatus === "connected") {
      const count = attachedTabs.size;
      chrome.action.setBadgeText({ text: count > 0 ? String(count) : "ON" });
      chrome.action.setBadgeBackgroundColor({ color: count > 0 ? "#2563EB" : "#16A34A" });
    } else if (lastStatus === "auth_failed") {
      chrome.action.setBadgeText({ text: "KEY" });
      chrome.action.setBadgeBackgroundColor({ color: "#DC2626" });
    } else if (lastStatus === "connecting") {
      chrome.action.setBadgeText({ text: "..." });
      chrome.action.setBadgeBackgroundColor({ color: "#D97706" });
    } else {
      chrome.action.setBadgeText({ text: "OFF" });
      chrome.action.setBadgeBackgroundColor({ color: "#64748B" });
    }
  } catch {}
}

function setStatus(status, err = "") {
  lastStatus = status;
  lastError = err;
  updateBadge();
}

function isAttachableUrl(url = "") {
  if (!url) return false;
  return !RESTRICTED_URL_RE.test(url);
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(15000, Math.round(reconnectDelayMs * 1.6));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureConnected();
  }, delay);
}

function disconnectSocket(nextStatus = "disconnected", err = "") {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const cur = ws;
  ws = null;
  connecting = false;
  authenticated = false;
  if (cur) {
    try { cur.close(); } catch {}
  }
  for (const [id, p] of pendingBridgeReqs.entries()) {
    clearTimeout(p.timer);
    pendingBridgeReqs.delete(id);
    p.reject(new Error("Bridge disconnected"));
  }
  setStatus(nextStatus, err);
}

function sendBridgeRequest(method, timeoutMs = 3000) {
  if (!ws || ws.readyState !== WebSocket.OPEN || !authenticated) {
    return Promise.reject(new Error("Connect to the local Computer Use REPL server first."));
  }
  const reqId = nextBridgeReqId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingBridgeReqs.delete(reqId);
      reject(new Error("Local server did not respond (update Computer Use REPL plugin to v1.2.0+)."));
    }, timeoutMs);
    pendingBridgeReqs.set(reqId, { resolve, reject, timer });
    try {
      ws.send(JSON.stringify({ type: "client_request", reqId, method }));
    } catch (err) {
      clearTimeout(timer);
      pendingBridgeReqs.delete(reqId);
      reject(err);
    }
  });
}

async function fetchNativeConfig({ force = false } = {}) {
  if (!chrome.runtime || typeof chrome.runtime.sendNativeMessage !== "function") {
    lastNativeError = "Native messaging API unavailable";
    return { ok: false, error: lastNativeError };
  }
  const now = Date.now();
  if (!force && now - lastNativePairAt < NATIVE_PAIR_COOLDOWN_MS) {
    return { ok: false, skipped: true, error: lastNativeError };
  }
  lastNativePairAt = now;

  let timer = null;
  try {
    const res = await Promise.race([
      new Promise((resolve, reject) => {
        try {
          chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, { type: "get_config" }, (reply) => {
            const rtErr = chrome.runtime.lastError;
            if (rtErr) reject(new Error(rtErr.message || "Native host unavailable"));
            else resolve(reply);
          });
        } catch (err) {
          reject(err);
        }
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Native host pairing timeout")), NATIVE_PAIR_TIMEOUT_MS);
      })
    ]);
    if (!res || res.ok !== true) {
      lastNativeError = String(res?.error || "Native host returned error");
      return { ok: false, error: lastNativeError };
    }
    const token = String(res.token || "").trim();
    if (token.length < 16) {
      lastNativeError = "Local bridge token not initialized yet";
      return { ok: false, error: lastNativeError };
    }
    const rawPort = Number(res.port);
    const port = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535
      ? rawPort
      : DEFAULT_CONFIG.port;
    lastNativeError = "";
    return { ok: true, token, port };
  } catch (err) {
    lastNativeError = err?.message || String(err);
    return { ok: false, error: lastNativeError };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function tryAutoPair({ force = false, currentCfg = null } = {}) {
  const cfg = currentCfg || (await loadConfig());
  if (!force && cfg.autoPair === false) {
    return { ok: false, skipped: true };
  }
  const res = await fetchNativeConfig({ force });
  if (!res.ok) return res;
  const changed = res.token !== String(cfg.token || "").trim() || res.port !== (Number(cfg.port) || DEFAULT_CONFIG.port);
  const next = await saveConfig({
    token: res.token,
    port: res.port,
    tokenSource: "native"
  });
  return { ok: true, changed, config: next };
}

async function ensureConnected({ force = false, allowNativeRefresh = true } = {}) {
  let cfg = await loadConfig();
  if (!cfg.enabled) {
    disconnectSocket("disabled", "");
    return;
  }
  let token = String(cfg.token || "").trim();
  if (!token && allowNativeRefresh && cfg.autoPair !== false) {
    const paired = await tryAutoPair({ force, currentCfg: cfg });
    if (paired.ok && paired.config) {
      cfg = paired.config;
      token = String(cfg.token || "").trim();
    }
  }
  if (!token) {
    disconnectSocket(
      "no_token",
      cfg.autoPair !== false
        ? "Waiting for local plugin auto-pair (or paste token from extension-token.txt)."
        : "Enter your bridge token from extension-token.txt."
    );
    return;
  }
  const rawPort = Number(cfg.port);
  const port = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535
    ? rawPort
    : DEFAULT_CONFIG.port;
  if (!force && ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  if (force && ws) {
    disconnectSocket("disconnected", "");
  }
  if (connecting) return;

  connecting = true;
  authenticated = false;
  setStatus("connecting", "");

  let socket;
  try {
    socket = new WebSocket(`ws://127.0.0.1:${port}/`);
  } catch (err) {
    connecting = false;
    setStatus("disconnected", err?.message || "Failed to construct WebSocket");
    scheduleReconnect();
    return;
  }

  ws = socket;
  let handledAuthFailure = false;

  async function handleAuthFailure(reason) {
    if (handledAuthFailure) return;
    handledAuthFailure = true;
    disconnectSocket("auth_failed", reason || "Invalid bridge token");
    if (allowNativeRefresh && cfg.autoPair !== false) {
      const refreshed = await tryAutoPair({ force: false, currentCfg: cfg });
      if (refreshed.ok && refreshed.changed) {
        reconnectDelayMs = 1500;
        await ensureConnected({ force: true, allowNativeRefresh: false });
      }
    }
  }

  socket.addEventListener("open", () => {
    if (ws !== socket) {
      try { socket.close(); } catch {}
      return;
    }
    const manifest = chrome.runtime.getManifest();
    socket.send(
      JSON.stringify({
        type: "hello",
        token,
        browser: detectBrowserName(),
        version: manifest.version,
        extensionId: chrome.runtime.id
      })
    );
  });

  socket.addEventListener("message", async (ev) => {
    if (ws !== socket) return;
    let msg;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }

    if (msg.type === "welcome") {
      connecting = false;
      authenticated = true;
      reconnectDelayMs = 1500;
      lastPingAt = Date.now();
      setStatus("connected", "");
      return;
    }

    if (msg.type === "auth_error") {
      connecting = false;
      authenticated = false;
      await handleAuthFailure(msg.error || "Invalid bridge token");
      return;
    }

    if (msg.type === "ping") {
      lastPingAt = Date.now();
      try {
        socket.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      } catch {}
      return;
    }

    if (msg.type === "client_response" && msg.reqId !== undefined && pendingBridgeReqs.has(msg.reqId)) {
      const p = pendingBridgeReqs.get(msg.reqId);
      pendingBridgeReqs.delete(msg.reqId);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(String(msg.error)));
      else p.resolve(msg.result);
      return;
    }

    if (msg.id !== undefined && msg.method) {
      try {
        const result = await handleRpc(msg.method, msg.params || {});
        if (ws === socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ id: msg.id, result }));
        }
      } catch (err) {
        if (ws === socket && socket.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              id: msg.id,
              error: { message: err?.message || String(err), code: err?.code || "ERR_EXT" }
            })
          );
        }
      }
    }
  });

  socket.addEventListener("close", (ev) => {
    if (ws !== socket) return;
    ws = null;
    connecting = false;
    authenticated = false;
    if (ev.code === 4001 || ev.code === 4003) {
      handleAuthFailure(ev.reason || "Invalid bridge token");
      return;
    }
    if (lastStatus !== "disabled" && lastStatus !== "no_token" && lastStatus !== "auth_failed") {
      setStatus("disconnected", ev.reason || "Waiting for local MCP server");
      scheduleReconnect();
    }
  });

  socket.addEventListener("error", () => {
    // close handler will run immediately after
  });
}

// MARK: - Tab Group Helpers

async function ensureTabInAgentGroup(tabId, { windowId = null, force = false } = {}) {
  if (!chrome.tabGroups || !chrome.tabs.group) return null;
  const cfg = await loadConfig();
  if (!force && !cfg.groupTitle) return null;

  const title = String(cfg.groupTitle || "CUA").trim() || "CUA";
  const color = cfg.groupColor || "blue";

  try {
    const tab = await chrome.tabs.get(tabId);
    const targetWinId = windowId ?? tab.windowId;
    if (tab.pinned) return null;

    if (typeof tab.groupId === "number" && tab.groupId >= 0) {
      try {
        const existingGroup = await chrome.tabGroups.get(tab.groupId);
        if (existingGroup && existingGroup.title === title) return tab.groupId;
      } catch {}
    }

    const groups = await chrome.tabGroups.query({ windowId: targetWinId, title });
    if (groups.length > 0) {
      const gid = groups[0].id;
      await chrome.tabs.group({ groupId: gid, tabIds: [tabId] });
      return gid;
    }

    const newGroupId = await chrome.tabs.group({
      createProperties: { windowId: targetWinId },
      tabIds: [tabId]
    });
    await chrome.tabGroups.update(newGroupId, { title, color, collapsed: false });
    return newGroupId;
  } catch {
    return null;
  }
}

// MARK: - Debugger Attach / Detach

async function ensureDebuggerAttached(tabId) {
  if (detachingTabs.has(tabId)) {
    try { await detachingTabs.get(tabId); } catch {}
  }
  if (attachedTabs.has(tabId)) return;
  if (attachingTabs.has(tabId)) return attachingTabs.get(tabId);

  const p = (async () => {
    let tab = await chrome.tabs.get(tabId);
    let url = tab.url || "";
    const pending = tab.pendingUrl || "";
    // Newly created tabs briefly have empty committed tab.url while pendingUrl is already an attachable HTTP(S) URL.
    // Only use pendingUrl to decide whether to wait; require a committed attachable tab.url before attaching.
    if (!url && pending && isAttachableUrl(pending)) {
      const deadline = Date.now() + 2500;
      while (!url && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
        tab = await chrome.tabs.get(tabId);
        url = tab.url || "";
      }
    }
    if (!url) {
      const err = new Error("Cannot attach debugger to restricted browser URL: (empty)");
      err.code = "ERR_EMPTY_TAB_URL";
      throw err;
    }
    if (!isAttachableUrl(url)) {
      throw new Error(`Cannot attach debugger to restricted browser URL: ${url}`);
    }
    try {
      await chrome.debugger.attach({ tabId }, "1.3");
    } catch (err) {
      const msg = String(err?.message || "");
      if (!msg.includes("Already attached")) {
        throw err;
      }
    }
    attachedTabs.add(tabId);
    updateBadge();

    const cfg = await loadConfig();
    if (cfg.autoGroupAttached) {
      await ensureTabInAgentGroup(tabId, { windowId: tab.windowId });
    }
  })().finally(() => {
    attachingTabs.delete(tabId);
  });

  attachingTabs.set(tabId, p);
  return p;
}

async function detachTab(tabId) {
  if (detachingTabs.has(tabId)) return detachingTabs.get(tabId);
  const p = (async () => {
    if (attachingTabs.has(tabId)) {
      try { await attachingTabs.get(tabId); } catch {}
    }
    if (!attachedTabs.has(tabId)) return { ok: true, detached: false };
    attachedTabs.delete(tabId);
    updateBadge();
    try {
      await chrome.debugger.detach({ tabId });
    } catch {}
    return { ok: true, detached: true };
  })().finally(() => {
    detachingTabs.delete(tabId);
  });
  detachingTabs.set(tabId, p);
  return p;
}

async function detachAllTabs() {
  const ids = [...attachedTabs];
  attachedTabs.clear();
  updateBadge();
  await Promise.all(
    ids.map(async (tabId) => {
      try {
        await chrome.debugger.detach({ tabId });
      } catch {}
    })
  );
  return { ok: true, count: ids.length };
}

chrome.debugger.onDetach.addListener((source) => {
  if (typeof source?.tabId === "number") {
    attachedTabs.delete(source.tabId);
    updateBadge();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (attachedTabs.delete(tabId)) {
    updateBadge();
  }
});

// MARK: - RPC Dispatcher

async function handleRpc(method, params) {
  switch (method) {
    case "listTabs": {
      const tabs = await chrome.tabs.query({});
      return {
        browser: detectBrowserName(),
        tabs: tabs.map((t) => ({
          id: String(t.id),
          tabId: t.id,
          windowId: t.windowId,
          index: t.index,
          title: t.title || "",
          url: t.url || t.pendingUrl || "",
          active: Boolean(t.active),
          groupId: typeof t.groupId === "number" ? t.groupId : -1,
          pinned: Boolean(t.pinned),
          attachable: isAttachableUrl(t.url || t.pendingUrl || "")
        }))
      };
    }

    case "createTab": {
      const url = String(params.url || "about:blank");
      const active = Boolean(params.active);
      const createOpts = { url, active };
      if (typeof params.windowId === "number" && params.windowId > 0) {
        createOpts.windowId = params.windowId;
      }
      const tab = await chrome.tabs.create(createOpts);
      const cfg = await loadConfig();
      let groupId = tab.groupId ?? -1;
      if (params.group !== false && cfg.autoGroupCreated && typeof tab.id === "number") {
        const gid = await ensureTabInAgentGroup(tab.id, { windowId: tab.windowId });
        if (typeof gid === "number") groupId = gid;
      }
      return {
        id: String(tab.id),
        tabId: tab.id,
        windowId: tab.windowId,
        index: tab.index,
        title: tab.title || "",
        url: tab.url || tab.pendingUrl || url,
        active: Boolean(tab.active),
        groupId
      };
    }

    case "groupTab": {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) throw new Error("Invalid tabId");
      const gid = await ensureTabInAgentGroup(tabId, { force: true });
      return { ok: gid !== null, groupId: gid };
    }

    case "activateTab": {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) throw new Error("Invalid tabId");
      const tab = await chrome.tabs.update(tabId, { active: true });
      if (params.focusWindow !== false && tab?.windowId) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return { ok: true, tabId };
    }

    case "navigateTab": {
      const tabId = Number(params.tabId);
      const url = String(params.url || "");
      if (!Number.isInteger(tabId) || !url) throw new Error("Invalid tabId or url");
      await chrome.tabs.update(tabId, { url });
      return { ok: true, tabId, url };
    }

    case "closeTab": {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) throw new Error("Invalid tabId");
      await detachTab(tabId);
      await chrome.tabs.remove(tabId);
      return { ok: true, closed: true };
    }

    case "detachTab": {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) throw new Error("Invalid tabId");
      return detachTab(tabId);
    }

    case "detachAll": {
      return detachAllTabs();
    }

    case "cdp": {
      const tabId = Number(params.tabId);
      const cdpMethod = String(params.method || "");
      const cdpParams = params.params && typeof params.params === "object" ? params.params : {};
      if (!Number.isInteger(tabId) || !cdpMethod) {
        throw new Error("Missing tabId or CDP method");
      }
      await ensureDebuggerAttached(tabId);
      try {
        return await chrome.debugger.sendCommand({ tabId }, cdpMethod, cdpParams);
      } catch (err) {
        const msg = String(err?.message || "");
        if (msg.includes("Debugger is not attached")) {
          attachedTabs.delete(tabId);
          await ensureDebuggerAttached(tabId);
          return await chrome.debugger.sendCommand({ tabId }, cdpMethod, cdpParams);
        }
        throw err;
      }
    }

    default:
      throw new Error(`Unknown extension RPC method: ${method}`);
  }
}

// MARK: - Popup Messaging & Lifecycle Watchdog

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === "getStatus") {
      const cfg = await loadConfig();
      sendResponse({
        status: lastStatus,
        authenticated,
        error: lastError,
        lastNativeError,
        browser: detectBrowserName(),
        extensionId: chrome.runtime.id,
        nativeHostName: NATIVE_HOST_NAME,
        tokenSource: cfg.tokenSource || (cfg.token ? "manual" : ""),
        attachedCount: attachedTabs.size,
        lastPingAt,
        config: cfg
      });
      return;
    }
    if (msg?.type === "saveConfig") {
      const prev = await loadConfig();
      const incoming = { ...(msg.config || {}) };
      if (typeof incoming.token === "string") {
        const trimmed = incoming.token.trim();
        incoming.token = trimmed;
        if (!trimmed) incoming.tokenSource = "";
        else if (trimmed !== String(prev.token || "").trim()) incoming.tokenSource = "manual";
      }
      const next = await saveConfig(incoming);
      reconnectDelayMs = 1500;
      await ensureConnected({ force: true });
      sendResponse({ ok: true, status: lastStatus, config: next });
      return;
    }
    if (msg?.type === "autoPair") {
      const paired = await tryAutoPair({ force: true });
      if (paired.ok) {
        reconnectDelayMs = 1500;
        await ensureConnected({ force: true, allowNativeRefresh: false });
      }
      sendResponse({
        ok: Boolean(paired.ok),
        status: lastStatus,
        error: paired.ok ? "" : (paired.error || "Local pairing host not found"),
        config: paired.config || (await loadConfig())
      });
      return;
    }
    if (msg?.type === "reconnect") {
      reconnectDelayMs = 1500;
      await ensureConnected({ force: true });
      sendResponse({ ok: true, status: lastStatus });
      return;
    }
    if (msg?.type === "detachAll") {
      const res = await detachAllTabs();
      sendResponse(res);
      return;
    }
    if (msg?.type === "openVisualSettings") {
      try {
        const res = await sendBridgeRequest("getSettingsUrl", 3000);
        if (!res?.ok || !res?.url || !SETTINGS_URL_RE.test(res.url)) {
          sendResponse({ ok: false, error: res?.error || "Settings page unavailable on local server." });
          return;
        }
        await chrome.tabs.create({ url: res.url, active: true });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
      return;
    }
    sendResponse({ ok: false, error: "unknown_message" });
  })();
  return true;
});

function setupWatchdogAlarm() {
  try {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 });
  } catch {
    try {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
    } catch {}
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm?.name !== ALARM_NAME) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    const cfg = await loadConfig();
    if (cfg.enabled && cfg.autoPair !== false && (lastStatus === "disconnected" || lastStatus === "auth_failed" || lastStatus === "no_token")) {
      await tryAutoPair({ force: false, currentCfg: cfg });
    }
    await ensureConnected({ allowNativeRefresh: false });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  setupWatchdogAlarm();
  ensureConnected();
});

chrome.runtime.onStartup.addListener(() => {
  setupWatchdogAlarm();
  ensureConnected();
});

setupWatchdogAlarm();
ensureConnected();
