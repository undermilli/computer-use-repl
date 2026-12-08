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

1. **Non-Intrusive Strict Background by Default**: All actions run in **strict background mode by default** — trying Accessibility/UIA actions (`AXPress`/`AXSetValue`, UIA `Invoke`/`SetValue`) first, then targeting the app PID/window directly (`CGEventPostToPid` on macOS, `PostMessage`/`SendMessageTimeout` on Windows) with automatic focus-restore guards if an app self-activates (including AX presses, menu invocations, Save/Open sheets, and background `launch`/`open`). Never call `app.focus()` or pass `{ foreground: true }` unless you verified via `snapshot()`/`screenshot()` that the target app genuinely ignored background input.
2. **Multi-Window Apps & File Save/Open Dialogs (No Giant `withForeground` Loops)**:
   - Switch document windows with **non-activating** `await app.selectWindow({ windowTitle })` or target menus directly via `await app.menu(["File", "Save As..."], { windowTitle })` instead of calling `app.focus({ windowTitle })`.
   - Prefer `el.click()` and `el.setValue(text)` for dialog buttons and text fields — even inside `cua.withForeground(...)`, element calls still attempt `AXPress`/UIA `Invoke`/`SetValue` first (0px mouse movement) unless you explicitly pass `{ ax: false }` or `{ foreground: true }` on that individual call.
   - **Never wrap multi-file loops, `waitFor()`, or long `sleep()` calls inside `cua.withForeground(...)`.** Doing so traps the user's window focus for minutes until the block exits. Escalate **only the single OS-gated action** (e.g., 1 line such as a `Cmd+Shift+G` / `Ctrl+L` path jump or an inactive-blocked dropdown, ~0.3–1s) with `{ foreground: true }` so the user's active window restores immediately. The runtime only restores the physical cursor when actual HID mouse movement occurred, so keyboard/AX-only foreground calls never snap the user's mouse back.
3. **Prefer the Built-In Extension Bridge Over Remote Debugging**: When automating Chromium browsers inside the REPL, **always** use `await cua.getTab(...)` / `await cua.createBrowserTab(...)` via the **Computer Use REPL Bridge extension** (`"extension"` backend — zero approval prompt, preserves existing logins, `nativeMessaging` auto-pairing, automatic `CUA` tab grouping, automatic focus emulation for cross-origin iframes, and non-activating `allowTabPeek` inactive-tab screenshots). **Do NOT call external `chrome-devtools-mcp`, raw `127.0.0.1:9222`, or `chrome://inspect/#remote-debugging` (`DevToolsActivePort`)** unless the user explicitly asks, as those repeatedly trigger Chrome's "Allow remote debugging?" dialog. When `allowForeground: false` (`ERR_FOREGROUND_BLOCKED`), never try to raise windows — use the extension bridge / AX / UIA or call `cua.requestTakeover(reason)`.
   - **When the extension is NOT connected yet (new users)**: Gently suggest installing it **once per session** before/while falling back (never hard-block if the user prefers to continue without installing). Explain that clicking a link inside chat often opens an **embedded webview** where extensions cannot install (and **never** open the store URL in the host's built-in browser subagent). Instead:
     1. Ask if they want you to open the install page directly in their **external desktop Chromium browser** (Chrome/Edge/Brave/Arc/Whale/Vivaldi/Opera) — only call `await cua.openExtensionStore()` **after** they agree.
     2. Also present the store URL in a **plain copyable code block** (not only a clickable link) so they can copy-paste into Chrome: `https://chromewebstore.google.com/detail/computer-use-repl-bridge/lfgcjpbmjdmgaopajdlhkhfbhgkihdfk`.
     3. Tell them it auto-pairs right after clicking **Add to Chrome** with zero token copy-paste; once installed, confirm via `cua.getExtensionStatus()`.
4. **Parallel Multi-Agent Safety (`sessionId`)**: Multiple conversations/agents can run concurrently on separate browser tabs or separate native apps. Pass a unique `sessionId` argument to `js` / `js_reset` / `turn_ended` when working in parallel so JS variable bindings stay isolated.
5. **Unicode & Custom-IME Editors (Hancom HWP, Office, etc.)**: Direct `app.type(...)` uses background `setValue` (with `ref`) or full Unicode PID injection by default. For editors that ignore background key events, pass `{ paste: true }` (`await app.paste("Hello world")`), and only add `{ foreground: true }` to the single paste/key call if background paste does not take effect (clipboard is backed up and restored automatically).
6. **Batch Related Steps in One `js` Call**: Chain deterministic sub-steps (`find` -> `click` -> `waitFor` -> `type` -> `snapshot`) inside one `js` call because top-level variables persist across calls.
7. **Visual & OCR Hybrid Fallback**:
   - Call `await app.screenshot({ annotate: true })` for clean `"actionable"` Set-of-Mark boxes on clickable/input controls (or `annotate: "all"` for all elements).
   - Call `await app.ocr({ languages: ["ko-KR", "en-US"] })` to extract text and screen coordinates via Apple Vision OCR (macOS) or WinRT `Windows.Media.Ocr` (Windows).
8. **Menu Bar Shortcuts**: Prefer `await app.menu(["File", "Save"], { windowTitle })` or `await app.hotkey("ctrl+s")` (Windows) / `await app.hotkey("cmd+s")` (macOS) over visually hunting through top menus.
9. **Permission Checks**: On macOS, if an action fails with `ERR_NO_AX_PERMISSION` or `ERR_NO_SCREEN_PERMISSION`, run `await cua.checkPermissions({ prompt: true })` and guide the user to enable Accessibility / Screen Recording in System Settings. On Windows, UIA and screen capture work without TCC prompts (note that automating elevated Administrator apps requires an elevated host process).
10. **Manual Takeover**: Always call `await cua.requestTakeover(reason)` and wait for the user before proceeding through logins, 2FA, CAPTCHAs, password managers, or destructive/financial confirmations.
11. **Esc Cancel & Cleanup**: Pressing `Esc` during active execution immediately aborts the script. At turn end, call `turn_ended` (and the `Stop` hook automatically hides the overlay and releases the `Esc` monitor).
