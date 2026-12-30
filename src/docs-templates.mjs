const IS_WINDOWS = process.platform === "win32";
const OS_LABEL = IS_WINDOWS ? "Windows" : "macOS";
const SAMPLE_APP = IS_WINDOWS ? "Notepad" : "Notes";
const SAVE_HOTKEY = IS_WINDOWS ? "ctrl+s" : "cmd+s";
const PASTE_HOTKEY = IS_WINDOWS ? "Ctrl+V" : "Cmd+V";
const TREE_TECH = IS_WINDOWS ? "Windows UI Automation (UIA)" : "Accessibility (AX)";
const BG_INPUT_TECH = IS_WINDOWS ? "UIA Point-to-Invoke / Win32 PostMessage" : "SkyLight SLEventPostToPid (focus-without-raise) / CGEventPostToPid";
const FG_INPUT_TECH = IS_WINDOWS ? "Win32 SendInput" : "CGEvent";
const CAPTURE_TECH = IS_WINDOWS ? "PrintWindow (PW_RENDERFULLCONTENT)" : "ScreenCaptureKit";
const OCR_TECH = IS_WINDOWS ? "WinRT Windows.Media.Ocr" : "Apple Vision OCR";
const BROWSER_CHOICES = IS_WINDOWS ? `"chrome" | "edge" | "brave"` : `"chrome" | "safari" | "arc" | "edge"`;

export const DOC_STATE = `
# Computer Use REPL — State & Entry Points (${OS_LABEL})

You are running inside the persistent \`computer-use-repl\` JavaScript runtime (\`cua\` and \`nodeRepl\` are pre-initialized).
All variables declared with \`let\` / \`const\` / \`var\` persist across \`js\` calls until \`js_reset\`.
**VM Sandbox**: Only \`cua\`, \`nodeRepl\`, \`console\`, \`fetch\`, \`Buffer\`, \`URL\`, \`URLSearchParams\`, \`TextEncoder\`, \`TextDecoder\`, and timers are exposed — \`require\`, \`fs\`, \`process\`, and dynamic \`import()\` are intentionally unavailable. Use your host's file/shell tools for local file I/O and pass absolute file paths into \`tab.setInputFiles()\` or \`nodeRepl.emitImage()\`.

## Core Entry Points
- \`await cua.getState({ includeBrowsers = true })\` — List running ${OS_LABEL} apps, windows, displays, mouse position, and open browser tabs.
- \`let app = await cua.getApp("${SAMPLE_APP}" | "exe/bundle" | pid, { launch: true })\` — Attach to (or launch) a native ${OS_LABEL} app. Prints its API docs & initial ${TREE_TECH} snapshot.
- \`let tab = await cua.getTab({ url } | tabId, { browser: "chrome" })\` — Attach to an existing browser tab.
- \`let tab = await cua.createBrowserTab(${BROWSER_CHOICES}, url)\` — Open a new browser tab.
- \`let browser = await cua.getBrowser({ name: "chrome" })\` — Select a browser surface.

## System & Safety Utilities
- \`await cua.checkPermissions({ prompt: false })\` — Check OS accessibility & screen capture permissions.
- \`await cua.screenshot({ displayIndex: 0, crop, maxDimension: 1600, emit: true })\` — Capture full display.
- \`await cua.clipboard.read()\` / \`await cua.clipboard.write(text)\`
- \`await cua.open(urlOrPath, { activate: false })\`, \`await cua.launchApp(name, { activate: false })\`, \`await cua.quitApp(name)\`
- \`cua.getMode()\` / \`cua.setMode({ background: "strict" | "auto" | "foreground", allowForeground: true | false, restoreFocus: true, restoreCursor: true })\` — Default mode is **strict background**. When \`allowForeground: false\` (via \`CUA_REPL_ALLOW_FOREGROUND=0\`), all window-raising calls fail with \`ERR_FOREGROUND_BLOCKED\`.
- \`await cua.withForeground(async () => { ... }, { restoreFocus: true, restoreCursor: true })\` — Run a **brief** foreground fallback for a single OS-gated step (never wrap multi-file loops or long \`waitFor\`/\`sleep\`) and restore the user's previous active window immediately afterward. Inside \`withForeground\`, element \`click()\`/\`setValue()\` still prefer direct ${TREE_TECH} actions (0px mouse movement) unless \`{ ax: false }\` or \`{ foreground: true }\` is passed on the action itself, and \`restoreCursor\` only warps back when actual HID mouse movement occurred (blocked when \`allowForeground: false\`).
- \`cua.getExtensionStatus()\` / \`await cua.openExtensionStore({ browser, activate: true })\` / \`cua.registerExtensionId(id)\` / \`await cua.detachBrowserTabs()\` — Inspect the localhost Chromium extension bridge & native messaging auto-pair status (includes \`installUrl\`), open the Chrome Web Store install page in the user's **external desktop Chromium browser** (call only after user approval), allowlist an unpacked dev extension ID, or detach all active debugger sessions.
- \`cua.getJevStatus()\` / \`cua.getSettingsUrl()\` / \`await cua.openSettings({ browser, activate: true })\` — Optional fast visual grounding (TypeSafe AI Jev). **Never ask the user to paste an API key into chat**; instead offer to open the authenticated local settings page (\`http://127.0.0.1:19222/settings?token=...\`) or let them set \`TYPESAFE_API_KEY\` / \`CUA_REPL_JEV_API_KEY\`.
- \`cua.getUpdateStatus()\` / \`await cua.checkForUpdates()\` — Non-blocking GitHub release version check (24h local cache; disable via \`CUA_REPL_NO_UPDATE_CHECK=1\`).
- \`cua.resetBrowserCdp()\` — Clear DevToolsActivePort cooldown to retry connecting persistent browser CDP.
- \`await cua.sleep(ms)\` — Cancel-aware sleep (aborts immediately if user presses Esc).
- \`await cua.requestTakeover(reason)\` — Pause & hand control back to the user (for login, 2FA, CAPTCHA, or sensitive approval).
- \`cua.permissions.list()\` / \`cua.permissions.allow(app)\` / \`cua.permissions.deny(app)\`
- \`cua.getHistory(limit = 20)\` — View recent computer-use action log.
- \`await cua.rewriteDocumentation()\` — Reprint complete API docs after context compaction.

## Output Helpers
- \`nodeRepl.write(value)\` — Append text/JSON to tool output.
- \`await nodeRepl.emitImage(img)\` — Attach a PNG (file path, base64, or screenshot result) to tool output.
`.trim();

