# Computer Use REPL (`computer-use-repl`)

A standalone, zero-install-dependency **Persistent JavaScript REPL MCP plugin** for native desktop automation — built cleanly from scratch with platform-native backends for **macOS** (`native/macos/`) and **Windows** (`native/windows/`).

Designed as an Antigravity plugin and also usable with any standard `stdio` MCP client (Claude Code, Cursor, etc.).

## Platform Support

| Platform | Status | Native Backend |
| :--- | :--- | :--- |
| **macOS 13+ (Apple Silicon & Intel)** | ✅ Supported | `native/macos/` — `AXUIElement`, `CGEventPostToPid`, `ScreenCaptureKit`, Apple `Vision` OCR, `AppKit` Guardian overlay |
| **Windows 10/11 (x64 & ARM64)** | ✅ Supported | `native/windows/` — Windows UI Automation (UIA), Win32 `SendInput` / `PostMessage` (`KEYEVENTF_UNICODE`), `PrintWindow` (`PW_RENDERFULLCONTENT`), WinRT `Windows.Media.Ocr`, layered click-through Guardian overlay & `WH_KEYBOARD_LL` Esc cancel |

---

## Key Features

- **Persistent Async JS REPL MCP (`js`, `js_reset`, `turn_ended`)**: Instead of exposing 25+ fragmented click/type tools, a single `js` tool runs stateful `async/await` JavaScript (`acorn` AST persistence for top-level `let`/`const`/`function`) so agents can filter elements, loop, wait, and chain actions in one turn.
- **Progressive Documentation**: Calling an entry point (`await cua.getState()` or `let app = await cua.getApp("Notepad")` / `cua.getApp("Notes")`) returns OS-aware API docs plus live UI state — keeping system prompts compact.
- **Background-First Native Control (macOS & Windows)**:
  - **Accessibility / UI Automation Tree**: Reads UI trees (including Electron/Chromium apps) and performs background actions (`AXPress`/`AXSetValue` on macOS; UIA `Invoke`/`SetValue`/`Toggle`/`Select`/`Focus` on Windows) without stealing window focus.
  - **Strict Background Input (`{ background: "strict" }` / `{ postToPid: true }`)**: Delivers mouse, keyboard, and scroll events directly to the target process (`CGEventPostToPid` on macOS, `PostMessage`/`SendMessage` on Windows) without focusing the window or moving the physical cursor.
  - **Full Unicode & Clipboard-Safe Paste (`app.paste(text)` / `{ paste: true }`)**: Supports full Unicode/Hangul typing (`KEYEVENTF_UNICODE` on Windows, Unicode `CGEvent` on macOS), plus clipboard-preserving paste (`Ctrl+V` on Windows, `Cmd+V` on macOS) for custom-IME editors (Hancom Office HWP, Microsoft Office, etc.).
- **Background Window Capture + Clean Set-of-Mark**: Captures individual windows even when occluded (`ScreenCaptureKit` on macOS, `PrintWindow` `PW_RENDERFULLCONTENT` on Windows). `annotate: true` draws collision-avoided `@eN` boxes on clickable/input controls only.
- **Multilingual Built-in OCR**: Uses Apple `VNRecognizeTextRequest` on macOS and WinRT `Windows.Media.Ocr.OcrEngine` on Windows (`ko-KR`, `en-US`, configurable) to extract text and screen coordinates for canvas/custom UIs.
- **Agent Cursor Overlay & `Esc` Emergency Cancel**: Lightweight click-through overlay (`MacCuaGuardian.app` on macOS, `WinCuaGuardian.exe` on Windows) displays an active status pill, glides/pulses clicks, and listens for `Esc` **only** while an active turn is running — automatically cleaned up by `turn_ended` and the `Stop` hook.
- **Zero `npm install`, Zero Heavy SDK Friction**: Ships a single bundled ESM server (`scripts/cua-repl-server.mjs`) and automatically compiles native binaries on first run into your writable plugin data directory (`swiftc` on macOS; built-in Windows .NET Framework `csc.exe` or `dotnet` on Windows — no Visual Studio or Windows SDK required).
- **Browser Coordination (Optional)**: Supports Chrome/Edge/Brave CDP (`--remote-debugging-port=9222`) on both macOS and Windows, with zero-config AppleScript fallback on macOS and window-level fallback on Windows.

---

## Requirements

