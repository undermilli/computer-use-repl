#!/usr/bin/env node
// Cross-platform MCP server launcher (macOS & Windows)
import { ensureNativeBinaries, resolveRuntimeDirs } from "./ensure-native.mjs";

const { stateDir, binDir } = resolveRuntimeDirs();
process.env.CUA_REPL_STATE_DIR = stateDir;
process.env.CUA_REPL_BIN_DIR = binDir;
process.env.MAC_CUA_STATE_DIR = stateDir;
process.env.MAC_CUA_BIN_DIR = binDir;

try {
  ensureNativeBinaries();
} catch (err) {
  process.stderr.write(`[computer-use-repl] Native build failed: ${err.message}\n`);
  process.exit(1);
}

await import("./cua-repl-server.mjs");
