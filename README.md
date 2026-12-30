# Computer Use REPL (`computer-use-repl`)

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Computer%20Use%20REPL%20Bridge-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/computer-use-repl-bridge/lfgcjpbmjdmgaopajdlhkhfbhgkihdfk)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

A standalone, zero-install-dependency **Persistent JavaScript REPL MCP plugin** for native desktop automation on **macOS** (`native/macos/`) and **Windows** (`native/windows/`), built cleanly on native OS frameworks (with opt-out macOS SkyLight background input and automatic public-API fallback).

Designed for Antigravity (local desktop App, CLI, and IDE) and also usable with any standard `stdio` MCP client.

## What this plugin includes

- **Local MCP server (`cua-repl`)**: Persistent async JavaScript REPL (`js`, `js_reset`, `turn_ended`) with progressive documentation and OS-native backends (`MacCuaHelper` + `MacCuaGuardian.app` on macOS; `WinCuaHelper.exe` + `WinCuaGuardian.exe` on Windows).
- **Agent Skill (`computer-use-repl`)**: On-demand skill instructions guiding single-entry-point discovery, background Accessibility/UIA automation, Set-of-Mark screenshots, OCR fallback, CLI/API preference, and manual takeover for authentication, 2FA, CAPTCHAs, password managers, or sensitive confirmations.
- **Lifecycle Hooks (`Stop` & `PreToolUse`)**: Automatically hides the cursor overlay and releases the global `Esc` abort hook at the end of every turn, and prompts for explicit confirmation before modifying the protected-app allowlist.

## Platform Support

| Platform | Status | Native Backend |
| :--- | :--- | :--- |
| **macOS 13+ (Apple Silicon & Intel)** | Supported | `native/macos/` — `AXUIElement`, SkyLight `SLEventPostToPid` (focus-without-raise) / `CGEventPostToPid`, `ScreenCaptureKit` (PNG/JPEG), Apple `Vision` OCR, `AppKit` Guardian overlay |
| **Windows 10/11 (x64 & ARM64)** | Supported | `native/windows/` — Windows UI Automation (UIA) + coordinate-to-UIA `Invoke` (Win32/WPF/UWP/WinUI 3, occluded & unoccluded), Win32 `#32770` dialog control (`EnumChildWindows`/`WM_COMMAND`/`WM_SETTEXT`), `SendInput` / `PostMessage` (`KEYEVENTF_UNICODE`), `PrintWindow` (PNG/JPEG), WinRT `Windows.Media.Ocr`, layered click-through Guardian overlay & `WH_KEYBOARD_LL` Esc cancel |

> **Scope & Boundaries**: Runs **100% locally** on your macOS or Windows workstation (not intended for headless cloud Remote Agents). Password managers (`1Password`, `Keychain Access`, `Bitwarden`) are blocked by default in `permissions.json`.

---

## Key Features

