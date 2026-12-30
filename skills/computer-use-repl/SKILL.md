---
name: computer-use-repl
description: Control native desktop applications on macOS and Windows (and optionally coordinate browser tabs) using a persistent JavaScript REPL MCP server (Accessibility/UI Automation tree, background PID input, window capture, Vision/WinRT OCR, agent cursor overlay & Esc cancel). Use when a task requires operating native GUI apps where no direct CLI, API, or connector exists.
license: MIT
compatibility: macOS 13+ (Xcode Command Line Tools swiftc) or Windows 10/11 (built-in .NET Framework csc.exe or dotnet), plus Node.js 18+
---

# Computer Use REPL (`computer-use-repl`)

This skill drives native desktop GUI applications through a persistent JavaScript REPL MCP server (`js`, `js_reset`, `turn_ended`).
- **macOS**: Backed by Apple's official Accessibility (`AXUIElement`), CoreGraphics (`CGEventPostToPid`), `ScreenCaptureKit`, `Vision` OCR, and `AppKit` Guardian overlay.
- **Windows**: Backed by Windows UI Automation (UIA), Win32 `SendInput` / `PostMessage` (`KEYEVENTF_UNICODE`), `PrintWindow` (`PW_RENDERFULLCONTENT`), WinRT `Windows.Media.Ocr`, and a topmost click-through Guardian overlay (`WH_KEYBOARD_LL` Esc monitor).

## Tool Preference Order

1. Prefer purpose-built CLIs, APIs, MCP connectors, or file tools first.
2. For pure web browsing workflows, prefer the host's built-in browser tool when available.
3. Use `cua-repl` (`js`, `js_reset`, `turn_ended`) when controlling native desktop applications or coordinating native apps together with browser tabs.

## First Call Rule (Progressive Documentation)

On the **first** call to `js` (or after `js_reset`), run **exactly one** entry point statement so the runtime prints its OS-specific API documentation and initial state:

- Inventory running apps, windows, displays, and browser tabs:
  ```javascript
  await cua.getState();
  ```
- Attach to (or launch) a specific native app:
  ```javascript
  let app = await cua.getApp("Notepad"); // Windows (or "Notes" on macOS)
  ```
- Coordinate a browser tab inside the same REPL:
  ```javascript
  let tab = await cua.getTab({ url: "example.com" });
  ```

## Recommended Operating Pattern

1. **Non-Intrusive Strict Background by Default**: All actions run in **strict background mode by default** — trying Accessibility/UIA actions (`AXPress`/`AXSetValue`, UIA `Invoke`/`SetValue`) first, then targeting the app PID/window directly (**macOS**: SkyLight focus-without-raise + `SLEventPostToPid` with Chromium/Electron off-screen primer clicks, falling back to `CGEventPostToPid`; **Windows**: coordinate-to-UIA `Invoke`/`Toggle`/`Select`/`ExpandCollapse` across Win32/WPF/UWP/WinUI3 on all editions, falling back to `PostMessage`/`SendMessageTimeout`) with automatic focus-restore guards if an app self-activates (including AX presses, menu invocations, Save/Open sheets, and background `launch`/`open`). Never call `app.focus()` or pass `{ foreground: true }` unless you verified via `snapshot()`/`screenshot()` that the target app genuinely ignored background input.
2. **Multi-Window Apps, Browser File Uploads & OS Dialogs (No Giant `withForeground` Loops)**:
   - **Browser file uploads**: Always try **`await tab.setInputFiles('input[type="file"]', '/abs/path/to/file')`** (or pass an array of paths) **first** instead of clicking upload buttons and automating OS Open dialogs! It attaches local files directly (including shadow DOM and iframes, via streamed `DataTransfer` over the extension bridge or `DOM.setFileInputFiles` on raw CDP) in ~0.1s without opening `NSOpenPanel` / Windows Explorer dialogs.
   - **Fast browser inspection & waiting**: Use `await tab.snapshot({ filter, viewportOnly })` to get interactive `@t1`, `@t2`... refs directly instead of writing fragile `querySelectorAll` scripts, and use `await tab.waitFor({ selector, text, url })` (event-driven `MutationObserver`) instead of `cua.sleep(1500)` polling loops. When calling `tab.eval(...)`, you can pass a real JS function directly (`await tab.eval((q) => ..., "text")`) to avoid string/regex escaping errors.
   - **OS Open/Save dialogs (Chrome downloads, Hancom HWP, Office, etc.)**: Prefer **`await app.handleFileDialog({ action: "save" | "open" | "cancel", filename, folder, confirmOverwrite: false })`** (or **`await tab.handleFileDialog(...)`** when a browser download/File System Access dialog opens an OS sheet invisible to `tab.screenshot()`). `tab.click()`, `tab.screenshot()`, `app.menu()`, and `app.snapshot()` automatically report `nativeDialog` whenever an OS Save/Open sheet (`AXSheet` on macOS, `#32770` on Windows) is open — **always check for `nativeDialog` and dismiss it via `handleFileDialog()`** (which tries background `AXPress`/UIA first, safely escalates once if macOS `openAndSavePanelService` XPC ignores background events, and verifies `closed: true` so dialogs never remain stuck). For multi-window apps, switch document windows with non-activating `await app.selectWindow({ windowTitle })` or target menus directly via `await app.menu(["File", "Save As..."], { windowTitle })`.
   - Prefer `el.click()` and `el.setValue(text)` for dialog buttons and text fields — even inside `cua.withForeground(...)`, element calls still attempt `AXPress`/UIA `Invoke`/`SetValue` first (0px mouse movement) unless you explicitly pass `{ ax: false }` or `{ foreground: true }` on that individual call.
   - **Never wrap multi-file loops, `waitFor()`, or long `sleep()` calls inside `cua.withForeground(...)`.** Doing so traps the user's window focus for minutes until the block exits. Escalate **only the single OS-gated action** (e.g., 1 line such as a `Cmd+Shift+G` / `Ctrl+L` path jump in a native app or an inactive-blocked dropdown, ~0.3–1s) with `{ foreground: true }` so the user's active window restores immediately. The runtime only restores the physical cursor when actual HID mouse movement occurred, so keyboard/AX-only foreground calls never snap the user's mouse back.
