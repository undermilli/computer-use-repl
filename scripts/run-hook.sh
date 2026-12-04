#!/bin/sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET_SCRIPT="$1"
shift

NODE_BIN="$("$SCRIPT_DIR/find-node.sh")"
exec "$NODE_BIN" "$TARGET_SCRIPT" "$@"
