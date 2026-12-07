// Computer Use REPL Bridge — MV3 Service Worker
// Connects to the local authenticated localhost WebSocket hosted by the MCP server,
// groups agent-operated tabs into a dedicated tab group, and relays chrome.debugger CDP commands.

const DEFAULT_CONFIG = {
  port: 19222,
  token: "",
  groupTitle: "CUA",
  groupColor: "blue",
  autoGroupCreated: true,
  autoGroupAttached: true,
  enabled: true
};

const ALARM_NAME = "cua-bridge-reconnect";
const RESTRICTED_URL_RE = /^(chrome|chrome-extension|chrome-untrusted|devtools|edge|brave|vivaldi|opera|whale|about|view-source):/i;

let ws = null;
let connecting = false;
let authenticated = false;
let lastStatus = "disconnected"; // disconnected | connecting | connected | auth_failed | no_token | disabled
let lastError = "";
let reconnectDelayMs = 1500;
let reconnectTimer = null;
let lastPingAt = 0;

const attachedTabs = new Set(); // Set<number>
const attachingTabs = new Map(); // Map<number, Promise<void>>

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
  setStatus(nextStatus, err);
}

async function ensureConnected({ force = false } = {}) {
  const cfg = await loadConfig();
  if (!cfg.enabled) {
    disconnectSocket("disabled", "");
    return;
  }
  const token = String(cfg.token || "").trim();
  if (!token) {
    disconnectSocket("no_token", "Enter your bridge token from the plugin data directory.");
    return;
  }
  const port = Number(cfg.port) || DEFAULT_CONFIG.port;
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
      disconnectSocket("auth_failed", msg.error || "Invalid bridge token");
      return;
    }

    if (msg.type === "ping") {
      lastPingAt = Date.now();
      try {
        socket.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      } catch {}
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
      setStatus("auth_failed", ev.reason || "Invalid bridge token");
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
  if (attachedTabs.has(tabId)) return;
  if (attachingTabs.has(tabId)) return attachingTabs.get(tabId);

  const p = (async () => {
    const tab = await chrome.tabs.get(tabId);
    if (!isAttachableUrl(tab.url || "")) {
      throw new Error(`Cannot attach debugger to restricted browser URL: ${tab.url || "(empty)"}`);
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
  if (!attachedTabs.has(tabId)) return { ok: true, detached: false };
  attachedTabs.delete(tabId);
  updateBadge();
  try {
    await chrome.debugger.detach({ tabId });
  } catch {}
  return { ok: true, detached: true };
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
        browser: detectBrowserName(),
        attachedCount: attachedTabs.size,
        lastPingAt,
        config: cfg
      });
      return;
    }
    if (msg?.type === "saveConfig") {
      const next = await saveConfig(msg.config || {});
      reconnectDelayMs = 1500;
      await ensureConnected({ force: true });
      sendResponse({ ok: true, status: lastStatus, config: next });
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

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === ALARM_NAME) {
    ensureConnected();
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
