# Security & Privacy Policy

`computer-use-repl` operates **100% locally** using official OS frameworks:
- **macOS**: `AXUIElement`, `CoreGraphics`, `ScreenCaptureKit`, `Vision`, `AppKit`
- **Windows**: Windows UI Automation (`UIAutomationClient`), Win32 `SendInput` / `PostMessage` / `PrintWindow`, WinRT `Windows.Media.Ocr`, `System.Windows.Forms`

No telemetry, screenshots, or UI trees are transmitted to any third-party service by this plugin.

## Built-in Safety Guardrails

1. **Protected App Denylist**: Password managers (`1Password`, `Keychain Access`, `Bitwarden`, `KeePass`, `KeePassXC`) are blocked by default in `permissions.json` inside your plugin data directory.
2. **PreToolUse Confirmation Gate**: Any script attempting to call `cua.permissions.allow(...)` or `cua.permissions.reset()` triggers a mandatory `force_ask` confirmation prompt.
3. **Instant `Esc` Emergency Abort**: Whenever an agent turn is actively driving your computer, pressing `Esc` immediately aborts the running script and hides the overlay. The global `Esc` monitor is active **only** during active CUA turns and is automatically released by `turn_ended` and the `Stop` lifecycle hook.
4. **Isolated Local Guardian IPC**: On macOS, Guardian listens on a mode-`0600` Unix domain socket inside the plugin state directory; on Windows, Guardian binds exclusively to `127.0.0.1` with a per-session random authentication token stored inside the isolated state directory.
5. **Manual Takeover**: Agents are instructed to call `await cua.requestTakeover(reason)` and pause for logins, 2FA, CAPTCHAs, and destructive/financial confirmations.
6. **Local Audit Log**: Every action is logged locally to `history.jsonl` (mode `0600` on POSIX) in the plugin data directory.

## Reporting a Vulnerability

Please open a private security advisory or issue on GitHub rather than posting exploit details publicly.