- **Persistent Async JS REPL (`js`, `js_reset`, `turn_ended`)**: Instead of exposing 25+ fragmented click/type tools, a single `js` tool executes stateful `async/await` JavaScript (`acorn` AST persistence for top-level `let`/`const`/`function`) so agents can filter elements, loop, wait, and chain actions in one turn.
- **Progressive Documentation**: Calling an entry point (`await cua.getState()` or `let app = await cua.getApp("Notepad")` / `cua.getApp("Notes")`) returns OS-aware API docs plus live UI state — keeping system prompts compact.
- **Background-First Native Control (macOS & Windows)**:
  - **Accessibility / UI Automation Tree**: Reads UI trees (including Electron/Chromium apps) and performs background actions (`AXPress`/`AXSetValue` on macOS; UIA `Invoke`/`SetValue`/`Toggle`/`Select`/`Focus` on Windows) without stealing window focus.
  - **Strict Background Input by Default (Zero-Raise on macOS & Windows)**:
    - **macOS (`skylight-bg`)**: Uses SkyLight focus-without-raise (`SLPSPostEventRecordTo`) + window-stamped `SLEventPostToPid` (with Chromium/Electron off-screen primer clicks) so AppKit, Catalyst, Electron, and Chromium windows accept background clicks, typing, and hotkeys without raising windows, switching Spaces, or moving the user's cursor. Automatically falls back to public `CGEventPostToPid` when unavailable or disabled via `CUA_REPL_SKYLIGHT_BG=0`.
    - **Windows (`uia-point-bg` + `PostMessage`)**: Works on **all Windows editions (Home, Pro, Enterprise)** with no admin rights required — automatically resolves background left-click coordinates to native UIA `Invoke` / `Toggle` / `Select` / `ExpandCollapse` (including occluded windows and WinUI 3 / XAML Islands) before falling back to child-targeted `PostMessage`/`SendMessageTimeout` (disable via `CUA_REPL_WIN_UIA_POINT_CLICK=0` or per-call `{ ax: false }` / `{ uiaPoint: false }`).
    - Use non-activating `app.selectWindow({ windowTitle })` and `app.menu(path, { windowTitle })` for multi-window apps. Even inside `cua.withForeground(...)`, element `click()`/`setValue()` still prefer direct AX/UIA actions (0px cursor movement), and the physical cursor is restored only when actual HID mouse movement occurred (configurable via `cua.setMode(...)`, `cua.withForeground(...)`, or `CUA_REPL_DEFAULT_BACKGROUND` / `CUA_REPL_RESTORE_FOCUS` / `CUA_REPL_RESTORE_CURSOR`).
  - **OS File Dialog / Save Sheet Auto-Detection & Reliable Dismissal (`getNativeDialog` / `handleFileDialog`)**: `tab.click()`, `tab.screenshot()`, `app.menu()`, and `app.snapshot()` automatically detect OS Save/Open modal sheets invisible to browser screenshots (macOS `AXSheet` / `openAndSavePanelService` XPC, Windows `#32770` including cross-process Chrome dialogs) and report `nativeDialog`. `app.handleFileDialog(...)` / `tab.handleFileDialog(...)` handles filename entry, folder navigation, overwrite prompts (`confirmOverwrite`), and verifies `closed: true` in the background (using Win32 `EnumChildWindows`/`WM_COMMAND`/`WM_SETTEXT` on Windows `#32770` and `AXPress` → SkyLight → single foreground fallback on macOS).
  - **Full Unicode & Clipboard-Safe Paste (`app.paste(text)` / `{ paste: true }`)**: Supports full Unicode/CJK typing (`KEYEVENTF_UNICODE` on Windows, Unicode `CGEvent` on macOS), plus clipboard-preserving paste (`Ctrl+V` on Windows, `Cmd+V` on macOS) for custom-IME editors (such as Hancom Office HWP or Microsoft Office).
