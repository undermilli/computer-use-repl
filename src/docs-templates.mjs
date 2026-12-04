const IS_WINDOWS = process.platform === "win32";
const OS_LABEL = IS_WINDOWS ? "Windows" : "macOS";
const SAMPLE_APP = IS_WINDOWS ? "Notepad" : "Notes";
const SAVE_HOTKEY = IS_WINDOWS ? "ctrl+s" : "cmd+s";
const PASTE_HOTKEY = IS_WINDOWS ? "Ctrl+V" : "Cmd+V";
const TREE_TECH = IS_WINDOWS ? "Windows UI Automation (UIA)" : "Accessibility (AX)";
const BG_INPUT_TECH = IS_WINDOWS ? "Win32 PostMessage/SendMessage" : "CGEventPostToPid";
const FG_INPUT_TECH = IS_WINDOWS ? "Win32 SendInput" : "CGEvent";
const CAPTURE_TECH = IS_WINDOWS ? "PrintWindow (PW_RENDERFULLCONTENT)" : "ScreenCaptureKit";
const OCR_TECH = IS_WINDOWS ? "WinRT Windows.Media.Ocr" : "Apple Vision OCR";
const BROWSER_CHOICES = IS_WINDOWS ? `"chrome" | "edge" | "brave"` : `"chrome" | "safari" | "arc" | "edge"`;

export const DOC_STATE = `
# Computer Use REPL — State & Entry Points (${OS_LABEL})

You are running inside the persistent \`computer-use-repl\` JavaScript runtime (\`cua\` and \`nodeRepl\` are pre-initialized).
All variables declared with \`let\` / \`const\` / \`var\` persist across \`js\` calls until \`js_reset\`.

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
- \`await cua.open(urlOrPath)\`, \`await cua.launchApp(name)\`, \`await cua.quitApp(name)\`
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

Prefer **background ${TREE_TECH} actions** first (passing \`"@e12"\` refs or \`ElementHandle\`) so windows don't steal focus unnecessarily. Coordinate \`${FG_INPUT_TECH}\` fallback happens automatically when an app doesn't support direct accessibility actions.

## Inspection & Querying
- \`await app.snapshot({ windowIndex, windowTitle, windowId, maxDepth: 12, maxElements: 450, interactiveOnly: false })\` — Capture fresh ${TREE_TECH} tree with \`@e1\`, \`@e2\`... refs.
- \`app.find(query)\` / \`app.findAll(query)\` — Filter cached snapshot elements by string, RegExp, or object \`{ role, title, text, description, identifier, interactive, enabled }\`. Returns \`ElementHandle\`.
- \`app.element("@e12")\` — Get an \`ElementHandle\` by ref.
- \`await app.windows()\` — List app windows (id, title, bounds, minimized).
- \`await app.screenshot({ windowId, crop, maxDimension: 1600, annotate: false | true | "actionable" | "all", emit: true })\` — Background-capable window capture via ${CAPTURE_TECH} (\`annotate: true\` / \`"actionable"\` draws clean Set-of-Mark boxes only on clickable/input controls; \`"all"\` includes text/containers).
- \`await app.ocr({ windowId, languages: ["ko-KR", "en-US"] })\` — Run ${OCR_TECH} on the app window and get text + logical bounding boxes (ideal for canvas/custom UIs).
- \`await app.waitFor(query, { timeoutMs: 10000, intervalMs: 400 })\` — Poll snapshots until an element matches.

## Actions (Background ${TREE_TECH} first, \`postToPid\` strict background, or ${FG_INPUT_TECH} fallback)
- \`await app.click(refOrElOrCoords, { button: "left"|"right"|"middle", count: 1, modifiers: [], background: true | "strict" | false, postToPid: false, relative: false })\`
  - \`background: true\` (default): tries direct background accessibility action first without stealing focus, then falls back to window focus + HID click.
  - \`background: "strict"\` or \`postToPid: true\`: never steals focus or moves the physical cursor; injects events directly into the target app PID via \`${BG_INPUT_TECH}\`.
- \`await app.doubleClick(target, opts)\` / \`await app.rightClick(target, opts)\`
- \`await app.type(text, { ref, clear: false, submit: false, paste: false, background: true | "strict" | false, postToPid: false, delayMs: 8 })\` — Full Unicode typing (\`paste: true\` or \`await app.paste(text)\` preserves clipboard and uses ${PASTE_HOTKEY} for custom-IME editors like Hancom HWP / Office).
- \`await app.press(key, { modifiers: [], repeat: 1, activate: true, postToPid: false })\` — e.g. \`"enter"\`, \`"tab"\`, \`"escape"\`, \`"up"\`, \`"f5"\`.
- \`await app.hotkey("${SAVE_HOTKEY}", { postToPid: false })\` — Shortcut parser (\`ctrl\`, \`cmd\`/\`win\`, \`alt\`/\`opt\`, \`shift\`).
- \`await app.menu(["File", "Save"])\` or \`await app.menu({ list: true })\` — Trigger app menu bar items.
- \`await app.move(x, y, { relative: false, postToPid: false })\`, \`await app.drag(from, to, { durationMs: 260, postToPid: false })\`, \`await app.scroll(dx, dy, { at, unit: "pixel"|"line", postToPid: false })\`

## Window Control
- \`await app.focus(winOpts)\`, \`await app.moveWindow(x, y, winOpts)\`, \`await app.resizeWindow(w, h, winOpts)\`, \`await app.minimizeWindow(winOpts)\`, \`await app.closeWindow(winOpts)\`, \`await app.fullscreenWindow(value, winOpts)\`

## ElementHandle (\`el\`)
- Properties: \`el.ref\`, \`el.role\`, \`el.title\`, \`el.description\`, \`el.value\`, \`el.frame\`, \`el.actions\`, \`el.center\`
- Methods: \`await el.click(opts)\`, \`await el.doubleClick()\`, \`await el.rightClick()\`, \`await el.setValue(text)\`, \`await el.type(text, opts)\`, \`await el.toggle()\`, \`await el.select()\`, \`await el.focus()\`, \`await el.scrollToVisible()\`, \`await el.inspect()\`
`.trim();

export const DOC_BROWSER = `
# Browser & Tab API (\`browser\`, \`tab\`)

Use the \`cua\` browser surface when coordinating native ${OS_LABEL} apps and browser tabs inside a single script.

## Browser Handle (\`browser\`)
- \`await browser.listTabs()\` — List open tabs (id, title, url, backend).
- \`await browser.createTab(url)\` — Open a new tab and return \`TabHandle\`.
- \`await browser.getTab({ url } | tabId)\` — Attach to a tab.

## Tab Handle (\`tab\`)
- Properties: \`tab.id\`, \`tab.browser\`, \`tab.url\`, \`tab.title\`, \`tab.backend\` (\`"cdp"\`, \`"applescript"\`, or \`"window"\`)
- \`await tab.focus()\` — Activate the tab.
- \`await tab.navigate(url)\` — Navigate to a URL.
- \`await tab.eval(jsExpression)\` — Evaluate JavaScript in the page (CDP WebSocket on macOS/Windows, or Apple Events on macOS).
- \`await tab.getText()\` — Extract visible page text.
- \`await tab.screenshot({ emit: true })\` — Capture page (CDP screenshot or browser window capture).
- \`await tab.close()\` — Close the tab.
`.trim();

export const DOC_FULL = [DOC_STATE, "", DOC_APP, "", DOC_BROWSER].join("\n");
