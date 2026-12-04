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

1. **Background Accessibility / UIA & `postToPid` First**: Use `await app.snapshot()` and `app.find(...)` to get `@eN` refs, then call `await app.click("@e12")` or `await app.type("hello", { ref: "@e5" })`. Pass `{ background: "strict" }` or `{ postToPid: true }` to inject mouse/keyboard/scroll events directly into the target PID (`CGEventPostToPid` on macOS, `PostMessage`/`SendMessage` on Windows) without stealing window focus or moving the physical mouse cursor.
2. **Unicode & Custom-IME Editors (Hancom HWP, Office, etc.)**: Direct `app.type(...)` uses full Unicode injection (`KEYEVENTF_UNICODE` on Windows, Unicode `CGEvent` on macOS). For editors that ignore synthetic Unicode key events, use `await app.paste("Hello world")` or `await app.type("Hello world", { paste: true })`, which backs up and restores the clipboard around `Ctrl+V` (Windows) or `Cmd+V` (macOS).
3. **Batch Related Steps in One `js` Call**: Chain deterministic sub-steps (`find` -> `click` -> `waitFor` -> `type` -> `snapshot`) inside one `js` call because top-level variables persist across calls.
4. **Visual & OCR Hybrid Fallback**:
   - Call `await app.screenshot({ annotate: true })` for clean `"actionable"` Set-of-Mark boxes on clickable/input controls (or `annotate: "all"` for all elements).
   - Call `await app.ocr({ languages: ["ko-KR", "en-US"] })` to extract text and screen coordinates via Apple Vision OCR (macOS) or WinRT `Windows.Media.Ocr` (Windows).
5. **Menu Bar Shortcuts**: Prefer `await app.menu(["File", "Save"])` or `await app.hotkey("ctrl+s")` (Windows) / `await app.hotkey("cmd+s")` (macOS) over visually hunting through top menus.
6. **Permission Checks**: On macOS, if an action fails with `ERR_NO_AX_PERMISSION` or `ERR_NO_SCREEN_PERMISSION`, run `await cua.checkPermissions({ prompt: true })` and guide the user to enable Accessibility / Screen Recording in System Settings. On Windows, UIA and screen capture work without TCC prompts (note that automating elevated Administrator apps requires an elevated host process).
7. **Manual Takeover**: Always call `await cua.requestTakeover(reason)` and wait for the user before proceeding through logins, 2FA, CAPTCHAs, password managers, or destructive/financial confirmations.
8. **Esc Cancel & Cleanup**: Pressing `Esc` during active execution immediately aborts the script. At turn end, call `turn_ended` (and the `Stop` hook automatically hides the overlay and releases the `Esc` monitor).