3. **Prefer the Built-In Extension Bridge Over Remote Debugging**: When automating Chromium browsers inside the REPL, **always** use `await cua.getTab(...)` / `await cua.createBrowserTab(...)` via the **Computer Use REPL Bridge extension** (`"extension"` backend — zero approval prompt, preserves existing logins, `nativeMessaging` auto-pairing, automatic `CUA` tab grouping, automatic focus emulation for cross-origin iframes, and non-activating `allowTabPeek` inactive-tab screenshots). **Do NOT call external `chrome-devtools-mcp`, raw `127.0.0.1:9222`, or `chrome://inspect/#remote-debugging` (`DevToolsActivePort`)** unless the user explicitly asks, as those repeatedly trigger Chrome's "Allow remote debugging?" dialog. When `allowForeground: false` (`ERR_FOREGROUND_BLOCKED`), never try to raise windows — use the extension bridge / AX / UIA or call `cua.requestTakeover(reason)`.
   - **When the extension is NOT connected yet (new users)**: Gently suggest installing it **once per session** before/while falling back (never hard-block if the user prefers to continue without installing). Explain that clicking a link inside chat often opens an **embedded webview** where extensions cannot install (and **never** open the store URL in the host's built-in browser subagent). Instead:
     1. Ask if they want you to open the install page directly in their **external desktop Chromium browser** (Chrome/Edge/Brave/Arc/Whale/Vivaldi/Opera) — only call `await cua.openExtensionStore()` **after** they agree.
     2. Also present the store URL in a **plain copyable code block** (not only a clickable link) so they can copy-paste into Chrome: `https://chromewebstore.google.com/detail/computer-use-repl-bridge/lfgcjpbmjdmgaopajdlhkhfbhgkihdfk`.
     3. Tell them it auto-pairs right after clicking **Add to Chrome** with zero token copy-paste; once installed, confirm via `cua.getExtensionStatus()`.
4. **Parallel Multi-Agent Safety (`sessionId`)**: Multiple conversations/agents can run concurrently on separate browser tabs or separate native apps. Pass a unique `sessionId` argument to `js` / `js_reset` / `turn_ended` when working in parallel so JS variable bindings stay isolated.
5. **Unicode & Custom-IME Editors (Hancom HWP, Office, etc.)**: Direct `app.type(...)` uses background `setValue` (with `ref`) or full Unicode PID injection by default. For editors that ignore background key events, pass `{ paste: true }` (`await app.paste("Hello world")`), and only add `{ foreground: true }` to the single paste/key call if background paste does not take effect (clipboard is backed up and restored automatically).
6. **VM Sandbox Constraints & Context Compaction**:
   - The `js` REPL executes inside an isolated Node `vm` context exposing only `cua`, `nodeRepl`, `console`, `fetch`, `Buffer`, `URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder`, and timers. **`require`, `fs`, `process`, and dynamic `import()` are intentionally blocked** — read/inspect local files with your host's file/shell tools and pass absolute file paths to `tab.setInputFiles()` or `nodeRepl.emitImage()`.
   - After context compaction (or whenever unsure of exact method names such as `app.findAll`), call `await cua.rewriteDocumentation()` first instead of guessing.
   - Chain 2–4 deterministic sub-steps (`find` -> `click` -> `waitFor` -> `type` -> `snapshot`) inside one `js` call because top-level variables persist across calls — avoid blind mega-batches without intermediate `waitFor()`/`snapshot()` checks, and pass `{ roles, filter }` to `app.snapshot()` on large apps to keep snapshots fast and focused.
7. **Visual & OCR Hybrid Fallback (plus Optional Fast Visual Grounding via Jev)**:
   - Call `await app.screenshot({ annotate: true })` for clean `"actionable"` Set-of-Mark boxes on clickable/input controls (or `annotate: "all"` for all elements).
   - Call `await app.ocr({ languages: ["ko-KR", "en-US"] })` to extract text and screen coordinates via Apple Vision OCR (macOS) or WinRT `Windows.Media.Ocr` (Windows). On dense/high-resolution full-screen windows, pass `crop` for faster OCR (default `maxDimension: 1800`, `timeoutMs: 45000`); `level: "fast"` is ultra-fast (~0.2s) for Latin/English UI text, while Korean/CJK text requires default `"accurate"`.
   - **Optional Jev Visual Grounding (if configured)**: Check `cua.getJevStatus().configured`. When enabled on macOS or Windows, prefer `await app.locateVisual(queryOrMap)` / `await tab.locateVisual(queryOrMap)` (batched `box` lookup in ~350ms), `await app.clickVisual(query)` / `await tab.clickVisual(query)` (automatically aborts instead of blind-clicking when `confidence < 0.55`), and `await app.waitForVisual(condition)` / `await tab.waitForVisual(condition)` on non-AX/canvas/custom UIs and remote-desktop/canvas browser tabs (such as Chrome Remote Desktop) to avoid slow multi-turn LLM screenshot + `read_file` round-trips.
     - **Safe speedup rules (zero speculation)**: (1) On a screen you can already see, batch all visible inputs/buttons on that same screen in one `locateVisual({ fieldA: "...", fieldB: "...", btn: "..." })` call (~350ms) and fill/click them in one `js` turn — do **not** blindly chain clicks across unseen future screens. (2) Replace fixed `cua.sleep(2000..5000)` waits with `waitForVisual(condition)` so execution resumes immediately when the UI settles. (3) Only call `screenshot({ emit: true })` when you genuinely need to inspect a new screen visually (avoid emitting screenshots after simple confirmations that Jev JSON already verified, as each emitted image adds a `read_file` turn).
     - If the user wants to enable Jev, **never ask them to paste an API key into chat** — call `cua.getSettingsUrl()` (or `await cua.openSettings()` after user approval) so they can enter it securely in the localhost settings page, or let them set `TYPESAFE_API_KEY` / `CUA_REPL_JEV_API_KEY`.
8. **Menu Bar Shortcuts**: Prefer `await app.menu(["File", "Save"], { windowTitle })` or `await app.hotkey("ctrl+s")` (Windows) / `await app.hotkey("cmd+s")` (macOS) over visually hunting through top menus.
9. **Permission Checks**: On macOS, if an action fails with `ERR_NO_AX_PERMISSION` or `ERR_NO_SCREEN_PERMISSION`, run `await cua.checkPermissions({ prompt: true })` and guide the user to enable Accessibility / Screen Recording in System Settings. On Windows, UIA and screen capture work without TCC prompts (note that automating elevated Administrator apps requires an elevated host process).
10. **Manual Takeover**: Always call `await cua.requestTakeover(reason)` and wait for the user before proceeding through logins, 2FA, CAPTCHAs, password managers, or destructive/financial confirmations.
11. **Esc Cancel & Cleanup**: Pressing `Esc` during active execution immediately aborts the script. At turn end, call `turn_ended` (and the `Stop` hook automatically hides the overlay and releases the `Esc` monitor). If `cua.getState()` reports `update.updateAvailable === true`, never block the user's task — simply mention the one-line upgrade command once at the end of your reply.
