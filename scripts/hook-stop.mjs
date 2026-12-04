#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

const stateDir =
  process.env.MAC_CUA_STATE_DIR ||
  process.env.PLUGIN_DATA ||
  path.join(os.homedir(), ".computer-use-repl");
const sockPath = path.join(stateDir, "guardian.sock");

function finish() {
  process.stdout.write("{}\n");
  process.exit(0);
}

if (!fs.existsSync(sockPath)) {
  finish();
}

const client = net.createConnection(sockPath);
const timer = setTimeout(() => {
  try { client.destroy(); } catch {}
  finish();
}, 400);

client.on("connect", () => {
  client.write(JSON.stringify({ cmd: "turn_ended" }) + "\n");
});
client.on("data", () => {
  clearTimeout(timer);
  try { client.destroy(); } catch {}
  finish();
});
client.on("error", () => {
  clearTimeout(timer);
  finish();
});