- **Background Window Capture (PNG & JPEG) + Clean Set-of-Mark**: Captures individual windows even when occluded (`ScreenCaptureKit` on macOS, `PrintWindow` `PW_RENDERFULLCONTENT` on Windows) with optional native JPEG output (`format: "jpeg"`, `quality`). `annotate: true` draws collision-avoided `@eN` boxes on clickable/input controls only.
- **Multilingual Built-in OCR**: Uses Apple `VNRecognizeTextRequest` on macOS and WinRT `Windows.Media.Ocr.OcrEngine` on Windows (`en-US`, `ko-KR`, configurable) to extract text and screen coordinates for canvas/custom UIs.
- **Optional Fast Visual Grounding (Jev · Opt-In, macOS & Windows)**: Works **100% locally with zero API keys by default**. Power users who optionally configure a [TypeSafe AI](https://typesafe.ai) Jev API key unlock `app.locateVisual` / `tab.locateVisual`, `app.clickVisual` / `tab.clickVisual`, and `app.waitForVisual` / `tab.waitForVisual` (~350ms batched visual targeting and state checks inside a single `js` turn on both native apps and canvas/remote-desktop browser tabs, with automatic `confidence >= 0.55` safety cutoff to reduce misclicks). Configure identically on macOS and Windows via environment variable (`TYPESAFE_API_KEY` / `CUA_REPL_JEV_API_KEY`), the Chrome extension popup button, or the authenticated localhost settings page (`cua.getSettingsUrl()` / `cua.openSettings()`).
- **Agent Cursor Overlay (Z-Order Sandwiched) & `Esc` Emergency Cancel**: The top status pill (`MacCuaGuardian.app` on macOS, `WinCuaGuardian.exe` on Windows) listens for `Esc` **only** while an active turn is running and auto-cleans via `turn_ended` and the `Stop` hook. The click-through agent cursor is placed **directly above the target window (behind the user's active window)** — hidden when the target is minimized or on another Space, and auto-hidden after 2.5s of cursor idle (set `CUA_REPL_NO_CURSOR=1` to hide the cursor while keeping the banner & `Esc` cancel).
- **Zero `npm install`, Zero Heavy SDK Friction**: Ships a single bundled ESM server (`scripts/cua-repl-server.mjs`) and compiles native binaries automatically on first run into your writable plugin data directory (`swiftc` on macOS; built-in Windows .NET Framework `csc.exe` or `dotnet` on Windows — no Visual Studio or Windows SDK required).
- **Zero-Focus Browser Coordination (Tab-Group Extension + CDP)**: Ships a companion MV3 Chromium extension ([**Chrome Web Store**](https://chromewebstore.google.com/detail/computer-use-repl-bridge/lfgcjpbmjdmgaopajdlhkhfbhgkihdfk) / `extension/`, compatible with Chrome, Edge, Brave, Arc, Whale, Vivaldi, and Opera on macOS & Windows) that connects over an authenticated localhost WebSocket (`127.0.0.1:19222`) with zero-copy `nativeMessaging` auto-pairing, keeps **all existing logins** with **zero remote-debugging approval popups**, automatically organizes agent tabs into a labeled tab group (`CUA`), enables automatic focus emulation for cross-origin iframes, supports non-activating `allowTabPeek` screenshots on inactive tabs, and exposes `tab.click`, `tab.type` (clipboard-free `Input.insertText`), `tab.scroll`, `tab.press`, `tab.eval`, and `tab.screenshot` with concurrent multi-tab support. Also supports `--remote-debugging-port=9222/9223`, `DevToolsActivePort`, macOS AppleScript (including Safari), and Windows window-level fallbacks.
- **Hard Foreground Lock, Non-Blocking Update Check & Parallel Sessions**: Set `CUA_REPL_ALLOW_FOREGROUND=0` (or `cua.setMode({ allowForeground: false })`) to block any window-raising call with `ERR_FOREGROUND_BLOCKED` (set `CUA_REPL_ASK_FOREGROUND=1` to also gate inline `allowForeground: true` via `PreToolUse`). `cua.getState()` also runs a zero-latency, 24h-cached check against GitHub Releases and surfaces a one-line upgrade hint when a newer release is published (set `CUA_REPL_NO_UPDATE_CHECK=1` to opt out). Supports isolated `AsyncLocalStorage` output buffers, optional per-agent `sessionId` REPL contexts, serialized clipboard locks for `paste()`, and self-activation focus-restore guards across PID input, AX/UIA actions, menu invocations (including Save/Open sheets), and background `launch`/`open`.

---

## Requirements

### macOS
- **macOS 13 (Ventura) or later** (Apple Silicon or Intel)
- **Node.js 18+**
- **Xcode Command Line Tools** (`swiftc`): install once with `xcode-select --install` if not already present

### Windows
- **Windows 10 or Windows 11**
- **Node.js 18+**
- **No extra SDK required**: compiles `native/windows/*.cs` automatically using Windows' built-in .NET Framework 4.x `csc.exe` (or falls back to `dotnet` SDK if present) and built-in `System32\WinMetadata` for WinRT OCR.

---

## Installation

### Antigravity CLI

```bash
agy plugin install https://github.com/undermilli/computer-use-repl
```

Or install from a local clone:

```bash
git clone https://github.com/undermilli/computer-use-repl.git
agy plugin install ./computer-use-repl
```

### Any Standard MCP Client

Register `scripts/run-mcp.mjs` as a cross-platform `stdio` MCP server:

```json
{
  "mcpServers": {
    "computer-use-repl": {
      "command": "node",
      "args": ["/path/to/computer-use-repl/scripts/run-mcp.mjs"]
    }
  }
}
```

### Optional: Companion Browser Extension (Chrome / Edge / Brave / Arc / Whale)

For unattended, zero-prompt background tab control **using your existing browser logins** with automatic tab grouping (`CUA`):

- **Chrome Web Store (recommended — 1-click install, zero copy-paste)**: Install [**Computer Use REPL Bridge**](https://chromewebstore.google.com/detail/computer-use-repl-bridge/lfgcjpbmjdmgaopajdlhkhfbhgkihdfk) (ID: `lfgcjpbmjdmgaopajdlhkhfbhgkihdfk`, works on Chrome, Edge, Brave, Arc, Whale, Vivaldi, and Opera) in your **external desktop Chromium browser** *(or ask your agent to open it directly via `await cua.openExtensionStore()`)*. On first startup, the local MCP server automatically registers the `com.undermilli.computer_use_repl` Native Messaging host for installed Chromium browsers, so the extension pairs automatically right after install with no token copy-paste.
- **Unpacked / Developer Mode**:
  1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`, etc.) and enable **Developer mode**.
  2. Click **Load unpacked** and select the `extension/` folder inside this plugin.
  3. Either run `cua.registerExtensionId("<32-char-id>")` (or set `CUA_REPL_EXTENSION_IDS`) and click **Auto-pair** in the popup, **or** paste the 64-character token from `extension-token.txt` (`0600`) in your plugin data directory and click **Save & Connect**.

Set `CUA_REPL_EXT_PORT` (default `19222`, or `0` to disable the localhost bridge), `CUA_REPL_DISABLE_NATIVE_HOST=1` to skip Native Messaging host registration, and `CUA_REPL_CDP_ACTIVE_PORT=0` to suppress Chrome's `chrome://inspect/#remote-debugging` prompt.

### Optional: Fast Visual Grounding via TypeSafe AI Jev (macOS & Windows)

Computer Use REPL runs **100% locally and free** out of the box using native OS Accessibility/UIA trees, DOM snapshots, screenshots, and local OCR — **no API key is required**.

If you automate apps with sparse accessibility trees (custom canvases, image buttons, legacy/Korean editors) and want sub-second visual targeting without multi-turn LLM screenshot round-trips, you can optionally enable **TypeSafe AI Jev** (`jev-preview` / `jev-1.16.0` `box` & `choice`):

- **Option A — Local Settings UI (macOS & Windows, recommended for non-CLI users)**: Ask your agent to run `cua.getSettingsUrl()` (or `await cua.openSettings()`). It opens a token-protected localhost page on `127.0.0.1:19222/settings` where you can paste your key, click **Test Connection**, and **Save** into your local plugin data directory (`~/.computer-use-repl/jev.json` on macOS, `%USERPROFILE%\.computer-use-repl\jev.json` on Windows, mode `0600`). Takes effect immediately with no restart, and **never puts your API key into chat history**.
- **Option B — Environment Variable (macOS & Windows)**: Export `TYPESAFE_API_KEY` (or `CUA_REPL_JEV_API_KEY`) in your shell/system environment (optional overrides: `CUA_REPL_JEV_MODEL`, `CUA_REPL_JEV_MIN_CONFIDENCE`, `CUA_REPL_JEV_ENDPOINT`).
- **Safety & Privacy**: Screenshots are **never** sent externally unless you explicitly call `app.locateVisual()` / `tab.locateVisual()`, `app.clickVisual()` / `tab.clickVisual()`, or `app.waitForVisual()` / `tab.waitForVisual()`. `clickVisual()` refuses to click whenever `confidence < 0.55` (configurable) so your agent falls back cleanly to `screenshot()`.

---

## First-Time OS Permissions

### macOS
macOS requires two explicit TCC permissions for your host app (e.g., **Antigravity**, **Terminal**, or your IDE):

1. **System Settings → Privacy & Security → Accessibility** → Enable your host app
2. **System Settings → Privacy & Security → Screen & System Audio Recording** → Enable your host app

Quick open commands:
```bash
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
```

### Windows
- UI Automation, `PrintWindow`, and WinRT OCR work out of the box with no extra permission prompts.
- To automate elevated (Administrator) windows, Windows UIPI requires running the host app elevated as well.
- For multilingual WinRT OCR, Windows uses your installed OCR language packs (**Windows Settings → Time & language → Language & region**).
- **Updating on Windows**: Because Windows locks files held by a running Node MCP process (`rename: Access is denied`), temporarily disable the plugin in Antigravity before running `agy plugin install` to upgrade from a local path, then re-enable it.

---

## Quick Usage Examples

Once installed, ask your agent naturally (e.g., *"Open Notepad and draft a memo"* or *"Inspect my Finder window"*). Under the hood, the agent drives the `js` REPL:

```javascript
// 1. Discover apps, windows, displays, and browser tabs
await cua.getState();

// 2. Attach to (or launch) a native app and get its UI tree
let app = await cua.getApp("Notepad"); // or "Notes" on macOS

// 3. Find and click elements in the background (UIA Invoke / AXPress first)
let btn = app.find({ role: "Button", title: /New/i });
if (btn) await btn.click();

// 4. Capture a clean Set-of-Mark annotated window screenshot + OCR
await app.screenshot({ annotate: true });
const ocr = await app.ocr({ languages: ["en-US", "ko-KR"] });

// 5. Optional: Fast visual grounding when Jev is configured (macOS & Windows)
// const loc = await app.locateVisual({ save: "Save button", close: "Close icon" });
// await app.clickVisual("Save button"); // aborts safely if confidence < 0.55
// await app.waitForVisual("Saved confirmation toast is visible");

// 6. Handle OS Save/Open file dialogs & sheets reliably (Chrome downloads, Notepad, HWP, Office)
// const dlg = await app.getNativeDialog();
// if (dlg.open) await app.handleFileDialog({ action: "save", filename: "report.pdf" });

// 7. Strict background input is the default (macOS SkyLight / Windows UIA Point-to-Invoke & PostMessage)
await app.scroll(0, -120);

// 8. Explicit foreground escalation (only when an app ignores background input) auto-restores previous window & cursor
await cua.withForeground(async () => {
  await app.paste("Hello from Computer Use REPL.");
});
```

---

## Repository Structure

```text
computer-use-repl/
├── plugin.json                # Antigravity plugin manifest
├── mcp_config.json            # Cross-platform MCP stdio server definition
├── hooks.json                 # Cross-platform Stop & PreToolUse lifecycle hooks
├── skills/computer-use-repl/  # On-demand agent skill instructions & safety guardrails
├── scripts/                   # Cross-platform launchers, auto-builders & bundled MCP server
├── extension/                 # Companion MV3 Chromium extension (tab groups + chrome.debugger bridge)
├── src/                       # Readable ESM source for the JS REPL & MCP server
└── native/
    ├── macos/                 # Swift native helper & AppKit Guardian overlay
    └── windows/               # C# UIA/Win32/WinRT native helper & layered Guardian overlay
```

## Development & Validation

The compiled bundle `scripts/cua-repl-server.mjs` is checked in so end users never need `npm install`. If you edit files in `src/`:

```bash
cd src
npm install
npm run build
```

Validate the plugin locally:

```bash
agy plugin validate --strict .
```

## Links

- [Chrome Web Store — Computer Use REPL Bridge](https://chromewebstore.google.com/detail/computer-use-repl-bridge/lfgcjpbmjdmgaopajdlhkhfbhgkihdfk)
- [Privacy Policy](./PRIVACY.md)
- [Security & Privacy Policy](./SECURITY.md)
- [Issues & Support](https://github.com/undermilli/computer-use-repl/issues)
- [MIT License](./LICENSE)

## License

[MIT](./LICENSE) © 2026 Undermilli Inc.
