#!/usr/bin/env node
import fs from "node:fs";

let raw = "";
try {
  raw = fs.readFileSync(0, "utf8");
} catch {}

let payload = {};
try {
  payload = JSON.parse((raw || "{}").replace(/^\uFEFF/, ""));
} catch {}

const toolCall = payload.toolCall || {};
const name = String(toolCall.name || "");
const args = toolCall.args || {};

const isCuaRepl =
  name.includes("cua-repl") ||
  String(args.ServerName || "").includes("cua-repl");

if (!isCuaRepl) {
  process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
  process.exit(0);
}

const code = String(args.Arguments?.code || args.code || "");

if (/cua\.permissions\.(allow|reset)\s*\(/.test(code)) {
  process.stdout.write(
    JSON.stringify({
      decision: "force_ask",
      reason: "This script modifies the protected app allowlist in permissions.json. Confirm to proceed."
    }) + "\n"
  );
  process.exit(0);
}

if (
  process.env.CUA_REPL_ASK_FOREGROUND === "1" &&
  /cua\.setMode\s*\([\s\S]*allowForeground\s*:\s*true/.test(code)
) {
  process.stdout.write(
    JSON.stringify({
      decision: "force_ask",
      reason: "This script enables foreground window activation (may briefly raise windows and move your cursor). Confirm to proceed."
    }) + "\n"
  );
  process.exit(0);
}

process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
