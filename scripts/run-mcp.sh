#!/bin/sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
export CUA_REPL_STATE_DIR="${CUA_REPL_STATE_DIR:-${MAC_CUA_STATE_DIR:-${PLUGIN_DATA:-$HOME/.computer-use-repl}}}"
export CUA_REPL_BIN_DIR="${CUA_REPL_BIN_DIR:-${MAC_CUA_BIN_DIR:-$CUA_REPL_STATE_DIR/bin}}"
export MAC_CUA_STATE_DIR="$CUA_REPL_STATE_DIR"
export MAC_CUA_BIN_DIR="$CUA_REPL_BIN_DIR"

# Ensure native desktop binaries are compiled into writable state dir on first run
"$SCRIPT_DIR/ensure-native.sh"

NODE_BIN="$("$SCRIPT_DIR/find-node.sh")"
exec "$NODE_BIN" "$SCRIPT_DIR/cua-repl-server.mjs" "$@"