export const DOC_APP = `
# AppHandle API (\`app\`)

All actions run in **strict background mode by default** (direct ${TREE_TECH} actions first, then \`${BG_INPUT_TECH}\`, with automatic focus-restore guards if an app self-activates during AX/menu/launch/open/save dialogs) so windows are **not** raised and the user's physical mouse cursor/focus are **not** stolen. For multi-window apps, prefer \`await app.selectWindow({ windowTitle })\` or \`await app.menu(path, { windowTitle })\` instead of \`app.focus()\`. Only escalate with \`{ foreground: true }\` (or a **brief** \`cua.withForeground(...)\` for one OS-gated step — never wrap multi-file loops or \`waitFor\`/\`sleep\`) when an app genuinely ignores background input; previous active focus is restored automatically, and cursor position is restored only if HID mouse input actually moved it.

## Inspection & Querying
- \`await app.snapshot({ windowIndex, windowTitle, windowId, sheetOnly: false, roles, filter, maxDepth: 12, maxElements: 450, maxVisitedNodes: 3500, budgetMs: 3500, interactiveOnly: false })\` — Capture fresh ${TREE_TECH} tree with \`@e1\`, \`@e2\`... refs (uses native batch property fetching + visited/soft time budget guards for fast snapshots even on large apps). Pass \`roles\` (e.g. \`["Button", "TextField"]\`, expanded with cross-platform aliases) or \`filter\` to narrow natively; on macOS, passing a sheet's \`windowId\` or \`sheetOnly: true\` isolates the attached \`AXSheet\`.
- \`app.find(query)\` / \`app.findAll(query)\` — Filter cached snapshot elements by string, RegExp, or object \`{ role, title, text, description, identifier, interactive, enabled }\`. Returns \`ElementHandle\` (safe to \`JSON.stringify()\`).
- \`app.element("@e12")\` — Get an \`ElementHandle\` by ref.
- \`await app.windows()\` — List app windows (id, title, bounds, minimized).
- \`await app.screenshot({ windowId, crop, maxDimension: 1600, format: "png" | "jpeg", quality: 0.75, annotate: false | true | "actionable" | "all", emit: true })\` — Background-capable window capture via ${CAPTURE_TECH} (\`annotate: true\` / \`"actionable"\` draws clean Set-of-Mark boxes only on clickable/input controls; \`"all"\` includes text/containers).
- \`await app.ocr({ windowId, crop, maxDimension: 1800, level: "accurate" | "fast", fast: false, languageCorrection, timeoutMs: 45000, languages: ["ko-KR", "en-US"] })\` — Run ${OCR_TECH} on the app window and get text + logical bounding boxes (use \`crop\` on large windows; \`level: "fast"\` is ultra-fast ~0.2s for Latin/English text, while Korean/CJK requires default \`"accurate"\`).
- \`await app.locateVisual(queryOrMap, { windowId, crop, maxDimension: 1500, minConfidence: 0.55 })\` / \`await app.clickVisual(query, opts)\` / \`await app.waitForVisual(condition, { timeoutMs: 15000, intervalMs: 800, minConfidence: 0.7 })\` — *(Optional, active when Jev is configured)* Fast (~350ms) visual element grounding & state verification inside one \`js\` call without a full LLM screenshot round-trip. \`locateVisual\` accepts a string, array, or \`{ key: description }\` map in a single batched call; \`clickVisual\` refuses to click when confidence < threshold so you can fall back to \`app.screenshot()\`.
- \`await app.waitFor(query, { timeoutMs: 10000, intervalMs: 400 })\` — Poll snapshots until an element matches.

## Actions (Strict background by default: ${TREE_TECH} → \`${BG_INPUT_TECH}\`; explicit \`{ foreground: true }\` fallback)
- \`await app.click(refOrElOrCoords, { button: "left"|"right"|"middle", count: 1, modifiers: [], ax: true|false, background: "strict" | "auto" | false, foreground: false, restoreFocus: true, restoreCursor: true, keepFocus: false, relative: false })\`
  - **Default (\`"strict"\`)**: tries direct background accessibility action first (also preferred inside \`withForeground\` unless \`{ ax: false }\` or \`{ foreground: true }\` is set explicitly on the call), then injects directly into the target PID/window via \`${BG_INPUT_TECH}\` without raising the window or moving the physical cursor.
  - **\`{ foreground: true }\`** (or \`{ ax: false }\` / \`{ background: false }\`): forces coordinate \`${FG_INPUT_TECH}\` fallback, then automatically restores the previous active window and cursor position.
- \`await app.doubleClick(target, opts)\` / \`await app.rightClick(target, opts)\` — Also run in strict background by default.
- \`await app.type(text, { ref, clear: false, submit: false, paste: false, ax: true|false, background: "strict" | "auto" | false, foreground: false, delayMs: 8 })\` — Direct \`setValue\` first when \`ref\` is given (also preferred inside \`withForeground\` unless \`{ ax: false }\`/\`{ foreground: true }\`/\`{ paste: true }\`), then background PID typing (\`paste: true\` or \`await app.paste(text)\` preserves clipboard and uses ${PASTE_HOTKEY}).
- \`await app.press(key, { modifiers: [], repeat: 1, foreground: false, restoreFocus: true })\` — e.g. \`"enter"\`, \`"tab"\`, \`"escape"\`, \`"up"\`, \`"f5"\`.
- \`await app.hotkey("${SAVE_HOTKEY}", { foreground: false })\` — Shortcut parser (\`ctrl\`, \`cmd\`/\`win\`, \`alt\`/\`opt\`, \`shift\`).
- \`await app.menu(["File", "Save"], { windowTitle, windowIndex, windowId })\` or \`await app.menu({ list: true })\` — Trigger app menu bar items in the background (when window options are passed, calls non-activating \`selectWindow()\` first; includes self-activation focus guard and auto-reports \`nativeDialog\` if a Save/Open sheet opened).
- \`await app.getNativeDialog()\` / \`await app.handleFileDialog({ action: "save" | "open" | "cancel" | "confirm", filename, folder, confirmOverwrite: false })\` — Detect and reliably dismiss OS Save/Open modal sheets & file dialogs (macOS \`AXSheet\` / \`openAndSavePanelService\` XPC panels and Windows \`#32770\` dialogs across Chrome, Hancom HWP, Office, etc.). Tries background \`AXPress\`/UIA first, escalates once safely if the XPC panel ignores background events, and verifies \`closed: true\` (never leaves a hanging dialog behind).
- \`await app.move(x, y, { relative: false, foreground: false })\`, \`await app.drag(from, to, { durationMs: 260, foreground: false })\`, \`await app.scroll(dx, dy, { at, unit: "pixel"|"line", foreground: false })\`

## Window Control
- \`await app.selectWindow({ windowTitle, windowIndex, windowId })\` — **Non-activating** window selection (switches target document window without stealing OS foreground focus; prefer over \`app.focus()\`).
- \`await app.focus(winOpts)\` *(foreground only — avoid in loops)*, \`await app.moveWindow(x, y, winOpts)\`, \`await app.resizeWindow(w, h, winOpts)\`, \`await app.minimizeWindow(winOpts)\`, \`await app.closeWindow(winOpts)\`, \`await app.fullscreenWindow(value, winOpts)\`

## ElementHandle (\`el\`)
- Properties: \`el.ref\`, \`el.role\`, \`el.title\`, \`el.description\`, \`el.value\`, \`el.frame\`, \`el.actions\`, \`el.center\`
- Methods: \`await el.click(opts)\`, \`await el.doubleClick()\`, \`await el.rightClick()\`, \`await el.setValue(text)\`, \`await el.type(text, opts)\`, \`await el.toggle()\`, \`await el.select()\`, \`await el.focus()\`, \`await el.scrollToVisible()\`, \`await el.inspect()\`
`.trim();

