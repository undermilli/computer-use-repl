# Computer Use REPL Rules

- Prefer direct CLIs, APIs, file tools, and built-in browser tools before falling back to GUI automation.
- When operating native desktop apps via `cua-repl`, load the `computer-use-repl` skill first and begin with a single progressive-documentation entry point (`await cua.getState()` or `let app = await cua.getApp(...)`).
- Always call `await cua.requestTakeover(reason)` and ask the user before proceeding through authentication, 2FA, CAPTCHAs, password managers, or destructive/financial confirmations.
