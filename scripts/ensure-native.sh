#!/bin/sh
# Auto-build native desktop binaries into a writable cache directory on first run
# (or whenever native/<platform>/* changes). Zero Gatekeeper friction, universal arm64/x86_64 support.
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OS_NAME="$(uname -s)"
STATE_DIR="${CUA_REPL_STATE_DIR:-${MAC_CUA_STATE_DIR:-${PLUGIN_DATA:-$HOME/.computer-use-repl}}}"
BIN_DIR="${CUA_REPL_BIN_DIR:-${MAC_CUA_BIN_DIR:-$STATE_DIR/bin}}"

if [ "$OS_NAME" != "Darwin" ]; then
  echo "Error: OS '$OS_NAME' is not yet supported in v1.0.0 (macOS is supported now; Windows UIAutomation backend is on the roadmap)." >&2
  exit 1
fi

NATIVE_DIR="$ROOT_DIR/native/macos"
GUARDIAN_APP="$BIN_DIR/MacCuaGuardian.app"
STAMP_FILE="$BIN_DIR/.build-stamp"

mkdir -p "$BIN_DIR"

ARCH="$(uname -m)"
SRC_HASH="$(cat "$NATIVE_DIR/MacCuaHelper.swift" "$NATIVE_DIR/MacCuaGuardian.swift" | shasum -a 256 | awk '{print $1}')"
WANT_STAMP="${OS_NAME}:${ARCH}:${SRC_HASH}"

if [ -x "$BIN_DIR/MacCuaHelper" ] \
  && [ -x "$GUARDIAN_APP/Contents/MacOS/MacCuaGuardian" ] \
  && [ -f "$STAMP_FILE" ] \
  && [ "$(cat "$STAMP_FILE" 2>/dev/null || true)" = "$WANT_STAMP" ]
then
  exit 0
fi

if ! command -v swiftc >/dev/null 2>&1; then
  echo "Error: Apple Swift compiler (swiftc) not found. Install Xcode Command Line Tools with: xcode-select --install" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "$BIN_DIR/.build.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

swiftc -swift-version 5 -O \
  "$NATIVE_DIR/MacCuaHelper.swift" \
  -o "$TMP_DIR/MacCuaHelper" \
  -framework AppKit \
  -framework ApplicationServices \
  -framework CoreGraphics \
  -framework ScreenCaptureKit \
  -framework CoreImage \
  -framework Vision >&2

mkdir -p "$TMP_DIR/MacCuaGuardian.app/Contents/MacOS"
swiftc -swift-version 5 -O \
  "$NATIVE_DIR/MacCuaGuardian.swift" \
  -o "$TMP_DIR/MacCuaGuardian.app/Contents/MacOS/MacCuaGuardian" \
  -framework AppKit >&2

cat > "$TMP_DIR/MacCuaGuardian.app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>com.undermilli.computer-use-repl.guardian</string>
  <key>CFBundleName</key>
  <string>MacCuaGuardian</string>
  <key>CFBundleDisplayName</key>
  <string>Computer Use REPL Guardian</string>
  <key>CFBundleExecutable</key>
  <string>MacCuaGuardian</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
PLIST

codesign --force --sign - "$TMP_DIR/MacCuaHelper" >/dev/null 2>&1 || true
codesign --force --deep --sign - "$TMP_DIR/MacCuaGuardian.app" >/dev/null 2>&1 || true

mv -f "$TMP_DIR/MacCuaHelper" "$BIN_DIR/MacCuaHelper"
rm -rf "$GUARDIAN_APP"
mv "$TMP_DIR/MacCuaGuardian.app" "$GUARDIAN_APP"
printf '%s\n' "$WANT_STAMP" > "$STAMP_FILE"
