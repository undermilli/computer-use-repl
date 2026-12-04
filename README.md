# Computer Use REPL (`computer-use-repl`)

A standalone, zero-install-dependency **Persistent JavaScript REPL MCP plugin** for native desktop automation — built cleanly from scratch with platform-native backends (`native/macos/` today, `native/windows/` planned).

Designed as an Antigravity plugin and also usable with any standard `stdio` MCP client (Claude Code, Cursor, etc.).

## Platform Support

| Platform | Status | Native Backend |
| :--- | :--- | :--- |
| **macOS 13+ (Apple Silicon & Intel)** | ✅ Supported (`v1.0.0`) | `native/macos/` — `AXUIElement`, `CGEventPostToPid`, `ScreenCaptureKit`, Apple `Vision` OCR, `AppKit` Guardian overlay |
| **Windows 10/11** | 🚧 Planned | `native/windows/` — UI Automation (UIA), Win32 `SendInput` / `PostMessage`, `Windows.Graphics.Capture`, WinRT OCR |

---

## Key Features

- **Persistent Async JS REPL MCP (`js`, `js_reset`, `turn_ended`)**: Instead of exposing 25+ fragmented click/type tools, a single `js` tool runs stateful `async/await` JavaScript (`acorn` AST persistence for top-level `let`/`const`/`function`) so agents can filter elements, loop, wait, and chain actions in one turn.
- **Progressive Documentation**: Calling an entry point (`await cua.getState()` or `let app = await cua.getApp("Notes")`) returns context-specific API docs plus live UI state — keeping system prompts compact.
- **Background-First Native Control (macOS)**:
  - **Accessibility Tree (`AXUIElement`)**: Reads UI trees (including Electron/Chromium apps via `AXManualAccessibility`) and performs `AXPress` / `AXSetValue` / `AXMenuBar` actions without stealing window focus.
  - **Strict Background Input (`CGEventPostToPid`)**: Pass `{ background: "strict" }` or `{ postToPid: true }` to send mouse, keyboard, and scroll events directly to the target app PID without focusing the window or moving the physical cursor.
  - **Clipboard-Safe Paste (`app.paste(text)` / `{ paste: true }`)**: Preserves and restores the clipboard around `Cmd+V` for custom-IME editors (Hancom Office HWP, Microsoft Office, etc.) that ignore synthetic `keyCode=0` Unicode events.
- **Background Window Capture + Clean Set-of-Mark**: Uses `ScreenCaptureKit` (`SCContentFilter(desktopIndependentWindow:)`) inside a short-lived Swift helper (preventing long-lived ReplayKit CPU leaks) to capture individual windows even when occluded. `annotate: true` draws collision-avoided `@eN` boxes on clickable/input controls only.
- **Multilingual Vision OCR**: Built-in Apple `VNRecognizeTextRequest` (`ko-KR`, `en-US`, configurable) extracts text and screen coordinates for canvas/non-AX apps.
- **Agent Cursor Overlay & `Esc` Emergency Cancel**: Lightweight `LSUIElement` overlay app (`MacCuaGuardian.app`) displays an active status pill, glides/pulses clicks, and listens for `Esc` **only** while an active turn is running — automatically cleaned up by the `Stop` hook.
- **Zero `npm install`, Zero Prebuilt Binary Friction**: Ships a single bundled ESM server (`scripts/cua-repl-server.mjs`) and automatically compiles `native/macos/*.swift` on first run into your writable plugin data directory (`arm64` & `x86_64` compatible, no Gatekeeper quarantine warnings).

---

## Requirements (macOS)

- **macOS 13 (Ventura) or later** (Apple Silicon or Intel)
- **Node.js 18+** (automatically discovered across Homebrew, nvm, fnm, Volta, asdf, mise, and system paths)
- **Xcode Command Line Tools** (`swiftc`): install once with `xcode-select --install` if not already present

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

Register `scripts/run-mcp.sh` as a standard `stdio` MCP server:

```json
{
  "mcpServers": {
    "computer-use-repl": {
      "command": "/bin/sh",
      "args": ["/path/to/computer-use-repl/scripts/run-mcp.sh"]
    }
  }
}
```

---

## First-Time macOS Permissions

macOS requires two explicit TCC permissions for your host app (e.g., **Antigravity**, **Terminal**, or your IDE):

1. **System Settings → Privacy & Security → Accessibility** → Enable your host app
2. **System Settings → Privacy & Security → Screen & System Audio Recording** → Enable your host app

Quick open commands:
```bash
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
```

---

## Quick Usage Examples

Once installed, ask your agent naturally (e.g., *"Inspect my Finder window"* or *"Open Notes and draft a memo"*). Under the hood, the agent drives the `js` REPL:

```javascript
// 1. Discover apps, windows, displays, and browser tabs
await cua.getState();

// 2. Attach to a native app and get its Accessibility Tree
let app = await cua.getApp("Notes");

// 3. Find and click elements in the background (AXPress first)
let btn = app.find({ role: "AXButton", title: /New Note|새 메모/ });
await btn.click();

// 4. Capture a clean Set-of-Mark annotated window screenshot + Vision OCR
await app.screenshot({ annotate: true });
const ocr = await app.ocr({ languages: ["ko-KR", "en-US"] });

// 5. Strict background input via CGEventPostToPid (never steals focus)
await app.scroll(0, -120, { background: "strict" });

// 6. Custom-IME editors (e.g., Hancom HWP): clipboard-preserving paste
await app.paste("안녕하세요, 자동 입력 테스트입니다.");
```

---

## Repository Structure

```text
computer-use-repl/
├── plugin.json                # Antigravity plugin manifest
├── mcp_config.json            # MCP stdio server definition
├── hooks.json                 # Stop & PreToolUse lifecycle hooks
├── skills/computer-use-repl/  # Agent skill instructions
├── rules/AGENTS.md            # Safety & workflow guardrails
├── scripts/                   # Zero-install runtime wrappers & bundled MCP server
├── src/                       # Readable ESM source for the JS REPL & MCP server
└── native/
    └── macos/                 # Swift native helper & Guardian overlay (Windows planned in native/windows/)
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
- **특징**: 네이티브 OS 프레임워크로 처음부터 독립 구현한 영속 JS REPL 방식의 Computer Use MCP 플러그인입니다. 현재 **macOS 13+**를 완벽 지원하며, 추후 **Windows(`native/windows/`)** 백엔드를 추가할 수 있는 구조로 설계했습니다.
- **무설치 구조**: `npm install` 없이 단일 번들로 바로 동작하며, 첫 실행 시 로컬 `swiftc`로 macOS 네이티브 바이너리를 자동 빌드·캐시합니다(Apple Silicon/Intel 자동 대응, Gatekeeper 경고 없음).
- **안전 장치**: 비밀번호 관리자 기본 차단, 보호 앱 해제 시 강제 확인 훅(`PreToolUse`), 활성 턴 한정 `Esc` 즉시 취소, `Stop` 훅 자동 정리, 한컴오피스 한글 등 커스텀 IME 편집기용 클립보드 보존 붙여넣기(`app.paste()`) 내장.

## License

[MIT](./LICENSE) © Undermilli Inc.
