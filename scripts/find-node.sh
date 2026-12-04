#!/bin/sh
# Resolve Node.js (>= 18) across GUI macOS environments (Homebrew, nvm, fnm, volta, asdf, system)
set -eu

if [ -n "${MAC_CUA_NODE_BIN:-}" ] && [ -x "$MAC_CUA_NODE_BIN" ]; then
  printf '%s\n' "$MAC_CUA_NODE_BIN"
  exit 0
fi

for candidate in \
  "$(command -v node 2>/dev/null || true)" \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$HOME/.volta/bin/node" \
  "$HOME/.asdf/shims/node" \
  "$HOME/.local/share/mise/shims/node"
do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    printf '%s\n' "$candidate"
    exit 0
  fi
done

# Scan nvm versions (newest first)
if [ -d "$HOME/.nvm/versions/node" ]; then
  NVM_NODE="$(ls -1d "$HOME/.nvm/versions/node"/v*/bin/node 2>/dev/null | sort -V | tail -n 1 || true)"
  if [ -n "$NVM_NODE" ] && [ -x "$NVM_NODE" ]; then
    printf '%s\n' "$NVM_NODE"
    exit 0
  fi
fi

# Scan fnm versions
if [ -d "$HOME/Library/Application Support/fnm/node-versions" ]; then
  FNM_NODE="$(ls -1d "$HOME/Library/Application Support/fnm/node-versions"/v*/installation/bin/node 2>/dev/null | sort -V | tail -n 1 || true)"
  if [ -n "$FNM_NODE" ] && [ -x "$FNM_NODE" ]; then
    printf '%s\n' "$FNM_NODE"
    exit 0
  fi
fi

echo "Error: Node.js (>= 18) was not found. Install Node.js or set MAC_CUA_NODE_BIN." >&2
exit 1
