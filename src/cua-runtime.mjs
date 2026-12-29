import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { types as utilTypes } from "node:util";
import {
  IS_WINDOWS,
  BIN_DIR,
  STATE_DIR,
  ensureStateDir,
  assertNotCanceled,
  glideCursor,
  pulseClick,
  notifyTurnEnded
} from "./guardian-client.mjs";
import { DOC_STATE, DOC_APP, DOC_BROWSER, DOC_FULL } from "./docs-templates.mjs";
import {
  BrowserHandle,
  OFFICIAL_EXTENSION_ID,
  EXTENSION_STORE_URL,
  listAllBrowserTabs,
  normalizeBrowserName,
  getActivePortStatus,
  resetBrowserCdpCooldown,
  getExtensionBridgeStatus,
  registerExtensionId,
  detachAllExtensionTabs,
  openExtensionStoreInExternalBrowser
} from "./browser-bridge.mjs";
import { getSettingsPageUrl } from "./extension-bridge.mjs";
import {
  getJevStatus,
  locateVisualElements,
  checkVisualCondition
} from "./jev-client.mjs";

let _clipboardLockTail = Promise.resolve();
async function withClipboardLock(fn) {
  const prev = _clipboardLockTail;
  let release;
  _clipboardLockTail = new Promise((r) => { release = r; });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function uniqueShotId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const HELPER_NAME = IS_WINDOWS ? "WinCuaHelper" : "MacCuaHelper";
export const HELPER_BIN = path.join(BIN_DIR, IS_WINDOWS ? "WinCuaHelper.exe" : "MacCuaHelper");
export const PERMISSIONS_PATH = path.join(STATE_DIR, "permissions.json");
export const HISTORY_PATH = path.join(STATE_DIR, "history.jsonl");
export const SCREENSHOTS_DIR = path.join(STATE_DIR, "screenshots");

const PRIMARY_MODIFIER = IS_WINDOWS ? "ctrl" : "cmd";

const DEFAULT_DENIED_APPS = [
  "1Password",
  "1Password.exe",
  "com.1password.1password",
  "Keychain Access",
  "com.apple.keychainaccess",
  "Bitwarden",
  "Bitwarden.exe",
  "com.bitwarden.desktop",
  "KeePass",
  "KeePass.exe",
  "KeePassXC",
  "KeePassXC.exe"
];

function loadPermissionsFile() {
  ensureStateDir();
  if (!fs.existsSync(PERMISSIONS_PATH)) {
    const initial = {
      mode: "allowlist-except-denied",
      deniedApps: DEFAULT_DENIED_APPS,
      allowedApps: []
    };
    fs.writeFileSync(PERMISSIONS_PATH, JSON.stringify(initial, null, 2), { mode: 0o600 });
    return initial;
  }
  try {
    return JSON.parse(fs.readFileSync(PERMISSIONS_PATH, "utf8"));
  } catch {
    return { mode: "allowlist-except-denied", deniedApps: DEFAULT_DENIED_APPS, allowedApps: [] };
  }
}

function savePermissionsFile(data) {
  ensureStateDir();
  fs.writeFileSync(PERMISSIONS_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function appendHistory(entry) {
  try {
    ensureStateDir();
    const record = { ts: new Date().toISOString(), ...entry };
    fs.appendFileSync(HISTORY_PATH, JSON.stringify(record) + "\n", { mode: 0o600 });
  } catch {}
}

function pruneOldScreenshots(maxFiles = 50) {
  try {
    if (!fs.existsSync(SCREENSHOTS_DIR)) return;
    const files = fs
      .readdirSync(SCREENSHOTS_DIR)
      .filter((f) => /\.(png|jpe?g)$/i.test(f))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(SCREENSHOTS_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const stale of files.slice(maxFiles)) {
      fs.unlinkSync(path.join(SCREENSHOTS_DIR, stale.name));
    }
  } catch {}
}

export function callHelper(subcmd, payload = {}, timeoutMs = 20000, callOpts = {}) {
  if (!callOpts.ignoreCancel) {
    assertNotCanceled();
  }
  return new Promise((resolve, reject) => {
    const child = spawn(HELPER_BIN, [subcmd], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    let finished = false;
    let killTimer = null;

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      try {
        child.kill(IS_WINDOWS ? "SIGKILL" : "SIGTERM");
      } catch {}
      if (!IS_WINDOWS) {
        killTimer = setTimeout(() => {
          try { child.kill("SIGKILL"); } catch {}
        }, 1000);
        killTimer.unref?.();
      }
      reject(new Error(`${HELPER_NAME} ${subcmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
    child.on("error", (err) => {
      if (killTimer) clearTimeout(killTimer);
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code, signal) => {
      if (killTimer) clearTimeout(killTimer);
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const trimmed = stdout.trim();
      if (!trimmed) {
        reject(new Error(`${HELPER_NAME} ${subcmd} exited (code=${code}, signal=${signal}): ${stderr.trim() || "no output"}`));
        return;
      }
      try {
        const parsed = JSON.parse(trimmed);
        resolve(parsed);
      } catch {
        reject(new Error(`${HELPER_NAME} ${subcmd} returned non-JSON: ${trimmed.slice(0, 300)} ${stderr.slice(0, 300)}`));
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

function formatSnapshotSummary(snap, maxLines = 80) {
  const header = `App: ${snap.appName} (pid=${snap.pid}, bundle=${snap.bundleId || "n/a"}, active=${snap.active})`;
  const winLines = (snap.windows || []).map((w) => {
    const f = w.frame ? `${w.frame.x},${w.frame.y} ${w.frame.width}x${w.frame.height}` : "n/a";
    return `  [win ${w.index}] "${w.title}" (${f}${w.minimized ? ", minimized" : ""}${w.main ? ", main" : ""})`;
  });

  const elLines = [];
  for (const el of (snap.elements || []).slice(0, maxLines)) {
    const indent = "  ".repeat(Math.min(el.depth || 0, 6));
    const roleShort = String(el.role || "").replace(/^AX/, "");
    const parts = [`${indent}${el.ref} ${roleShort}`];
    if (el.title) parts.push(`title=${JSON.stringify(el.title)}`);
    if (el.description && el.description !== el.title) parts.push(`desc=${JSON.stringify(el.description)}`);
    if (el.value !== undefined && el.value !== null && el.value !== "") {
      parts.push(`val=${JSON.stringify(String(el.value).slice(0, 80))}`);
    }
    if (el.placeholder) parts.push(`placeholder=${JSON.stringify(el.placeholder)}`);
    if (el.focused) parts.push("[focused]");
    if (el.enabled === false) parts.push("[disabled]");
    if (el.frame) parts.push(`(${Math.round(el.frame.x)},${Math.round(el.frame.y)} ${Math.round(el.frame.width)}x${Math.round(el.frame.height)})`);
    elLines.push(parts.join(" "));
  }
  if ((snap.elements || []).length > maxLines) {
    elLines.push(`  ... (${snap.elements.length - maxLines} more elements in app.elements; use app.find(...) to filter)`);
  }
  return [header, "Windows:", ...(winLines.length ? winLines : ["  (none)"]), `Elements (${snap.elementCount}${snap.truncated ? ", truncated" : ""}):`, ...elLines].join("\n");
}

const ACTIONABLE_ANNOTATION_ROLES = new Set([
  // macOS Accessibility roles
  "AXButton",
  "AXCheckBox",
  "AXSwitch",
  "AXRadioButton",
  "AXPopUpButton",
  "AXComboBox",
  "AXTextField",
  "AXTextArea",
  "AXSearchField",
  "AXSecureTextField",
  "AXLink",
  "AXTab",
  "AXSlider",
  "AXMenuButton",
  "AXToolbarButton",
  "AXDisclosureTriangle",
  "AXSegmentedControl",
  "AXIncrementor",
  "AXColorWell",
  // Windows UI Automation roles
  "Button",
  "CheckBox",
  "RadioButton",
  "ComboBox",
  "Edit",
  "Document",
  "Hyperlink",
  "TabItem",
  "Slider",
  "MenuItem",
  "SplitButton",
  "Spinner"
]);

const CONTAINER_OR_TEXT_ROLES = new Set([
  // macOS
  "AXStaticText",
  "AXImage",
  "AXGroup",
  "AXRow",
  "AXCell",
  "AXOutlineRow",
  "AXScrollArea",
  "AXWindow",
  // Windows UIA
  "Text",
  "Image",
  "Pane",
  "Group",
  "Window",
  "Custom",
  "ScrollBar",
  "TitleBar",
  "StatusBar",
  "Header",
  "ToolBar",
  "MenuBar",
  "Tab",
  "List",
  "Tree",
  "Table"
]);

const ACTIONABLE_AX_ACTIONS = new Set([
  // macOS AX actions
  "AXPress",
  "AXConfirm",
  "AXPick",
  "AXOpen",
  "AXIncrement",
  "AXDecrement",
  // Windows UIA actions
  "Invoke",
  "Toggle",
  "Select",
  "SetValue",
  "ExpandCollapse",
  "Expand"
]);

const ROLE_ALIASES = {
  button: ["button", "axbutton", "splitbutton", "axtoolbarbutton", "axmenubutton"],
  edit: ["edit", "document", "axtextfield", "axtextarea", "axsearchfield", "axsecuretextfield"],
  textfield: ["edit", "document", "axtextfield", "axsearchfield", "axsecuretextfield"],
  textarea: ["document", "edit", "axtextarea"],
  document: ["document", "edit", "axtextarea"],
  checkbox: ["checkbox", "axcheckbox", "axswitch"],
  radiobutton: ["radiobutton", "axradiobutton"],
  combobox: ["combobox", "axcombobox", "axpopupbutton"],
  link: ["hyperlink", "axlink"],
  hyperlink: ["hyperlink", "axlink"],
  tab: ["tabitem", "tab", "axtab"],
  tabitem: ["tabitem", "axtab"],
  menuitem: ["menuitem", "axmenuitem"],
  text: ["text", "axstatictext"],
  statictext: ["text", "axstatictext"]
};

function expandRoleFilters(roles) {
  if (!Array.isArray(roles) || roles.length === 0) return [];
  const expanded = new Set();
  for (const raw of roles) {
    const clean = String(raw || "").trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const base = lower.replace(/^ax/, "");
    expanded.add(clean);
    expanded.add(base);
    expanded.add(`ax${base}`);
    const aliases = ROLE_ALIASES[base];
    if (aliases) {
      for (const a of aliases) expanded.add(a);
    }
  }
  return [...expanded];
}

function matchesRole(elementRole, queryRole) {
  const role = String(elementRole || "").toLowerCase();
  const want = String(queryRole || "").toLowerCase();
  if (role === want || role === `ax${want}` || role.replace(/^ax/, "") === want.replace(/^ax/, "")) {
    return true;
  }
  const normalizedWant = want.replace(/^ax/, "");
  const aliases = ROLE_ALIASES[normalizedWant];
  return Boolean(aliases && aliases.includes(role));
}

function parseBoolEnv(val, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  const v = String(val).trim().toLowerCase();
  if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
  if (v === "0" || v === "false" || v === "no" || v === "off") return false;
  return fallback;
}

function normalizeBackgroundMode(val, fallback = "strict") {
  const v = String(val ?? "").trim().toLowerCase();
  if (v === "strict" || v === "auto" || v === "foreground") return v;
  return fallback;
}

function defaultRuntimeMode() {
  const rawBg = process.env.CUA_REPL_DEFAULT_BACKGROUND ?? process.env.MAC_CUA_DEFAULT_BACKGROUND;
  const rawAllowFg = process.env.CUA_REPL_ALLOW_FOREGROUND ?? process.env.AGY_CUA_ALLOW_FOREGROUND;
  return {
    background: normalizeBackgroundMode(rawBg, "strict"),
    allowForeground: parseBoolEnv(rawAllowFg, true),
    restoreFocus: parseBoolEnv(process.env.CUA_REPL_RESTORE_FOCUS, true),
    restoreCursor: parseBoolEnv(process.env.CUA_REPL_RESTORE_CURSOR, true)
  };
}

function resolvePreferBackground(opts = {}, mode = null) {
  if (opts.foreground === true || opts.background === false || opts.background === "foreground") {
    return false;
  }
  if (opts.background === "strict" || opts.background === "auto" || opts.background === true) {
    return true;
  }
  return (mode?.background ?? "strict") !== "foreground";
}

function resolveStrictBackground(opts = {}, mode = null) {
  if (opts.background === "strict" || opts.postToPid === true) return true;
  if (
    opts.foreground === true ||
    opts.postToPid === false ||
    opts.background === false ||
    opts.background === "foreground" ||
    opts.activate === true ||
    opts.background === "auto"
  ) {
    return false;
  }
  return (mode?.background ?? "strict") === "strict";
}

function selectAnnotations(elements, mode, windowBounds = null) {
  const winArea =
    windowBounds && windowBounds.width > 0 && windowBounds.height > 0
      ? windowBounds.width * windowBounds.height
      : null;

  const seenFrames = new Set();
  const out = [];

  for (const el of elements) {
    if (!el.frame || el.frame.width < 6 || el.frame.height < 6) continue;
    if (el.enabled === false) continue;

    if (mode !== "all") {
      // Actionable mode: skip pure text/containers/huge scroll areas so screenshot stays clean
      if (CONTAINER_OR_TEXT_ROLES.has(el.role)) {
        const hasDirectAction = (el.actions || []).some((a) => ACTIONABLE_AX_ACTIONS.has(a));
        if (!hasDirectAction || el.frame.width > 320 || el.frame.height > 64) continue;
      } else if (!ACTIONABLE_ANNOTATION_ROLES.has(el.role)) {
        const hasDirectAction = (el.actions || []).some((a) => ACTIONABLE_AX_ACTIONS.has(a));
        if (!hasDirectAction) continue;
      }

      if (winArea && el.frame.width * el.frame.height > winArea * 0.35) continue;
    } else if (!el.interactive) {
      continue;
    }

    const key = `${Math.round(el.frame.x / 4)},${Math.round(el.frame.y / 4)},${Math.round(el.frame.width / 4)},${Math.round(el.frame.height / 4)}`;
    if (seenFrames.has(key)) continue;
    seenFrames.add(key);

    out.push({
      ref: el.ref,
      x: el.frame.x,
      y: el.frame.y,
      width: el.frame.width,
      height: el.frame.height,
      role: el.role
    });
    if (out.length >= 100) break;
  }
  return out;
}

function parseHotkeyString(combo) {
  const parts = String(combo)
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) throw new Error(`Invalid hotkey: ${combo}`);
  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1);
  return { key, modifiers };
}

export class ElementHandle {
  constructor(node, appHandle) {
    this.ref = node.ref;
    this.path = node.path;
    this.role = node.role;
    this.subrole = node.subrole || null;
    this.title = node.title || "";
    this.description = node.description || "";
    this.value = node.value ?? "";
    this.placeholder = node.placeholder || "";
    this.identifier = node.identifier || "";
    this.enabled = node.enabled !== false;
    this.focused = Boolean(node.focused);
    this.interactive = Boolean(node.interactive);
    this.frame = node.frame || null;
    this.actions = node.actions || [];
    this._app = appHandle;
  }

  get center() {
    if (!this.frame) return null;
    return {
      x: Math.round((this.frame.x + this.frame.width / 2) * 10) / 10,
      y: Math.round((this.frame.y + this.frame.height / 2) * 10) / 10
    };
  }

  async click(opts = {}) {
    return this._app.click(this, opts);
  }

  async doubleClick(opts = {}) {
    return this._app.click(this, { ...opts, count: 2 });
  }

  async rightClick(opts = {}) {
    return this._app.click(this, { ...opts, button: "right" });
  }

  async setValue(text, opts = {}) {
    return this._app.type(text, { ...opts, ref: this, clear: true });
  }

  async type(text, opts = {}) {
    return this._app.type(text, { ...opts, ref: this });
  }

  async toggle(opts = {}) {
    this._app._runtime._checkCancel();
    const guardForeground = opts.guardForeground ?? (this._app._runtime._restoreDepth === 0);
    return callHelper("ax-action", { pid: this._app.pid, path: this.path, action: "toggle", guardForeground: Boolean(guardForeground) });
  }

  async select(opts = {}) {
    this._app._runtime._checkCancel();
    const guardForeground = opts.guardForeground ?? (this._app._runtime._restoreDepth === 0);
    return callHelper("ax-action", { pid: this._app.pid, path: this.path, action: "select", guardForeground: Boolean(guardForeground) });
  }

  async focus(opts = {}) {
    this._app._runtime._checkCancel();
    const preserveForeground = opts.preserveForeground ?? resolveStrictBackground(opts, this._app._runtime._mode);
    return callHelper("ax-action", {
      pid: this._app.pid,
      path: this.path,
      action: "focus",
      preserveForeground: Boolean(preserveForeground)
    });
  }

  async scrollToVisible(opts = {}) {
    this._app._runtime._checkCancel();
    const guardForeground = opts.guardForeground ?? (this._app._runtime._restoreDepth === 0);
    return callHelper("ax-action", { pid: this._app.pid, path: this.path, action: "scrollToVisible", guardForeground: Boolean(guardForeground) });
  }

  async inspect() {
    this._app._runtime._checkCancel();
    return callHelper("ax-action", { pid: this._app.pid, path: this.path, action: "inspect" });
  }

  toJSON() {
    return {
      ref: this.ref,
      path: this.path,
      role: this.role,
      subrole: this.subrole,
      title: this.title,
      description: this.description,
      value: this.value,
      placeholder: this.placeholder,
      identifier: this.identifier,
      enabled: this.enabled,
      focused: this.focused,
      interactive: this.interactive,
      frame: this.frame,
      center: this.center,
      actions: this.actions
    };
  }
}

export class AppHandle {
  constructor(meta, runtime) {
    this.pid = meta.pid;
    this.name = meta.name;
    this.bundleId = meta.bundleId || "";
    this.path = meta.path || "";
    this._runtime = runtime;
    this.elements = [];
    this._byRef = new Map();
    this._lastSnapshot = null;
    this._lastWindowId = null;
  }

  toJSON() {
    return {
      pid: this.pid,
      name: this.name,
      bundleId: this.bundleId,
      path: this.path,
      lastWindowId: this._lastWindowId,
      elementCount: this.elements.length
    };
  }

  _assertAllowed() {
    this._runtime._assertAppAllowed(this.name, this.bundleId);
  }

  _resolveTargetElement(target) {
    if (target instanceof ElementHandle) return target;
    if (typeof target === "string") {
      const normalized = target.startsWith("@") ? target : `@${target}`;
      const el = this._byRef.get(normalized);
      if (!el) throw new Error(`Unknown element ref '${target}' for ${this.name}. Run await app.snapshot() first.`);
      return el;
    }
    return null;
  }

  async snapshot(opts = {}) {
    this._assertAllowed();
    const t0 = Date.now();
    const expandedRoles = expandRoleFilters(opts.roles);
    const snap = await callHelper("snapshot", {
      pid: this.pid,
      maxDepth: opts.maxDepth ?? 12,
      maxElements: opts.maxElements ?? 450,
      maxVisitedNodes: opts.maxVisitedNodes ?? 3500,
      budgetMs: opts.budgetMs ?? 3500,
      interactiveOnly: opts.interactiveOnly ?? false,
      windowIndex: opts.windowIndex,
      windowTitle: opts.windowTitle,
      windowId: opts.windowId,
      sheetOnly: Boolean(opts.sheetOnly),
      ...(expandedRoles.length ? { roles: expandedRoles } : {}),
      ...(typeof opts.filter === "string" && opts.filter.trim() ? { filter: opts.filter.trim() } : {})
    });
    if (!snap.ok) {
      throw new Error(snap.error || "Failed to capture accessibility snapshot");
    }
    this._lastSnapshot = snap;
    if (snap.windowId || opts.windowId) {
      this._lastWindowId = snap.windowId || opts.windowId;
    }
    this._byRef.clear();
    this.elements = (snap.elements || []).map((n) => {
      const h = new ElementHandle(n, this);
      this._byRef.set(h.ref, h);
      return h;
    });
    appendHistory({
      app: this.name,
      pid: this.pid,
      action: "snapshot",
      elementCount: snap.elementCount,
      ...(typeof snap.visitedCount === "number" ? { visitedCount: snap.visitedCount } : {}),
      ...(snap.truncationReason ? { truncationReason: snap.truncationReason } : {}),
      ms: Date.now() - t0,
      ok: true
    });
    return {
      ...snap,
      elements: this.elements,
      summary: formatSnapshotSummary(snap, opts.maxSummaryLines ?? 80)
    };
  }

  element(ref) {
    return this._resolveTargetElement(ref);
  }

  findAll(query) {
    if (!this.elements.length) return [];
    const matchText = (el, needle) => {
      const haystack = [el.title, el.description, el.value, el.placeholder, el.identifier].filter(Boolean).join(" ");
      if (utilTypes.isRegExp(needle)) return needle.test(haystack);
      return haystack.toLowerCase().includes(String(needle).toLowerCase());
    };

    return this.elements.filter((el) => {
      if (typeof query === "string" || utilTypes.isRegExp(query)) {
        return matchText(el, query);
      }
      if (query && typeof query === "object") {
        if (query.role && !matchesRole(el.role, query.role)) return false;
        if (query.title && !matchText({ title: el.title }, query.title)) return false;
        if (query.description && !matchText({ description: el.description }, query.description)) return false;
        if (query.identifier && !String(el.identifier || "").toLowerCase().includes(String(query.identifier).toLowerCase())) return false;
        if (query.text && !matchText(el, query.text)) return false;
        if (query.interactive !== undefined && el.interactive !== query.interactive) return false;
        if (query.enabled !== undefined && el.enabled !== query.enabled) return false;
        return true;
      }
      return true;
    });
  }

  find(query) {
    return this.findAll(query)[0] || null;
  }

  async windows() {
    const st = await callHelper("state", { includeAccessory: true });
    if (!st.ok) throw new Error(st.error || "Failed to list windows");
    const found = (st.apps || []).find((a) => a.pid === this.pid);
    return found ? found.windows : [];
  }

  async _windowOrigin() {
    const wins = await this.windows();
    const primary = wins.find((w) => w.onScreen) || wins[0];
    return primary?.bounds ? { x: primary.bounds.x, y: primary.bounds.y } : { x: 0, y: 0 };
  }

  async _resolveCoords(target, relative = false) {
    if (target && typeof target === "object" && typeof target.x === "number" && typeof target.y === "number") {
      if (relative) {
        const origin = await this._windowOrigin();
        return { x: origin.x + target.x, y: origin.y + target.y };
      }
      return { x: target.x, y: target.y };
    }
    const el = this._resolveTargetElement(target);
    if (el) {
      const live = await callHelper("ax-action", { pid: this.pid, path: el.path, action: "inspect" });
      const f = live?.frame || el.frame;
      if (!f) throw new Error(`Element ${el.ref} has no screen frame for coordinate fallback.`);
      return { x: f.x + f.width / 2, y: f.y + f.height / 2 };
    }
    throw new Error(`Invalid coordinate or element target: ${JSON.stringify(target)}`);
  }

  async click(target, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const t0 = Date.now();
    const button = opts.button || "left";
    const count = opts.count || 1;
    const modifiers = opts.modifiers || [];
    const preferBackground = resolvePreferBackground(opts, this._runtime._mode);
    const strictBg = resolveStrictBackground(opts, this._runtime._mode);
    const windowId = opts.windowId ?? this._lastWindowId ?? undefined;

    const el = this._resolveTargetElement(target);
    const explicitHid =
      opts.ax === false || opts.foreground === true || opts.background === false || opts.background === "foreground";
    const tryAx =
      Boolean(el) &&
      button === "left" &&
      count === 1 &&
      modifiers.length === 0 &&
      (opts.ax === true || (!explicitHid && (preferBackground || this._runtime._restoreDepth > 0)));
    if (tryAx) {
      const guardForeground = opts.guardForeground ?? (this._runtime._restoreDepth === 0 && strictBg);
      const axRes = await callHelper("ax-action", {
        pid: this.pid,
        path: el.path,
        action: "press",
        guardForeground: Boolean(guardForeground)
      });
      if (axRes.ok) {
        if (axRes.frame) {
          await pulseClick(
            axRes.frame.x + axRes.frame.width / 2,
            axRes.frame.y + axRes.frame.height / 2,
            `Clicking ${this.name}`,
            { pid: this.pid, windowId }
          );
        }
        const method = IS_WINDOWS ? "uia-background" : "ax-background";
        appendHistory({ app: this.name, action: "click", ref: el.ref, method, ms: Date.now() - t0, ok: true });
        return {
          ok: true,
          method,
          ref: el.ref,
          frame: axRes.frame,
          ...(axRes.appSelfActivated ? { appSelfActivated: true, focusRestored: Boolean(axRes.focusRestored) } : {})
        };
      }
      // Fall through to coordinate click (postToPid/PostMessage in strict mode, or HID when foreground is enabled)
    }

    const pt = await this._resolveCoords(target, Boolean(opts.relative));
    const runInput = async () => {
      if (!strictBg && opts.activate !== false) {
        await callHelper("window-op", { pid: this.pid, op: "focus", windowId });
        await this._runtime.sleep(100);
      }
      await pulseClick(pt.x, pt.y, `Clicking ${this.name}`, { pid: this.pid, windowId });
      const inputRes = await callHelper("input", {
        op: "click",
        x: pt.x,
        y: pt.y,
        button,
        count,
        modifiers,
        delivery: strictBg ? "pid" : "hid",
        pid: this.pid,
        windowId,
        guardForeground: this._runtime._restoreDepth === 0
      });
      if (!strictBg && inputRes?.delivery !== "pid") {
        this._runtime._markPhysicalCursorMoved();
      }
      return inputRes;
    };
    const res = strictBg
      ? await runInput()
      : await this._runtime._withForegroundRestore({ ...opts, targetPid: this.pid, targetWindowId: windowId }, runInput);

    const usedPid = strictBg || res?.delivery === "pid";
    const method = IS_WINDOWS
      ? (usedPid ? "postmessage-pid" : "sendinput")
      : (usedPid ? "cgevent-postToPid" : "cgevent");
    appendHistory({ app: this.name, action: "click", x: pt.x, y: pt.y, button, count, method, ms: Date.now() - t0, ok: res.ok });
    if (!res.ok) throw new Error(res.error || "Click failed");
    return { ...res, method };
  }

  async doubleClick(target, opts = {}) {
    return this.click(target, { ...opts, count: 2 });
  }

  async rightClick(target, opts = {}) {
    return this.click(target, { ...opts, button: "right" });
  }

  async move(x, y, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const strictBg = resolveStrictBackground(opts, this._runtime._mode);
    const windowId = opts.windowId ?? this._lastWindowId ?? undefined;
    const pt = await this._resolveCoords({ x, y }, Boolean(opts.relative));
    await glideCursor(pt.x, pt.y, `Moving in ${this.name}`, { pid: this.pid, windowId });
    const runInput = async () => {
      const inputRes = await callHelper("input", {
        op: "move",
        x: pt.x,
        y: pt.y,
        delivery: strictBg ? "pid" : "hid",
        pid: this.pid,
        windowId,
        guardForeground: this._runtime._restoreDepth === 0
      });
      if (!strictBg && inputRes?.delivery !== "pid") {
        this._runtime._markPhysicalCursorMoved();
      }
      return inputRes;
    };
    if (strictBg) return runInput();
    // Preserve intentional pointer position on explicit foreground move unless restoreCursor is requested
    return this._runtime._withForegroundRestore(
      { ...opts, restoreCursor: opts.restoreCursor === true, targetPid: this.pid, targetWindowId: windowId },
      runInput
    );
  }

  async drag(from, to, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const strictBg = resolveStrictBackground(opts, this._runtime._mode);
    const windowId = opts.windowId ?? this._lastWindowId ?? undefined;
    const p1 = await this._resolveCoords(from, Boolean(opts.relative));
    const p2 = await this._resolveCoords(to, Boolean(opts.relative));
    const runInput = async () => {
      if (!strictBg && opts.activate !== false) {
        await callHelper("window-op", { pid: this.pid, op: "focus", windowId });
        await this._runtime.sleep(100);
      }
      await glideCursor(p1.x, p1.y, `Dragging in ${this.name}`, { pid: this.pid, windowId });
      const r = await callHelper("input", {
        op: "drag",
        fromX: p1.x,
        fromY: p1.y,
        toX: p2.x,
        toY: p2.y,
        durationMs: opts.durationMs ?? 260,
        delivery: strictBg ? "pid" : "hid",
        pid: this.pid,
        windowId,
        guardForeground: this._runtime._restoreDepth === 0
      });
      if (!strictBg && r?.delivery !== "pid") {
        this._runtime._markPhysicalCursorMoved();
      }
      await glideCursor(p2.x, p2.y, `Dragging in ${this.name}`, { pid: this.pid, windowId });
      return r;
    };
    const res = strictBg
      ? await runInput()
      : await this._runtime._withForegroundRestore({ ...opts, targetPid: this.pid, targetWindowId: windowId }, runInput);
    appendHistory({ app: this.name, action: "drag", from: p1, to: p2, delivery: res?.delivery || (strictBg ? "pid" : "hid"), ok: res.ok });
    return res;
  }

  async scroll(dx = 0, dy = -120, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const strictBg = resolveStrictBackground(opts, this._runtime._mode);
    const windowId = opts.windowId ?? this._lastWindowId ?? undefined;
    let pt = null;
    if (opts.at) {
      pt = await this._resolveCoords(opts.at, Boolean(opts.relative));
    } else {
      const wins = await this.windows();
      const primary = (windowId && wins.find((w) => w.windowId === windowId)) || wins.find((w) => w.onScreen) || wins[0];
      if (primary?.bounds) {
        pt = { x: primary.bounds.x + primary.bounds.width / 2, y: primary.bounds.y + primary.bounds.height / 2 };
      }
    }
    const runInput = async () => {
      if (!strictBg && opts.activate !== false) {
        await callHelper("window-op", { pid: this.pid, op: "focus", windowId });
        await this._runtime.sleep(80);
      }
      if (pt) await glideCursor(pt.x, pt.y, `Scrolling ${this.name}`, { pid: this.pid, windowId });
      const inputRes = await callHelper("input", {
        op: "scroll",
        dx: Math.round(dx),
        dy: Math.round(dy),
        x: pt?.x,
        y: pt?.y,
        unit: opts.unit || "pixel",
        delivery: strictBg ? "pid" : "hid",
        pid: this.pid,
        windowId,
        guardForeground: this._runtime._restoreDepth === 0
      });
      if (!strictBg && inputRes?.delivery !== "pid") {
        this._runtime._markPhysicalCursorMoved();
      }
      return inputRes;
    };
    const res = strictBg
      ? await runInput()
      : await this._runtime._withForegroundRestore({ ...opts, targetPid: this.pid, targetWindowId: windowId }, runInput);
    appendHistory({ app: this.name, action: "scroll", dx, dy, delivery: res?.delivery || (strictBg ? "pid" : "hid"), ok: res.ok });
    return res;
  }

  async type(text, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const t0 = Date.now();
    const str = String(text ?? "");
    const preferBackground = resolvePreferBackground(opts, this._runtime._mode);
    const strictBg = resolveStrictBackground(opts, this._runtime._mode);
    const windowId = opts.windowId ?? this._lastWindowId ?? undefined;

    let refEl = null;
    let targetPoint = null;
    if (opts.ref) {
      refEl = this._resolveTargetElement(opts.ref);
      const explicitKeyInput =
        opts.ax === false || opts.foreground === true || opts.background === false || opts.background === "foreground";
      const tryAxSetValue =
        opts.ax === true || (!explicitKeyInput && (preferBackground || this._runtime._restoreDepth > 0));
      if (refEl && tryAxSetValue && !opts.submit && !opts.paste) {
        const guardForeground = opts.guardForeground ?? (this._runtime._restoreDepth === 0 && strictBg);
        const axRes = await callHelper("ax-action", {
          pid: this.pid,
          path: refEl.path,
          action: "setValue",
          value: str,
          guardForeground: Boolean(guardForeground)
        });
        if (axRes.ok) {
          const method = IS_WINDOWS ? "uia-background" : "ax-background";
          appendHistory({ app: this.name, action: "type", ref: refEl.ref, length: str.length, method, ms: Date.now() - t0, ok: true });
          return {
            ok: true,
            method,
            ref: refEl.ref,
            length: str.length,
            ...(axRes.appSelfActivated ? { appSelfActivated: true, focusRestored: Boolean(axRes.focusRestored) } : {})
          };
        }
      }
      if (refEl?.center) {
        targetPoint = refEl.center;
      }
    }

    const delivery = strictBg ? "pid" : "hid";
    const targetPayload = {
      delivery,
      pid: this.pid,
      windowId,
      ...(targetPoint ? { x: targetPoint.x, y: targetPoint.y } : {})
    };

    const runInput = async () => {
      if (refEl) {
        if (strictBg) {
          await callHelper("ax-action", { pid: this.pid, path: refEl.path, action: "focus", preserveForeground: true });
          await this._runtime.sleep(60);
        } else {
          // Fallback: focus element via foreground click (outer restore handles focus & cursor once)
          await this.click(refEl, {
            foreground: true,
            ax: false,
            activate: opts.activate,
            windowId,
            restoreFocus: false,
            restoreCursor: false
          });
          await this._runtime.sleep(80);
        }
      } else if (!strictBg && opts.activate !== false) {
        await callHelper("window-op", { pid: this.pid, op: "focus", windowId });
        await this._runtime.sleep(80);
      }

      if (opts.clear) {
        await callHelper("input", { op: "key", key: "a", modifiers: [PRIMARY_MODIFIER], ...targetPayload });
        await this._runtime.sleep(30);
        await callHelper("input", { op: "key", key: "backspace", ...targetPayload });
        await this._runtime.sleep(30);
      }

      if (opts.paste) {
        return withClipboardLock(async () => {
          const prevClip = await this._runtime.clipboard.read();
          try {
            await this._runtime.clipboard.write(str);
            await this._runtime.sleep(35);
            const pasteRes = await callHelper("input", { op: "key", key: "v", modifiers: [PRIMARY_MODIFIER], ...targetPayload });
            await this._runtime.sleep(75);
            if (opts.submit) {
              await callHelper("input", { op: "key", key: "enter", ...targetPayload });
            }
            const usedPid = strictBg || pasteRes?.delivery === "pid";
            const method = usedPid ? (IS_WINDOWS ? "paste-pid" : "paste-postToPid") : "paste";
            appendHistory({ app: this.name, action: "type", length: str.length, submit: Boolean(opts.submit), method, ms: Date.now() - t0, ok: pasteRes.ok });
            if (!pasteRes.ok) throw new Error(pasteRes.error || "Paste failed");
            return { ...pasteRes, method, length: str.length };
          } finally {
            await this._runtime.clipboard.write(prevClip).catch(() => {});
          }
        });
      }

      const res = await callHelper("input", { op: "type", text: str, delayMs: opts.delayMs ?? 8, ...targetPayload });
      if (opts.submit) {
        await this._runtime.sleep(40);
        await callHelper("input", { op: "key", key: "enter", ...targetPayload });
      }
      const usedPid = strictBg || res?.delivery === "pid";
      const method = IS_WINDOWS
        ? (usedPid ? "postmessage-pid" : "sendinput")
        : (usedPid ? "cgevent-postToPid" : "cgevent");
      appendHistory({ app: this.name, action: "type", length: str.length, submit: Boolean(opts.submit), method, ms: Date.now() - t0, ok: res.ok });
      if (!res.ok) throw new Error(res.error || "Type failed");
      return { ...res, method };
    };

    return strictBg
      ? runInput()
      : this._runtime._withForegroundRestore({ ...opts, targetPid: this.pid, targetWindowId: windowId }, runInput);
  }

  async paste(text, opts = {}) {
    return this.type(text, { ...opts, paste: true });
  }

  async press(key, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const strictBg = resolveStrictBackground(opts, this._runtime._mode);
    const windowId = opts.windowId ?? this._lastWindowId ?? undefined;
    const runInput = async () => {
      if (!strictBg && opts.activate !== false) {
        await callHelper("window-op", { pid: this.pid, op: "focus", windowId });
        await this._runtime.sleep(60);
      }
      return callHelper("input", {
        op: "key",
        key,
        modifiers: opts.modifiers || [],
        repeat: opts.repeat || 1,
        delivery: strictBg ? "pid" : "hid",
        pid: this.pid,
        windowId
      });
    };
    const res = strictBg
      ? await runInput()
      : await this._runtime._withForegroundRestore({ ...opts, targetPid: this.pid, targetWindowId: windowId }, runInput);
    appendHistory({ app: this.name, action: "press", key, modifiers: opts.modifiers || [], delivery: res?.delivery || (strictBg ? "pid" : "hid"), ok: res.ok });
    if (!res.ok) throw new Error(res.error || "Key press failed");
    return res;
  }

  async hotkey(combo, opts = {}) {
    const { key, modifiers } = parseHotkeyString(combo);
    return this.press(key, { ...opts, modifiers });
  }

  async menu(pathOrOpts, winOpts = null) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const extra = winOpts && typeof winOpts === "object" ? winOpts : {};
    const payload = Array.isArray(pathOrOpts)
      ? { pid: this.pid, path: pathOrOpts, ...extra }
      : { pid: this.pid, ...(pathOrOpts || { list: true }), ...extra };
    payload.guardForeground = Boolean(payload.guardForeground ?? (this._runtime._restoreDepth === 0));
    const hasWinSelector =
      payload.windowTitle !== undefined || payload.windowIndex !== undefined || payload.windowId !== undefined;
    if (!payload.list && hasWinSelector) {
      await this.selectWindow({
        ...(payload.windowTitle !== undefined ? { windowTitle: payload.windowTitle } : {}),
        ...(payload.windowIndex !== undefined ? { windowIndex: payload.windowIndex } : {}),
        ...(payload.windowId !== undefined ? { windowId: payload.windowId } : {}),
        guardForeground: payload.guardForeground
      });
    }
    const res = await callHelper("menu", payload);
    appendHistory({
      app: this.name,
      action: "menu",
      path: payload.path || "list",
      ...(payload.windowTitle ? { windowTitle: payload.windowTitle } : {}),
      ok: res.ok
    });
    if (!res.ok) throw new Error(res.error || "Menu action failed");
    return res;
  }

  async selectWindow(winOpts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const res = await callHelper("window-op", {
      ...winOpts,
      pid: this.pid,
      op: "select",
      guardForeground: Boolean(winOpts.guardForeground ?? (this._runtime._restoreDepth === 0))
    });
    if (res?.windowId) {
      this._lastWindowId = res.windowId;
    } else if (winOpts.windowId) {
      this._lastWindowId = winOpts.windowId;
    }
    appendHistory({
      app: this.name,
      action: "selectWindow",
      ...(winOpts.windowTitle || res?.title ? { windowTitle: winOpts.windowTitle || res?.title } : {}),
      ...(res?.windowId ? { windowId: res.windowId } : {}),
      ok: res.ok
    });
    if (!res.ok) throw new Error(res.error || "selectWindow failed");
    return res;
  }

  async focus(winOpts = {}) {
    this._assertAllowed();
    this._runtime._assertForegroundAllowed(`app.focus() on ${this.name}`);
    return callHelper("window-op", { pid: this.pid, op: "focus", ...winOpts });
  }

  async moveWindow(x, y, winOpts = {}) {
    this._assertAllowed();
    return callHelper("window-op", { pid: this.pid, op: "move", x, y, ...winOpts });
  }

  async resizeWindow(width, height, winOpts = {}) {
    this._assertAllowed();
    return callHelper("window-op", { pid: this.pid, op: "resize", width, height, ...winOpts });
  }

  async minimizeWindow(winOpts = {}) {
    this._assertAllowed();
    return callHelper("window-op", { pid: this.pid, op: "minimize", ...winOpts });
  }

  async closeWindow(winOpts = {}) {
    this._assertAllowed();
    return callHelper("window-op", { pid: this.pid, op: "close", ...winOpts });
  }

  async fullscreenWindow(value, winOpts = {}) {
    this._assertAllowed();
    return callHelper("window-op", { pid: this.pid, op: "fullscreen", value, ...winOpts });
  }

  async screenshot(opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    ensureStateDir();
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    pruneOldScreenshots(50);

    const format = String(opts.format || "png").trim().toLowerCase();
    const isJpeg = format === "jpeg" || format === "jpg";
    const ext = isJpeg ? "jpg" : "png";
    const outPath = opts.savePath || path.join(SCREENSHOTS_DIR, `app-${this.pid}-${uniqueShotId()}.${ext}`);
    let annotations = [];
    if (opts.annotate) {
      const mode = opts.annotate === "all" ? "all" : "actionable";
      if (!this.elements.length) {
        await this.snapshot({ interactiveOnly: true });
      }
      const wins = await this.windows();
      const targetWin = opts.windowId
        ? wins.find((w) => w.windowId === opts.windowId)
        : wins.find((w) => w.onScreen) || wins[0];
      annotations = selectAnnotations(this.elements, mode, targetWin?.bounds || null);
    }

    const res = await callHelper("screenshot", {
      mode: "window",
      pid: this.pid,
      windowId: opts.windowId,
      crop: opts.crop,
      maxDimension: opts.maxDimension ?? 1600,
      format: isJpeg ? "jpeg" : "png",
      quality: opts.quality ?? 0.75,
      showCursor: opts.showCursor ?? false,
      outputPath: outPath,
      includeBase64: true,
      annotations
    });
    if (!res.ok) throw new Error(res.error || "Screenshot failed");

    const mimeType = res.mimeType || (isJpeg ? "image/jpeg" : "image/png");
    const emit = opts.emit !== false;
    if (emit) {
      await this._runtime._emitImageInternal({ base64: res.base64, mimeType });
    }
    appendHistory({ app: this.name, action: "screenshot", windowId: res.windowId, annotate: Boolean(opts.annotate), format: isJpeg ? "jpeg" : "png", ok: true });
    return {
      ok: true,
      windowId: res.windowId,
      windowTitle: res.windowTitle,
      imageWidth: res.imageWidth,
      imageHeight: res.imageHeight,
      mimeType,
      logicalBounds: res.logicalBounds,
      outputPath: outPath,
      emitted: emit,
      annotatedCount: annotations.length
    };
  }

  async locateVisual(queryOrMap, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    const t0 = Date.now();
    const windowId = opts.windowId ?? this._lastWindowId;
    const maxDimension = Math.min(1560, Math.max(320, Number(opts.maxDimension) || 1500));
    const shot = await callHelper("screenshot", {
      mode: "window",
      pid: this.pid,
      windowId,
      crop: opts.crop,
      maxDimension,
      format: "jpeg",
      quality: opts.quality ?? 0.8,
      showCursor: false,
      includeBase64: true
    });
    if (!shot.ok || !shot.base64) {
      throw new Error(shot.error || "Screenshot capture failed before locateVisual.");
    }
    this._runtime._checkCancel();
    const imageBuffer = Buffer.from(shot.base64, "base64");
    let res;
    try {
      res = await locateVisualElements({
        imageBuffer,
        mimeType: shot.mimeType || "image/jpeg",
        logicalBounds: shot.logicalBounds,
        appName: this.name,
        queries: queryOrMap,
        minConfidence: opts.minConfidence,
        model: opts.model,
        timeoutMs: opts.timeoutMs
      });
    } finally {
      this._runtime._checkCancel();
    }
    const totalMs = Date.now() - t0;
    appendHistory({
      app: this.name,
      action: "locateVisual",
      windowId: shot.windowId,
      ms: totalMs,
      ok: true,
      ...(typeof res.matched === "boolean" ? { matched: res.matched, confidence: res.confidence } : {})
    });
    return {
      ...res,
      windowId: shot.windowId,
      totalMs
    };
  }

  async clickVisual(query, opts = {}) {
    this._assertAllowed();
    this._runtime._checkCancel();
    if (typeof query !== "string" || !query.trim()) {
      throw new Error("app.clickVisual(query, opts) requires a non-empty string description.");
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
        hint: "Confidence below threshold; inspect via app.screenshot() instead of blind clicking."
      };
    }
    const clickOpts = {
      ...opts,
      windowId: opts.windowId ?? loc.windowId,
      relative: false
    };
    const clickResult = await this.click({ x: loc.center.x, y: loc.center.y }, clickOpts);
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
    this._assertAllowed();
    this._runtime._checkCancel();
    const timeoutMs = Math.max(1000, Number(opts.timeoutMs) || 15000);
    const intervalMs = Math.max(200, Number(opts.intervalMs) || 800);
    const deadline = Date.now() + timeoutMs;
    const t0 = Date.now();
    let attempts = 0;
    let last = null;
    let lastError = null;

    while (true) {
      this._runtime._checkCancel();
      attempts += 1;
      last = null;
      const shot = await callHelper("screenshot", {
        mode: "window",
        pid: this.pid,
        windowId: opts.windowId ?? this._lastWindowId,
        crop: opts.crop,
        maxDimension: Math.min(1560, Math.max(320, Number(opts.maxDimension) || 1200)),
        format: "jpeg",
        quality: opts.quality ?? 0.75,
        showCursor: false,
        includeBase64: true
      });
      if (!shot.ok || !shot.base64) {
        throw new Error(shot.error || "Screenshot capture failed during waitForVisual.");
      }
      this._runtime._checkCancel();
      const remainingMs = Math.max(2000, deadline - Date.now());
      try {
        last = await checkVisualCondition({
          imageBuffer: Buffer.from(shot.base64, "base64"),
          mimeType: shot.mimeType || "image/jpeg",
          appName: this.name,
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
        appendHistory({ app: this.name, action: "waitForVisual", attempts, ms: Date.now() - t0, ok: true });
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
        appendHistory({ app: this.name, action: "waitForVisual", attempts, ms: Date.now() - t0, ok: false, timedOut: true });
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

  async ocr(opts = {}) {
    this._assertAllowed();
    const t0 = Date.now();
    const level = opts.fast ? "fast" : String(opts.level || "accurate").toLowerCase();
    const ocrTimeoutMs = Math.max(5000, Number(opts.timeoutMs) || 45000);
    const shot = await this.screenshot({
      windowId: opts.windowId,
      crop: opts.crop,
      maxDimension: opts.maxDimension ?? 1800,
      annotate: false,
      emit: opts.emit ?? false
    });
    const ocrPayload = {
      imagePath: shot.outputPath,
      logicalBounds: shot.logicalBounds,
      languages: opts.languages || ["ko-KR", "en-US"],
      level,
      fast: level === "fast"
    };
    if (typeof opts.languageCorrection === "boolean") {
      ocrPayload.languageCorrection = opts.languageCorrection;
    }
    const ocrRes = await callHelper("ocr", ocrPayload, ocrTimeoutMs);
    if (!ocrRes.ok) throw new Error(ocrRes.error || "OCR failed");
    appendHistory({ app: this.name, action: "ocr", level: ocrRes.level || level, count: ocrRes.count, ms: Date.now() - t0, ok: true });
    return {
      ok: true,
      windowTitle: shot.windowTitle,
      level: ocrRes.level || level,
      languageCorrection: ocrRes.languageCorrection,
      count: ocrRes.count,
      lines: ocrRes.lines
    };
  }

  async waitFor(query, opts = {}) {
    const timeoutMs = opts.timeoutMs ?? 10000;
    const intervalMs = opts.intervalMs ?? 400;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      this._runtime._checkCancel();
      await this.snapshot({
        maxDepth: opts.maxDepth ?? 12,
        maxElements: opts.maxElements ?? 450,
        interactiveOnly: opts.interactiveOnly ?? false
      });
      const hit = this.find(query);
      if (hit) return hit;
      await this._runtime.sleep(intervalMs);
    }
    throw new Error(`waitFor timed out after ${timeoutMs}ms in ${this.name} for query: ${JSON.stringify(query)}`);
  }
}

export class CuaRuntime {
  constructor(outputSink) {
    this._sink = outputSink;
    this._docsShown = { state: false, app: false, browser: false, extInstallHint: false };
    this._appsByPid = new Map();
    this._mode = defaultRuntimeMode();
    this._restoreDepth = 0;
    this._didMovePhysicalCursor = false;
    this.clipboard = {
      read: async () => {
        const res = await callHelper("clipboard", { op: "read" });
        return res.text ?? "";
      },
      write: async (text) => {
        const res = await callHelper("clipboard", { op: "write", text: String(text ?? "") });
        return res;
      }
    };
    this.permissions = {
      list: () => loadPermissionsFile(),
      allow: (appNameOrBundle) => {
        const p = loadPermissionsFile();
        const key = String(appNameOrBundle).trim();
        p.deniedApps = (p.deniedApps || []).filter((x) => x.toLowerCase() !== key.toLowerCase());
        if (!p.allowedApps.some((x) => x.toLowerCase() === key.toLowerCase())) {
          p.allowedApps.push(key);
        }
        savePermissionsFile(p);
        return p;
      },
      deny: (appNameOrBundle) => {
        const p = loadPermissionsFile();
        const key = String(appNameOrBundle).trim();
        p.allowedApps = (p.allowedApps || []).filter((x) => x.toLowerCase() !== key.toLowerCase());
        if (!p.deniedApps.some((x) => x.toLowerCase() === key.toLowerCase())) {
          p.deniedApps.push(key);
        }
        savePermissionsFile(p);
        return p;
      },
      reset: () => {
        const p = { mode: "allowlist-except-denied", deniedApps: DEFAULT_DENIED_APPS, allowedApps: [] };
        savePermissionsFile(p);
        return p;
      }
    };
  }

  getMode() {
    return { ...this._mode };
  }

  setMode(patch = {}) {
    if (patch && typeof patch === "object") {
      if (patch.allowForeground !== undefined) {
        const wantAllow = Boolean(patch.allowForeground);
        const envRaw = process.env.CUA_REPL_ALLOW_FOREGROUND ?? process.env.AGY_CUA_ALLOW_FOREGROUND;
        const envLockedOff = envRaw !== undefined && !parseBoolEnv(envRaw, true);
        if (wantAllow && envLockedOff) {
          const err = new Error(
            "ERR_FOREGROUND_LOCKED: Cannot enable allowForeground via setMode() while CUA_REPL_ALLOW_FOREGROUND=0 / AGY_CUA_ALLOW_FOREGROUND=0 is set in plugin environment config."
          );
          err.code = "ERR_FOREGROUND_LOCKED";
          throw err;
        }
        this._mode.allowForeground = wantAllow;
      }
      if (patch.background !== undefined) {
        const nextBg = normalizeBackgroundMode(patch.background, this._mode.background);
        if (nextBg !== "strict" && !this._mode.allowForeground) {
          this._assertForegroundAllowed(`setMode({ background: "${nextBg}" })`);
        }
        this._mode.background = nextBg;
      }
      if (patch.restoreFocus !== undefined) {
        this._mode.restoreFocus = Boolean(patch.restoreFocus);
      }
      if (patch.restoreCursor !== undefined) {
        this._mode.restoreCursor = Boolean(patch.restoreCursor);
      }
    }
    return this.getMode();
  }

  _assertForegroundAllowed(actionName = "foreground input") {
    if (!this._mode.allowForeground) {
      const err = new Error(
        `ERR_FOREGROUND_BLOCKED: '${actionName}' is blocked because allowForeground=false (zero-interruption mode). ` +
          `Use cua.getTab() CDP (tab.click/tab.type/tab.eval/tab.screenshot) for browsers, direct AX/UIA ref actions or strict background PID input for native apps, ` +
          `call cua.requestTakeover(reason) to ask the user, or call cua.setMode({ allowForeground: true }) only with explicit user approval.`
      );
      err.code = "ERR_FOREGROUND_BLOCKED";
      throw err;
    }
  }

  resetBrowserCdp() {
    resetBrowserCdpCooldown();
    return { ok: true, activePorts: getActivePortStatus() };
  }

  getExtensionStatus() {
    return getExtensionBridgeStatus();
  }

  getJevStatus() {
    return getJevStatus();
  }

  getSettingsUrl() {
    return getSettingsPageUrl();
  }

  async openSettings(opts = {}) {
    this._checkCancel();
    const s = getSettingsPageUrl();
    if (!s.ok || !s.url) {
      return s;
    }
    const activate = opts.activate !== false;
    if (activate) {
      this._assertForegroundAllowed("cua.openSettings()");
    }
    const runningApps = Array.isArray(opts.runningApps)
      ? opts.runningApps
      : await this._listAppsRaw().catch(() => []);
    const res = await openExtensionStoreInExternalBrowser({
      browser: opts.browser,
      activate,
      url: s.url,
      runningApps,
      dryRun: Boolean(opts.dryRun)
    });
    appendHistory({
      action: "openSettings",
      browser: res.browser,
      activate,
      ok: Boolean(res.ok)
    });
    return { ...res, url: s.url, expiresInSeconds: s.expiresInSeconds, configFile: s.configFile };
  }

  registerExtensionId(extensionId) {
    return registerExtensionId(extensionId);
  }

  async detachBrowserTabs() {
    return detachAllExtensionTabs();
  }

  async openExtensionStore(opts = {}) {
    this._checkCancel();
    const activate = opts.activate !== false;
    if (activate) {
      this._assertForegroundAllowed("cua.openExtensionStore()");
    }
    const runningApps = Array.isArray(opts.runningApps)
      ? opts.runningApps
      : await this._listAppsRaw().catch(() => []);
    const res = await openExtensionStoreInExternalBrowser({
      browser: opts.browser,
      activate,
      url: opts.url,
      runningApps,
      dryRun: Boolean(opts.dryRun)
    });
    appendHistory({
      action: "openExtensionStore",
      browser: res.browser,
      activate,
      ...(res.dryRun ? { dryRun: true } : {}),
      ok: Boolean(res.ok)
    });
    return { ...res, officialExtensionId: OFFICIAL_EXTENSION_ID };
  }

  _maybeBuildExtensionInstallHint(browserName, backend) {
    if (browserName === "safari" || backend === "extension" || this._docsShown.extInstallHint) {
      return null;
    }
    const extStatus = getExtensionBridgeStatus();
    if (!extStatus.enabled || extStatus.connectedBrowsers.length > 0) {
      return null;
    }
    this._docsShown.extInstallHint = true;
    return [
      "",
      `Tip (shown once): Computer Use REPL Bridge extension is not connected (using fallback '${backend}').`,
      `Offer once to install it in the user's EXTERNAL desktop Chromium browser (clicking links in chat may open an embedded webview where extensions cannot install; never open the store URL in the built-in browser subagent):`,
      `- Offer to open it directly in Chrome/Edge/Brave via: await cua.openExtensionStore() (call only after the user agrees).`,
      `- Also provide this plain URL in a copyable code block: ${EXTENSION_STORE_URL}`,
      `- After install, it auto-pairs with zero token copy-paste. If the user declines, continue with the current fallback.`
    ].join("\n");
  }

  _markPhysicalCursorMoved() {
    if (this._restoreDepth > 0) {
      this._didMovePhysicalCursor = true;
    }
  }

  async _withForegroundRestore(opts = {}, fn) {
    this._assertForegroundAllowed(opts.actionName || "foreground input");
    if (this._restoreDepth > 0 || opts.keepFocus === true) {
      return fn();
    }
    const wantFocus = opts.restoreFocus ?? this._mode.restoreFocus;
    const explicitRestoreCursor = opts.restoreCursor === true;
    const wantCursor = opts.restoreCursor ?? this._mode.restoreCursor;
    if (!wantFocus && !wantCursor) {
      return fn();
    }
    let ctx = null;
    try {
      ctx = await callHelper("window-op", { op: "captureContext" }, 3000);
    } catch {}

    this._restoreDepth += 1;
    this._didMovePhysicalCursor = false;
    try {
      return await fn();
    } finally {
      this._restoreDepth -= 1;
      const cursorMoved = this._didMovePhysicalCursor;
      this._didMovePhysicalCursor = false;
      if (ctx?.ok) {
        const sameTargetPid = opts.targetPid && ctx.frontmostPid && Number(ctx.frontmostPid) === Number(opts.targetPid);
        const sameTargetWin =
          opts.targetWindowId && ctx.frontmostHwnd && Number(ctx.frontmostHwnd) === Number(opts.targetWindowId);
        const shouldRestoreFocus = Boolean(
          wantFocus &&
            (ctx.frontmostHwnd || ctx.frontmostPid) &&
            !(sameTargetPid && (!opts.targetWindowId || !ctx.frontmostHwnd || sameTargetWin))
        );
        const shouldRestoreCursor = Boolean(
          wantCursor &&
            (explicitRestoreCursor || cursorMoved) &&
            ctx.mouse &&
            typeof ctx.mouse.x === "number" &&
            typeof ctx.mouse.y === "number"
        );
        if (shouldRestoreFocus || shouldRestoreCursor) {
          await new Promise((r) => setTimeout(r, 35));
          try {
            await callHelper(
              "window-op",
              {
                op: "restoreContext",
                restoreFocus: shouldRestoreFocus,
                restoreCursor: shouldRestoreCursor,
                pid: ctx.frontmostPid || 0,
                hwnd: ctx.frontmostHwnd || 0,
                x: ctx.mouse?.x,
                y: ctx.mouse?.y
              },
              3000,
              { ignoreCancel: true }
            );
          } catch {}
        }
      }
    }
  }

  async withForeground(fn, opts = {}) {
    if (typeof fn !== "function") throw new Error("withForeground(fn, opts) requires a callback function.");
    this._assertForegroundAllowed("cua.withForeground()");
    const prevBg = this._mode.background;
    const t0 = Date.now();
    this._mode.background = opts.background ? normalizeBackgroundMode(opts.background, "foreground") : "foreground";
    try {
      return await this._withForegroundRestore(opts, fn);
    } finally {
      this._mode.background = prevBg;
      const ms = Date.now() - t0;
      if (ms > 6000) {
        appendHistory({ action: "withForeground", ms, longHold: true, ok: true });
      }
    }
  }

  _checkCancel() {
    assertNotCanceled();
  }

  _writeInternal(text) {
    this._sink.write(text);
  }

  async _emitImageInternal(img) {
    await this._sink.emitImage(img);
  }

  async _listAppsRaw() {
    const st = await callHelper("state", { includeAccessory: true });
    return st.ok ? (st.apps || []) : [];
  }

  _assertAppAllowed(name = "", bundleId = "") {
    const perms = loadPermissionsFile();
    const denied = (perms.deniedApps || []).map((s) => s.toLowerCase());
    const n = String(name).toLowerCase();
    const b = String(bundleId).toLowerCase();
    if (denied.some((d) => (n && n === d) || (b && b === d))) {
      throw new Error(
        `PERMISSION_DENIED: App '${name}' (${bundleId}) is blocked by permissions.json in the plugin data directory. Ask the user for confirmation or call cua.permissions.allow("${name}") only with explicit user approval.`
      );
    }
  }

  async checkPermissions({ prompt = false } = {}) {
    return callHelper("permissions", { prompt });
  }

  async getState(opts = {}) {
    this._checkCancel();
    const st = await callHelper("state", { includeAccessory: Boolean(opts.includeAccessory) });
    if (!st.ok) throw new Error(st.error || "Failed to read OS state");

    let browserTabs = [];
    if (opts.includeBrowsers !== false) {
      browserTabs = await listAllBrowserTabs({ apps: st.apps || [] });
    }

    const lines = [];
    if (!this._docsShown.state && !opts.quiet) {
      this._docsShown.state = true;
      lines.push(DOC_STATE, "", "---");
    }

    lines.push(
      `Permissions: accessibility=${st.accessibilityTrusted}, screenRecording=${st.screenRecordingGranted}`,
      `Frontmost: ${st.frontmostApp} (pid=${st.frontmostPid}) | Mouse: (${st.mouse.x}, ${st.mouse.y})`,
      `Displays: ${(st.displays || []).map((d) => `[${d.index}] ${d.bounds.width}x${d.bounds.height}@${d.scale}x`).join(", ")}`,
      "",
      `Running Apps (${(st.apps || []).length}):`
    );

    for (const a of st.apps || []) {
      const winDesc = (a.windows || [])
        .slice(0, 3)
        .map((w) => `"${w.title || "(untitled)"}"#${w.windowId}`)
        .join(", ");
      lines.push(`- ${a.name} (pid=${a.pid}, bundle=${a.bundleId || "n/a"}${a.active ? ", ACTIVE" : ""})${winDesc ? ` :: ${winDesc}` : ""}`);
    }

    const activePorts = getActivePortStatus();
    const extStatus = getExtensionBridgeStatus();
    if (browserTabs.length > 0) {
      lines.push("", `Browser Tabs (${browserTabs.length}):`);
      for (const t of browserTabs.slice(0, 30)) {
        const grp = t.groupId >= 0 ? ` [grp=${t.groupId}]` : "";
        const shortUrl = t.url && t.url.length > 140 ? t.url.slice(0, 140) + "…" : (t.url || "");
        lines.push(`- [${t.browser}/${t.backend}] id=${t.id}${grp} "${t.title}" (${shortUrl})`);
      }
    }
    if (extStatus.connectedBrowsers.length > 0) {
      lines.push(
        "",
        `Extension Bridge: connected on 127.0.0.1:${extStatus.port} (${extStatus.connectedBrowsers.map((b) => b.browser).join(", ")}) — zero-prompt, tab-grouped background control active.`
      );
    } else if (extStatus.enabled && extStatus.listening) {
      lines.push(
        "",
        `Extension Bridge: listening on 127.0.0.1:${extStatus.port} (no browser extension connected yet). For zero-prompt auto-paired Chromium control, suggest installing Computer Use REPL Bridge in an external Chromium browser — offer await cua.openExtensionStore() after user confirmation or show ${EXTENSION_STORE_URL} in a plain copyable code block (token file: ${extStatus.tokenFile}).`
      );
    }
    const pendingPorts = activePorts.filter(
      (p) => !p.connected && !extStatus.connectedBrowsers.some((b) => b.browser === p.browser)
    );
    if (pendingPorts.length > 0) {
      lines.push(
        "",
        `Zero-Focus Browser CDP Ready (DevToolsActivePort): ${pendingPorts.map((p) => `${p.browser}:${p.port}`).join(", ")} — call cua.getTab(...) or cua.createBrowserTab(...) to attach persistent CDP (user approves Chrome's one-time prompt if shown).`
      );
    }
    const jevStatus = getJevStatus();
    if (jevStatus.configured) {
      lines.push(
        "",
        `Visual Grounding (Jev · Optional): enabled (model=${jevStatus.model}, source=${jevStatus.source}, minConfidence=${jevStatus.minConfidence}) — use app.locateVisual / app.clickVisual / app.waitForVisual for fast non-AX UI targeting.`
      );
    }
    lines.push("", `Mode: ${JSON.stringify(this._mode)}`);

    if (!opts.quiet) this._writeInternal(lines.join("\n"));

    return {
      ...st,
      mode: this.getMode(),
      extensionBridge: extStatus,
      jev: jevStatus,
      activePorts,
      browserTabs
    };
  }

  async getApp(target, opts = {}) {
    this._checkCancel();
    const st = await callHelper("state", { includeAccessory: true });
    if (!st.ok) throw new Error(st.error || "Failed to query running apps");

    let found = null;
    const apps = st.apps || [];

    if (typeof target === "number") {
      found = apps.find((a) => a.pid === target);
    } else if (typeof target === "string") {
      const needle = target.trim().toLowerCase();
      const needleBase = needle.replace(/\.exe$/i, "");
      found =
        apps.find((a) => a.name.toLowerCase() === needle || a.name.toLowerCase() === needleBase) ||
        apps.find((a) => (a.bundleId || "").toLowerCase() === needle || (a.bundleId || "").toLowerCase() === `${needleBase}.exe`) ||
        apps.find((a) => (a.path || "").toLowerCase() === needle) ||
        apps.find((a) => a.name.toLowerCase().includes(needleBase)) ||
        apps.find((a) => (a.bundleId || "").toLowerCase().includes(needleBase)) ||
        apps.find((a) => (a.windows || []).some((w) => (w.title || "").toLowerCase().includes(needle)));
    }

    if (!found && opts.launch !== false && typeof target === "string") {
      if (opts.activate === true) this._assertForegroundAllowed(`getApp("${target}", { activate: true })`);
      const guardForeground = Boolean(opts.guardForeground ?? (!opts.activate && this._restoreDepth === 0));
      const launched = await callHelper("app-op", {
        op: "launch",
        target,
        activate: Boolean(opts.activate),
        guardForeground
      });
      if (!launched.ok) {
        throw new Error(`App '${target}' is not running and could not be launched: ${launched.error}`);
      }
      await this.sleep(600);
      found = {
        pid: launched.pid,
        name: launched.name,
        bundleId: launched.bundleId,
        path: launched.path
      };
    }

    if (!found) {
      throw new Error(`App not found: ${target}`);
    }

    this._assertAppAllowed(found.name, found.bundleId);

    let handle = this._appsByPid.get(found.pid);
    if (!handle) {
      handle = new AppHandle(found, this);
      this._appsByPid.set(found.pid, handle);
    }

    const outBlocks = [];
    if (!this._docsShown.app && !opts.quiet) {
      this._docsShown.app = true;
      outBlocks.push(DOC_APP, "", "---");
    }

    if (opts.snapshot !== false && st.accessibilityTrusted) {
      try {
        const snap = await handle.snapshot({ maxSummaryLines: 50 });
        if (!opts.quiet) outBlocks.push(snap.summary);
      } catch (err) {
        if (!opts.quiet) outBlocks.push(`Attached to ${handle.name} (pid=${handle.pid}), initial snapshot warning: ${err.message}`);
      }
    } else if (!opts.quiet) {
      outBlocks.push(`Attached to ${handle.name} (pid=${handle.pid}, bundle=${handle.bundleId}). Accessibility trusted=${st.accessibilityTrusted}.`);
    }

    if (outBlocks.length && !opts.quiet) {
      this._writeInternal(outBlocks.join("\n"));
    }

    return handle;
  }

  async launchApp(target, opts = {}) {
    this._checkCancel();
    if (opts.activate === true) this._assertForegroundAllowed(`launchApp("${target}", { activate: true })`);
    const guardForeground = Boolean(opts.guardForeground ?? (!opts.activate && this._restoreDepth === 0));
    const res = await callHelper("app-op", {
      op: "launch",
      target,
      activate: Boolean(opts.activate),
      guardForeground
    });
    if (!res.ok) throw new Error(res.error || `Failed to launch ${target}`);
    appendHistory({ app: res.name, action: "launch", ok: true });
    return res;
  }

  async quitApp(target) {
    this._checkCancel();
    const app = target instanceof AppHandle ? target : await this.getApp(target, { launch: false, snapshot: false, quiet: true });
    const res = await callHelper("app-op", { op: "quit", pid: app.pid });
    appendHistory({ app: app.name, action: "quit", ok: res.ok });
    return res;
  }

  async open(target, opts = {}) {
    this._checkCancel();
    if (opts.activate === true) this._assertForegroundAllowed(`open("${target}", { activate: true })`);
    const guardForeground = Boolean(opts.guardForeground ?? (!opts.activate && this._restoreDepth === 0));
    const res = await callHelper("app-op", {
      op: "open",
      target: String(target),
      activate: Boolean(opts.activate),
      guardForeground
    });
    appendHistory({ action: "open", target: String(target), activate: Boolean(opts.activate), ok: res.ok });
    return res;
  }

  async screenshot(opts = {}) {
    this._checkCancel();
    ensureStateDir();
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    pruneOldScreenshots(50);

    const format = String(opts.format || "png").trim().toLowerCase();
    const isJpeg = format === "jpeg" || format === "jpg";
    const ext = isJpeg ? "jpg" : "png";
    const outPath = opts.savePath || path.join(SCREENSHOTS_DIR, `display-${uniqueShotId()}.${ext}`);
    const res = await callHelper("screenshot", {
      mode: "display",
      displayIndex: opts.displayIndex ?? 0,
      crop: opts.crop,
      maxDimension: opts.maxDimension ?? 1600,
      format: isJpeg ? "jpeg" : "png",
      quality: opts.quality ?? 0.75,
      showCursor: opts.showCursor ?? false,
      outputPath: outPath,
      includeBase64: true
    });
    if (!res.ok) throw new Error(res.error || "Display screenshot failed");
    const mimeType = res.mimeType || (isJpeg ? "image/jpeg" : "image/png");
    const emit = opts.emit !== false;
    if (emit) await this._emitImageInternal({ base64: res.base64, mimeType });
    return {
      ok: true,
      imageWidth: res.imageWidth,
      imageHeight: res.imageHeight,
      mimeType,
      logicalBounds: res.logicalBounds,
      outputPath: outPath,
      emitted: emit
    };
  }

  async ocr(imageOrPath, opts = {}) {
    this._checkCancel();
    const imagePath = typeof imageOrPath === "string" ? imageOrPath : imageOrPath?.outputPath;
    const logicalBounds = opts.logicalBounds || imageOrPath?.logicalBounds;
    if (!imagePath) throw new Error("Provide an image file path or a screenshot() result.");
    const level = opts.fast ? "fast" : String(opts.level || "accurate").toLowerCase();
    const ocrTimeoutMs = Math.max(5000, Number(opts.timeoutMs) || 45000);
    const ocrPayload = {
      imagePath,
      logicalBounds,
      languages: opts.languages || ["ko-KR", "en-US"],
      level,
      fast: level === "fast"
    };
    if (typeof opts.languageCorrection === "boolean") {
      ocrPayload.languageCorrection = opts.languageCorrection;
    }
    return callHelper("ocr", ocrPayload, ocrTimeoutMs);
  }

  async getBrowser(opts = {}) {
    this._checkCancel();
    const name = normalizeBrowserName(typeof opts === "string" ? opts : opts.name || opts.browser || "chrome");
    const handle = new BrowserHandle(name, this);
    const tabOpts = typeof opts === "object" && opts ? opts : {};
    const tabs = await handle.listTabs(tabOpts);
    const out = [];
    if (!this._docsShown.browser && !tabOpts.quiet) {
      this._docsShown.browser = true;
      out.push(DOC_BROWSER, "", "---");
    }
    out.push(`Browser: ${handle.appName} (${tabs.length} tabs)`);
    for (const t of tabs.slice(0, 20)) {
      const shortUrl = t.url && t.url.length > 140 ? t.url.slice(0, 140) + "…" : (t.url || "");
      out.push(`- [${t.backend}] id=${t.id} "${t.title}" (${shortUrl})`);
    }
    const extConnected = tabs.some((t) => t.backend === "extension");
    const fallbackBackend = extConnected
      ? "extension"
      : (tabs.find((t) => t.backend)?.backend || "none");
    const hint = this._maybeBuildExtensionInstallHint(name, fallbackBackend);
    if (hint) out.push(hint);
    if (!tabOpts.quiet) this._writeInternal(out.join("\n"));
    return handle;
  }

  async getTab(query, opts = {}) {
    const browser = new BrowserHandle(opts.browser || "chrome", this);
    const tab = await browser.getTab(query, opts);
    const out = [];
    if (!this._docsShown.browser && !opts.quiet) {
      this._docsShown.browser = true;
      out.push(DOC_BROWSER, "", "---");
    }
    out.push(`Selected tab [${tab.browser}/${tab.backend}] id=${tab.id} "${tab.title}" (${tab.url})`);
    const hint = this._maybeBuildExtensionInstallHint(tab.browser, tab.backend);
    if (hint) out.push(hint);
    if (!opts.quiet) this._writeInternal(out.join("\n"));
    return tab;
  }

  async createBrowserTab(browserName, url, opts = {}) {
    const browser = new BrowserHandle(browserName || "chrome", this);
    const tab = await browser.createTab(url, opts);
    const out = [];
    if (!this._docsShown.browser && !opts.quiet) {
      this._docsShown.browser = true;
      out.push(DOC_BROWSER, "", "---");
    }
    out.push(`Created tab [${tab.browser}/${tab.backend}] id=${tab.id} (${tab.url})`);
    const hint = this._maybeBuildExtensionInstallHint(tab.browser, tab.backend);
    if (hint) out.push(hint);
    if (!opts.quiet) this._writeInternal(out.join("\n"));
    return tab;
  }

  async sleep(ms) {
    const end = Date.now() + Math.max(0, Number(ms) || 0);
    while (Date.now() < end) {
      this._checkCancel();
      const slice = Math.min(50, end - Date.now());
      if (slice > 0) await new Promise((r) => setTimeout(r, slice));
    }
  }

  async requestTakeover(reason = "Manual user action required.") {
    await notifyTurnEnded();
    const msg = `MANUAL_TAKEOVER_REQUESTED: ${reason}\nControl has been returned to the user and the CUA overlay is hidden. Ask the user to complete the step and wait for their reply before making more CUA calls.`;
    this._writeInternal(msg);
    appendHistory({ action: "takeover", reason, ok: true });
    return { ok: true, takeoverPending: true, reason };
  }

  getHistory(limit = 30) {
    if (!fs.existsSync(HISTORY_PATH)) return [];
    const lines = fs.readFileSync(HISTORY_PATH, "utf8").trim().split(/\r?\n/).filter(Boolean);
    return lines.slice(-limit).map((l) => {
      try { return JSON.parse(l); } catch { return { raw: l }; }
    });
  }

  async rewriteDocumentation() {
    this._docsShown = { state: true, app: true, browser: true };
    this._writeInternal(DOC_FULL);
    return { ok: true };
  }
}