export const DOC_BROWSER = `
# Browser & Tab API (\`browser\`, \`tab\`)

Use the \`cua\` browser surface when coordinating native ${OS_LABEL} apps and browser tabs inside a single script.

## Browser Handle (\`browser\`)
- **Backend priority**: 1) **Computer Use REPL Bridge extension** (\`"extension"\`, **preferred** — zero prompt, preserves existing logins, \`nativeMessaging\` auto-pairing, auto tab grouping into \`CUA\`, automatic focus emulation), 2) legacy HTTP CDP (\`--remote-debugging-port=9222/9223\`), 3) \`DevToolsActivePort\` (\`chrome://inspect/#remote-debugging\`, disabled when \`CUA_REPL_CDP_ACTIVE_PORT=0\`), 4) macOS AppleScript / Windows window fallback. Do **not** switch to external \`chrome-devtools-mcp\` or attach directly to \`9222\`/\`DevToolsActivePort\`, which triggers Chrome's repeated "Allow remote debugging?" permission dialog.
- **If the extension is not connected (Chromium)**: Once per session, suggest installing **Computer Use REPL Bridge** (\`https://chromewebstore.google.com/detail/computer-use-repl-bridge/lfgcjpbmjdmgaopajdlhkhfbhgkihdfk\`). Warn that clicking links inside chat may open an embedded webview where extensions cannot install (and **never** open it in the built-in browser subagent). Instead: (a) offer to launch the user's **external** Chrome/Edge/Brave directly via \`await cua.openExtensionStore()\` (call only after they agree), and (b) include the plain URL in a copyable code block. Once installed, verify auto-pairing via \`cua.getExtensionStatus()\`. If the user declines, continue using the available fallback without blocking.
- \`await browser.listTabs({ backend, forceRetry })\` — List open tabs (id, title, url, backend, groupId).
- \`await browser.createTab(url, { activate: false, background: true, group: true })\` — Open a new background tab (auto-grouped into \`CUA\` when using the extension) without raising the browser window or switching the user's active tab.
- \`await browser.getTab({ url } | tabId, { backend, forceRetry })\` — Attach to a tab.

## Tab Handle (\`tab\`) — Zero-Focus Background Input (\`"extension"\` / \`"cdp"\`)
- Properties: \`tab.id\`, \`tab.browser\`, \`tab.url\`, \`tab.title\`, \`tab.backend\` (\`"extension"\`, \`"cdp"\`, \`"applescript"\`, or \`"window"\`), \`tab.groupId\`
- \`await tab.detach()\` / \`await tab.group()\` — Detach Chrome debugger (hides indicator bar) or move tab into the \`CUA\` tab group (extension backend).
- \`await tab.snapshot({ maxElements: 120, viewportOnly: false, includeText: false, filter })\` — **Fast interactive DOM/ARIA snapshot** with \`@t1\`, \`@t2\`... refs (includes open Shadow DOM; prefer over hand-written \`querySelectorAll\` scripts or repeated full screenshots).
- \`tab.find(query)\` / \`tab.findAll(query)\` — Filter cached \`tab.snapshot()\` elements by text, RegExp, or \`{ role, tag, text, type, name, inViewport, disabled }\`.
- \`await tab.waitFor(selectorOrOpts, opts)\` — **Event-driven \`MutationObserver\` wait** (\`{ selector, text, url, hidden: false, timeoutMs: 10000 }\`). Resolves immediately on DOM/URL change; prefer over \`cua.sleep(1500)\` polling loops.
- \`await tab.click(selectorOrRefOrXY, { button, count, modifiers })\` — Zero-focus click via CDP \`Input.dispatchMouseEvent\` (accepts CSS selector, \`"@t1"\` ref, or \`{ x, y }\`; works on **cross-origin iframes** without raising the window or moving the mouse cursor!).
- \`await tab.doubleClick(target, opts)\` / \`await tab.rightClick(target, opts)\` / \`await tab.move(x, y)\`
- \`await tab.type(text, { selector, clear: false, submit: false, newlineShift: false })\` — Zero-focus Unicode typing via CDP \`Input.insertText\` (\`selector\` accepts CSS selector or \`"@t1"\` ref; **never touches OS clipboard** or window focus).
- \`await tab.setInputFiles(selector, filePathOrArray, { index: 0, maxBytes: 262144000 })\` — **Preferred for browser file uploads**: attaches local files directly to \`<input type="file">\` (accepts CSS selector or \`"@t1"\` ref; includes open/closed shadow DOM & iframes) in background with zero OS file picker dialogs (uses streamed \`DataTransfer\` + \`File\` over the extension bridge, or \`DOM.setFileInputFiles\` on raw CDP). Pass \`[]\` to clear.
- \`await tab.press(key, { modifiers, repeat })\` / \`await tab.hotkey("ctrl+a")\` — Zero-focus key event via CDP \`Input.dispatchKeyEvent\`.
- \`await tab.scroll(dx, dy, { x, y })\` — Zero-focus scroll via CDP \`mouseWheel\`.
- \`await tab.navigate(url)\` — Navigate to a URL in the background.
- \`await tab.eval(jsExprOrFn, ...args)\` (alias \`tab.evaluate\`) — Evaluate a JS expression string or pass a JS function directly (\`await tab.eval((q) => ..., "hello")\`, avoids string/regex double-escaping bugs!).
- \`await tab.getText()\` — Extract visible page text.
- \`await tab.screenshot({ emit: true, fullPage: false, allowTabPeek: true, format: "png"|"jpeg"|"webp", maxDimension: 1568 })\` — Capture page surface in background (\`fromSurface: true\`, 1x native CSS resolution up to \`maxDimension\` by default to avoid Retina 2x bloat; pass \`maxDimension: 0\` for full device pixel ratio). If Chromium stalls compositor frames on an inactive tab (common on Windows), \`allowTabPeek: true\` briefly activates the tab inside its window **without raising/focusing the OS window** and immediately restores the previous active tab. When \`emit: false\`, also returns \`base64\`, \`mimeType\`, and \`bytes\`.
- \`await tab.locateVisual(queryOrMap, { minConfidence: 0.55, quality: 80, maxDimension: 1500 })\` / \`await tab.clickVisual(query, { button, count, modifiers, minConfidence: 0.55 })\` / \`await tab.waitForVisual(condition, { timeoutMs: 15000, intervalMs: 800, minConfidence: 0.7 })\` — *(Optional, active when Jev is configured)* Fast (~350ms) visual element grounding & zero-focus CDP click directly on canvas/remote-desktop/video/complex web tabs (e.g., Chrome Remote Desktop) without multi-turn \`tab.screenshot()\` + \`read_file\` round-trips. \`clickVisual\` refuses to click when confidence < threshold so you can fall back to \`tab.screenshot()\`.
- \`await tab.getNativeDialog()\` / \`await tab.handleFileDialog({ action: "save" | "open" | "cancel", filename, folder, confirmOverwrite: false })\` — Detect and dismiss OS Save/Open file sheets overlaid on the browser (which are invisible to \`tab.screenshot()\` / CDP). \`tab.click()\` and \`tab.screenshot()\` also auto-attach a \`nativeDialog\` warning whenever an OS file sheet is open over the browser.
- \`await tab.close()\` — Close the tab in the background.
- \`await tab.focus()\` — Activate the tab (blocked when \`allowForeground: false\`).
`.trim();

export const DOC_FULL = [DOC_STATE, "", DOC_APP, "", DOC_BROWSER].join("\n");
