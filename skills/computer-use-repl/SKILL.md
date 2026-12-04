---
name: computer-use-repl
description: Control native desktop applications (and optionally coordinate browser tabs) using a persistent JavaScript REPL MCP server (Accessibility Tree, background PID input, window capture, Vision OCR, agent cursor overlay & Esc cancel). Currently supports macOS 13+ with Windows support planned. Use when a task requires operating native GUI apps where no direct CLI, API, or connector exists.
license: MIT
compatibility: macOS 13+ with Xcode Command Line Tools (swiftc) and Node.js 18+ (Windows planned)
---

# Computer Use REPL (`computer-use-repl`)

This skill drives native desktop GUI applications through a persistent JavaScript REPL MCP server (`js`, `js_reset`, `turn_ended`). On macOS it is backed by Apple's official Accessibility, CoreGraphics (`CGEventPostToPid`), ScreenCaptureKit, and Vision frameworks.

## Tool Preference Order

1. Prefer purpose-built CLIs, APIs, MCP connectors, or file tools first.
2. For pure web browsing workflows, prefer the host's built-in browser tool when available.
3. Use `cua-repl` (`js`, `js_reset`, `turn_ended`) when controlling native desktop applications or coordinating native apps together with browser tabs.

## First Call Rule (Progressive Documentation)

On the **first** call to `js` (or after `js_reset`), run **exactly one** entry point statement so the runtime prints its API documentation and initial state:

- Inventory running apps, windows, displays, and browser tabs:
  ```javascript
  await cua.getState();
  ```
- Attach to (or launch) a specific native app:
  ```javascript
  let app = await cua.getApp("Notes");
  ```
- Coordinate a browser tab inside the same REPL:
  ```javascript
  let tab = await cua.getTab({ url: "example.com" });
  ```

## Recommended Operating Pattern

1. **Background Accessibility & `postToPid` First**: Use `await app.snapshot()` and `app.find(...)` to get `@eN` refs, then call `await app.click("@e12")` or `await app.type("hello", { ref: "@e5" })`. Pass `{ background: "strict" }` or `{ postToPid: true }` to inject mouse/keyboard/scroll events directly into the target PID via `CGEventPostToPid` without stealing window focus or moving the physical mouse cursor.
2. **Custom-IME Editors (Hancom HWP, Office, etc.)**: For editors that ignore synthetic Unicode key events (`keyCode=0`), use `await app.paste("텍스트")` or `await app.type("텍스트", { paste: true })`, which backs up and restores the clipboard around `Cmd+V`.
3. **Batch Related Steps in One `js` Call**: Chain deterministic sub-steps (`find` -> `click` -> `waitFor` -> `type` -> `snapshot`) inside one `js` call because top-level variables persist across calls.
4. **Visual & OCR Hybrid Fallback**:
   - Call `await app.screenshot({ annotate: true })` for clean `"actionable"` Set-of-Mark boxes on clickable/input controls (or `annotate: "all"` for all elements).
   - Call `await app.ocr({ languages: ["ko-KR", "en-US"] })` to extract text and screen coordinates via Apple Vision OCR.
5. **Menu Bar Shortcuts**: Prefer `await app.menu(["File", "Save"])` or `await app.hotkey("cmd+s")` over visually hunting through top menus.
6. **Permission Checks**: If an action fails with `ERR_NO_AX_PERMISSION` or `ERR_NO_SCREEN_PERMISSION`, run `await cua.checkPermissions({ prompt: true })` and guide the user to enable Accessibility / Screen Recording in macOS System Settings.
7. **Manual Takeover**: Always call `await cua.requestTakeover(reason)` and wait for the user before proceeding through logins, 2FA, CAPTCHAs, password managers, or destructive/financial confirmations.
8. **Esc Cancel & Cleanup**: Pressing `Esc` during active execution immediately aborts the script. At turn end, the `Stop` hook automatically hides the overlay and releases the `Esc` monitor.
