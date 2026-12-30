# Privacy Policy — Computer Use REPL & Computer Use REPL Bridge

*Last updated: December 30, 2026*

**Undermilli Inc.** ("we", "our") builds **Computer Use REPL** (`computer-use-repl`) and the companion Chromium extension **Computer Use REPL Bridge**.

## 1. 100% Local Operation — Zero Remote Data Collection
- **No external servers**: Both the MCP plugin and the **Computer Use REPL Bridge** browser extension run strictly on your local computer.
- **Loopback-only bridge & auto-pairing**: The extension communicates **exclusively** on your device: first via Chrome Native Messaging (`com.undermilli.computer_use_repl`) to retrieve your local bridge port and 256-bit random token with zero copy-paste, and then over `ws://127.0.0.1:<port>` (localhost, default port `19222`). Manual token paste remains available as an offline fallback.
- **No analytics, telemetry, ads, or tracking**: We do not collect, transmit, sell, or share browsing history, cookies, page content, screenshots, personal information, credentials, or usage telemetry with Undermilli Inc. or any third party.
- **Optional opt-in visual grounding (Jev)**: Users may optionally configure their own [TypeSafe AI](https://typesafe.ai) API key (via environment variable or the token-protected localhost settings page stored in `jev.json` mode `0600`). When—and only when—a user configures a key and explicitly invokes `locateVisual`, `clickVisual`, or `waitForVisual`, the requested window screenshot is sent directly from the user's machine to the user-configured Jev endpoint (default `https://api.typesafe.ai/v1/systemone`). Without a key, no screenshot ever leaves the device.
- **Lightweight release update check (opt-out)**: At most once every 24 hours after a successful check (or hourly after a failed check), and whenever `cua.checkForUpdates()` is explicitly called, the local MCP server sends an unauthenticated `GET` request to `https://api.github.com/repos/undermilli/computer-use-repl/releases/latest` (cached locally in `update-check.json`, mode `0600`). It includes only standard HTTP headers and a `User-Agent` containing the plugin version—no user identifiers, browsing data, or screenshots are sent (as with any HTTPS request, GitHub can see the request IP address). Set `CUA_REPL_NO_UPDATE_CHECK=1` to disable this check completely.

## 2. Browser Permissions & Why They Are Used
The **Computer Use REPL Bridge** extension requests only the permissions required to carry out its single purpose (connecting user-selected local browser tabs to the user's own local MCP automation server):

- **`tabs`**: List open tab titles/URLs, create background tabs, navigate, and close agent-managed tabs when instructed by the local MCP server.
- **`tabGroups`**: Automatically organize tabs created or attached by the local agent into a dedicated labeled tab group (e.g., `CUA`) so the user can clearly distinguish them from personal tabs.
- **`debugger`**: Relay Chrome DevTools Protocol (`chrome.debugger`) commands (`Input`, `Page`, `Runtime`) to automate background tabs—including cross-origin iframes and Unicode typing—without raising the browser window or stealing focus. Chrome displays its native debugging indicator bar whenever attached, and the user can click **Detach All** in the extension popup or **Cancel** on Chrome's bar at any time.
- **`storage`**: Store only local connection preferences (`port`, `token`, `groupTitle`, `groupColor`, and auto-grouping/enable toggles) in `chrome.storage.local`.
- **`alarms`**: Periodically verify and restore the localhost WebSocket connection after browser or MCP host restarts.
- **`nativeMessaging`**: Perform a short-lived local query (`com.undermilli.computer_use_repl`) restricted by Chromium's `allowed_origins` extension ID check to retrieve only the local loopback port (`127.0.0.1`) and locally generated shared token so users do not need to manually copy and paste tokens. No browsing data or user data leaves the device.

## 3. Data Storage & Retention
- All settings remain inside your browser's local storage (`chrome.storage.local`) and your local plugin data directory (`extension-token.txt`, `permissions.json`, temporary screenshots).
- Page contents or screenshots requested by your local AI agent are sent **only** over localhost to the local MCP client you run and govern.
- Uninstalling the extension removes all extension-stored settings immediately.

## 4. Security
- Loopback binding is restricted to `127.0.0.1`.
- Native messaging host manifests enforce explicit `allowed_origins` restricted to verified extension IDs.
- Non-extension web page origins (`http://`, `https://`) are rejected with HTTP `403`.
- Token authentication uses constant-time comparison (`crypto.timingSafeEqual`).
- Restricted internal browser pages (`chrome://`, `edge://`, `chrome-extension://`, `about:`) are blocked from debugger attachment.

## 5. Contact
For privacy questions or security reports:
- **Email**: iam@undermilli.com
- **Issues**: https://github.com/undermilli/computer-use-repl/issues
- **Organization**: Undermilli Inc. (https://undermilli.com)
