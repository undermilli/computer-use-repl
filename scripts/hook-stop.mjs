#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

const stateDir =
  process.env.CUA_REPL_STATE_DIR ||
  process.env.MAC_CUA_STATE_DIR ||
  process.env.PLUGIN_DATA ||
  path.join(os.homedir(), ".computer-use-repl");

function finish() {
  process.stdout.write("{}\n");
  process.exit(0);
}

function sendTurnEnded(connectOpts, payload) {
  const client = net.createConnection(connectOpts);
  const timer = setTimeout(() => {
    try { client.destroy(); } catch {}
    finish();
  }, 400);

  client.on("connect", () => {
    client.write(JSON.stringify(payload) + "\n");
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
}

if (process.platform === "win32") {
  const endpointPath = path.join(stateDir, "guardian.json");
  if (!fs.existsSync(endpointPath)) finish();
  let meta = null;
  try {
    meta = JSON.parse(fs.readFileSync(endpointPath, "utf8"));
  } catch {
    finish();
  }
  if (!meta || !meta.port) finish();
  sendTurnEnded(
    { host: meta.host || "127.0.0.1", port: Number(meta.port) },
    { cmd: "turn_ended", token: meta.token || "" }
  );
} else {
  const sockPath = path.join(stateDir, "guardian.sock");
  if (!fs.existsSync(sockPath)) finish();
  sendTurnEnded(sockPath, { cmd: "turn_ended" });
}