### macOS
- **macOS 13 (Ventura) or later** (Apple Silicon or Intel)
- **Node.js 18+**
- **Xcode Command Line Tools** (`swiftc`): install once with `xcode-select --install` if not already present

### Windows
- **Windows 10 or Windows 11**
- **Node.js 18+**
- **No extra SDK required**: automatically compiles `native/windows/*.cs` using Windows' built-in .NET Framework 4.x `csc.exe` (or falls back to `dotnet` SDK if present) and built-in `System32\WinMetadata` for WinRT OCR.

---

## Installation

### Antigravity (Recommended — One Command)

```bash
agy plugin install https://github.com/undermilli/computer-use-repl
```

Or install from a local clone:

```bash
git clone https://github.com/undermilli/computer-use-repl.git
agy plugin install ./computer-use-repl
```

### Other MCP Clients (Claude Code, Cursor, etc.)

Register `scripts/run-mcp.mjs` as a standard cross-platform `stdio` MCP server:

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
- For Korean/English WinRT OCR, Windows uses your installed OCR language packs (`Windows Settings → Time & language → Language & region`).

---

## Quick Usage Examples

Once installed, ask your agent naturally (e.g., *"Open Notepad and draft a memo"* or *"Inspect my Finder window"*). Under the hood, the agent drives the `js` REPL:

```javascript
// 1. Discover apps, windows, displays, and browser tabs
await cua.getState();

// 2. Attach to (or launch) a native app and get its UI tree
let app = await cua.getApp("Notepad"); // or "Notes" on macOS

// 3. Find and click elements in the background (UIA Invoke / AXPress first)
let btn = app.find({ role: "Button", title: /New|새 탭/ });
if (btn) await btn.click();

// 4. Capture a clean Set-of-Mark annotated window screenshot + OCR
await app.screenshot({ annotate: true });
const ocr = await app.ocr({ languages: ["ko-KR", "en-US"] });

// 5. Strict background input (never steals focus or moves physical cursor)
await app.scroll(0, -120, { background: "strict" });

// 6. Full Unicode typing or clipboard-preserving paste (Ctrl+V on Windows / Cmd+V on macOS)
await app.paste("안녕하세요, 자동 입력 테스트입니다.");
```

---

## Repository Structure

```text
computer-use-repl/
├── plugin.json                # Antigravity plugin manifest
├── mcp_config.json            # Cross-platform MCP stdio server definition
├── hooks.json                 # Cross-platform Stop & PreToolUse lifecycle hooks
├── skills/computer-use-repl/  # Agent skill instructions
├── rules/AGENTS.md            # Safety & workflow guardrails
├── scripts/                   # Cross-platform launchers, auto-builders & bundled MCP server
├── src/                       # Readable ESM source for the JS REPL & MCP server
└── native/
    ├── macos/                 # Swift native helper & AppKit Guardian overlay
    └── windows/               # C# UIA/Win32/WinRT native helper & layered Guardian overlay
```

## Development & Rebuilding the Bundle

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

---

## 한국어 요약

- **한 줄 설치**: `agy plugin install https://github.com/undermilli/computer-use-repl`
- **크로스플랫폼 지원**: 네이티브 OS 프레임워크로 처음부터 독립 구현한 영속 JS REPL 방식의 Computer Use MCP 플러그인입니다. **macOS 13+**(`AXUIElement`, `CGEventPostToPid`, `ScreenCaptureKit`, Apple Vision OCR)와 **Windows 10/11**(UI Automation, `SendInput`/`PostMessage`, `KEYEVENTF_UNICODE`, `PrintWindow`, WinRT OCR, 클릭 통과 오버레이)을 모두 지원합니다.
- **무설치 구조**: `npm install` 없이 단일 번들로 바로 동작하며, 첫 실행 시 macOS에서는 `swiftc`, Windows에서는 OS 내장 .NET Framework `csc.exe`(또는 `dotnet`)로 네이티브 바이너리를 자동 빌드·캐시합니다(별도 무거운 SDK 설치 불필요).
- **안전 장치**: 비밀번호 관리자 기본 차단, 보호 앱 해제 시 강제 확인 훅(`PreToolUse`), 활성 턴 한정 `Esc` 즉시 취소, `Stop` 훅 자동 정리, 한컴오피스 한글 등 커스텀 IME 편집기용 클립보드 보존 붙여넣기(`app.paste()`, Windows `Ctrl+V` / macOS `Cmd+V` 자동 분기) 내장.

## License

[MIT](./LICENSE) © Undermilli Inc.
