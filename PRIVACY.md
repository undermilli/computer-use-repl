# Privacy Policy — Computer Use REPL & Computer Use REPL Bridge

*Last updated: December 7, 2026*

**Undermilli Inc.** ("we", "our") builds **Computer Use REPL** (`computer-use-repl`) and the companion Chromium extension **Computer Use REPL Bridge**.

## 1. 100% Local Operation — Zero Remote Data Collection
- **No external servers**: Both the MCP plugin and the **Computer Use REPL Bridge** browser extension run strictly on your local computer.
- **Loopback-only bridge**: The extension communicates **exclusively** with `ws://127.0.0.1:<port>` (localhost, default port `19222`) using a user-configured 256-bit random token stored in `chrome.storage.local` on your device.
- **No analytics, telemetry, ads, or tracking**: We do not collect, transmit, sell, or share browsing history, cookies, page content, screenshots, personal information, credentials, or usage telemetry with Undermilli Inc. or any third party.

## 2. Browser Permissions & Why They Are Used
The **Computer Use REPL Bridge** extension requests only the permissions required to carry out its single purpose (connecting user-selected local browser tabs to the user's own local MCP automation server):

- **`tabs`**: List open tab titles/URLs, create background tabs, navigate, and close agent-managed tabs when instructed by the local MCP server.
- **`tabGroups`**: Automatically organize tabs created or attached by the local agent into a dedicated labeled tab group (e.g., `CUA`) so the user can clearly distinguish them from personal tabs.
- **`debugger`**: Relay Chrome DevTools Protocol (`chrome.debugger`) commands (`Input`, `Page`, `Runtime`) to automate background tabs—including cross-origin iframes and Unicode typing—without raising the browser window or stealing focus. Chrome displays its native debugging indicator bar whenever attached, and the user can click **Detach All** in the extension popup or **Cancel** on Chrome's bar at any time.
- **`storage`**: Store only local connection preferences (`port`, `token`, `groupTitle`, `groupColor`, and auto-grouping/enable toggles) in `chrome.storage.local`.
- **`alarms`**: Periodically verify and restore the localhost WebSocket connection after browser or MCP host restarts.

## 3. Data Storage & Retention
- All settings remain inside your browser's local storage (`chrome.storage.local`) and your local plugin data directory (`extension-token.txt`, `permissions.json`, temporary screenshots).
- Page contents or screenshots requested by your local AI agent are sent **only** over localhost to the local MCP client you run and govern.
- Uninstalling the extension removes all extension-stored settings immediately.

## 4. Security
- Loopback binding is restricted to `127.0.0.1`.
- Non-extension web page origins (`http://`, `https://`) are rejected with HTTP `403`.
- Token authentication uses constant-time comparison (`crypto.timingSafeEqual`).
- Restricted internal browser pages (`chrome://`, `edge://`, `chrome-extension://`, `about:`) are blocked from debugger attachment.

## 5. Contact
For privacy questions or security reports:
- **Email**: iam@undermilli.com
- **Issues**: https://github.com/undermilli/computer-use-repl/issues
- **Organization**: Undermilli Inc. (https://undermilli.com)
