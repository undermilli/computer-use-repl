#!/usr/bin/env node
import vm from "node:vm";
import fs from "node:fs";
import util from "node:util";
import * as acorn from "acorn";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { CuaRuntime } from "./cua-runtime.mjs";
import { closeAllBrowserCdpClients } from "./browser-bridge.mjs";
import { startExtensionBridge, stopExtensionBridge } from "./extension-bridge.mjs";
import {
  execStore,
  notifySessionStart,
  notifyTurnEnded,
  sendGuardianCommand,
  clearCancelFlag
} from "./guardian-client.mjs";

let activeExecutions = 0;

const OUTPUT_CHAR_LIMIT = Number(
  process.env.CUA_REPL_OUTPUT_CHAR_LIMIT || process.env.MAC_CUA_OUTPUT_CHAR_LIMIT || 65000
);
const DEFAULT_EXEC_TIMEOUT_MS = Number(
  process.env.CUA_REPL_EXEC_TIMEOUT_MS || process.env.MAC_CUA_EXEC_TIMEOUT_MS || 120000
);

// MARK: - AST-based Persistent Async REPL Transformer

function collectPatternNames(node, out) {
  if (!node) return;
  switch (node.type) {
    case "Identifier":
      out.add(node.name);
      break;
    case "ObjectPattern":
      for (const prop of node.properties) {
        if (prop.type === "RestElement") collectPatternNames(prop.argument, out);
        else collectPatternNames(prop.value, out);
      }
      break;
    case "ArrayPattern":
      for (const el of node.elements) {
        if (el) collectPatternNames(el, out);
      }
      break;
    case "AssignmentPattern":
      collectPatternNames(node.left, out);
      break;
    case "RestElement":
      collectPatternNames(node.argument, out);
      break;
  }
}

function transformForPersistentAsyncRepl(code) {
  // Parse inside an async IIFE wrapper so top-level await is valid ESTree
  const prefix = "(async () => {\n";
  const suffix = "\n})";
  const wrapped = prefix + code + suffix;

  let ast;
  try {
    ast = acorn.parse(wrapped, {
      ecmaVersion: "latest",
      sourceType: "script",
      allowReturnOutsideFunction: true
    });
  } catch (err) {
    throw new SyntaxError(`JavaScript syntax error: ${err.message}`);
  }

  const body = ast.body[0].expression.body.body;
  const edits = [];
  const exportedNames = new Set();

  for (let i = 0; i < body.length; i++) {
    const stmt = body[i];
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations) {
        collectPatternNames(decl.id, exportedNames);
      }
      // Convert top-level let/const -> var so re-declaring across REPL turns never throws
      if (stmt.kind === "let" || stmt.kind === "const") {
        edits.push({ start: stmt.start, end: stmt.start + stmt.kind.length, text: "var" });
      }
    } else if (stmt.type === "FunctionDeclaration" && stmt.id?.name) {
      exportedNames.add(stmt.id.name);
    } else if (stmt.type === "ClassDeclaration" && stmt.id?.name) {
      exportedNames.add(stmt.id.name);
      // Rewrite `class Foo` -> `var Foo = class Foo` so re-declaration works across turns
      edits.push({ start: stmt.start, end: stmt.start, text: `var ${stmt.id.name} = ` });
    }
  }

  // Capture trailing expression value automatically
  if (body.length > 0) {
    const last = body[body.length - 1];
    if (last.type === "ExpressionStatement") {
      edits.push({ start: last.start, end: last.start, text: "globalThis.__cuaLastValue = (" });
      const endPos = wrapped[last.end - 1] === ";" ? last.end - 1 : last.end;
      edits.push({ start: endPos, end: endPos, text: ")" });
    }
  }

  // Apply edits from end to start
  edits.sort((a, b) => b.start - a.start);
  let patched = wrapped;
  for (const e of edits) {
    patched = patched.slice(0, e.start) + e.text + patched.slice(e.end);
  }

  // Inject persistence epilogue before closing `\n})`
  const persistLines = [...exportedNames].map(
    (name) => `if (typeof ${name} !== "undefined") globalThis[${JSON.stringify(name)}] = ${name};`
  );
  const insertAt = patched.lastIndexOf("\n})");
  const finalCode =
    patched.slice(0, insertAt) +
    "\n" +
    persistLines.join("\n") +
    "\nreturn globalThis.__cuaLastValue;\n})()";

  return finalCode;
}

// MARK: - Persistent REPL Session

function formatValue(val) {
  if (typeof val === "string") return val;
  if (val === undefined) return "undefined";
  if (val === null) return "null";
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return util.inspect(val, { depth: 4, maxArrayLength: 100, breakLength: 100 });
  }
}

class PersistentReplSession {
  constructor(sessionId = "default") {
    this.sessionId = sessionId;
    this.reset();
  }

  reset() {
    this._currentTexts = [];
    this._currentImages = [];
    const activeBuf = () => execStore.getStore() || { texts: this._currentTexts, images: this._currentImages };
    this._sink = {
      write: (val) => {
        activeBuf().texts.push(formatValue(val));
      },
      emitImage: async (img) => {
        let base64 = null;
        let mimeType = "image/png";
        if (typeof img === "string") {
          if (fs.existsSync(img)) {
            base64 = fs.readFileSync(img).toString("base64");
            if (img.endsWith(".jpg") || img.endsWith(".jpeg")) mimeType = "image/jpeg";
            else if (img.endsWith(".webp")) mimeType = "image/webp";
          } else {
            base64 = img.replace(/^data:image\/[a-z+]+;base64,/i, "");
          }
        } else if (Buffer.isBuffer(img)) {
          base64 = img.toString("base64");
        } else if (img && typeof img === "object") {
          if (img.base64) base64 = img.base64;
          else if (img.outputPath && fs.existsSync(img.outputPath)) {
            base64 = fs.readFileSync(img.outputPath).toString("base64");
          }
          if (img.mimeType) mimeType = img.mimeType;
        }
        if (!base64) {
          throw new Error("nodeRepl.emitImage() requires a file path, Buffer, base64 string, or screenshot() result.");
        }
        activeBuf().images.push({ type: "image", data: base64, mimeType });
      }
    };

    this.cua = new CuaRuntime(this._sink);

    const nodeRepl = {
      write: (val) => this._sink.write(val),
      emitImage: (img) => this._sink.emitImage(img)
    };

    const customConsole = {
      log: (...args) => this._sink.write(args.map(formatValue).join(" ")),
      info: (...args) => this._sink.write(args.map(formatValue).join(" ")),
      warn: (...args) => this._sink.write("[warn] " + args.map(formatValue).join(" ")),
      error: (...args) => this._sink.write("[error] " + args.map(formatValue).join(" "))
    };

    this.context = vm.createContext({
      cua: this.cua,
      nodeRepl,
      console: customConsole,
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
      Buffer,
      fetch
    });
    this.context.globalThis = this.context;
  }

  async execute(code, title = "") {
    const buf = { texts: [], images: [], aborted: false };
    return execStore.run(buf, async () => {
      this.context.__cuaLastValue = undefined;
      if (activeExecutions === 0) {
        clearCancelFlag();
      }
      activeExecutions += 1;
      await notifySessionStart(title || `Running computer-use script (${this.sessionId})`);
      const heartbeat = setInterval(() => {
        void sendGuardianCommand({ cmd: "ping" }, 400).catch(() => {});
      }, 15000);
      heartbeat.unref?.();

      let lastVal;
      let execError = null;
      let timeoutHandle = null;
      try {
        const transformed = transformForPersistentAsyncRepl(code);
        const script = new vm.Script(transformed, { filename: `computer-use-repl-${this.sessionId}.js` });
        const promise = script.runInContext(this.context);
        // Prevent unhandled rejection if the timed-out script later throws EXEC_TIMEOUT_ABORTED
        promise.catch(() => {});
        lastVal = await Promise.race([
          promise,
          new Promise((_, reject) => {
            timeoutHandle = setTimeout(() => {
              buf.aborted = true;
              reject(new Error(`Execution timed out after ${DEFAULT_EXEC_TIMEOUT_MS}ms`));
            }, DEFAULT_EXEC_TIMEOUT_MS);
          })
        ]);
      } catch (err) {
        execError = err;
      } finally {
        clearInterval(heartbeat);
        if (timeoutHandle) clearTimeout(timeoutHandle);
        activeExecutions = Math.max(0, activeExecutions - 1);
        if (execError && activeExecutions === 0) {
          await notifyTurnEnded().catch(() => {});
        }
      }

      // If nothing was written explicitly and a trailing expression returned a useful value, show it
      if (
        !execError &&
        buf.texts.length === 0 &&
        lastVal !== undefined &&
        typeof lastVal !== "function"
      ) {
        // Avoid dumping huge AppHandle/ElementHandle internal cycles
        if (lastVal && lastVal._runtime && lastVal.pid) {
          buf.texts.push(`AppHandle(${lastVal.name}, pid=${lastVal.pid})`);
        } else if (lastVal && lastVal._app && lastVal.ref) {
          buf.texts.push(
            `ElementHandle(${lastVal.ref}, role=${lastVal.role}, title=${JSON.stringify(lastVal.title)})`
          );
        } else {
          buf.texts.push(formatValue(lastVal));
        }
      }

      if (execError) {
        const msg = execError.stack || execError.message || String(execError);
        buf.texts.push(`Error: ${msg}`);
      }

      let combinedText = buf.texts.join("\n\n");
      if (combinedText.length > OUTPUT_CHAR_LIMIT) {
        combinedText =
          combinedText.slice(0, OUTPUT_CHAR_LIMIT) +
          `\n\n...[truncated at ${OUTPUT_CHAR_LIMIT} chars; filter with app.find(...) or nodeRepl.write(...)]`;
      }
      if (!combinedText && buf.images.length === 0) {
        combinedText = "(ok)";
      }

      const content = [];
      if (combinedText) content.push({ type: "text", text: combinedText });
      for (const img of buf.images) content.push(img);

      return {
        content,
        isError: Boolean(execError)
      };
    });
  }
}

const sessions = new Map();
function getSession(rawId) {
  const id = String(rawId || "default").trim() || "default";
  let s = sessions.get(id);
  if (!s) {
    s = new PersistentReplSession(id);
    sessions.set(id, s);
  }
  return s;
}

// MARK: - MCP Server Setup

const JS_TOOL_DESCRIPTION = `Control native desktop apps on macOS and Windows (and optionally browser tabs) via a persistent JavaScript REPL using the initialized \`cua\` API. Prefer purpose-built skills, APIs, or CLIs when available; for pure web browsing prefer your host's built-in browser tool.

On the first invocation of \`js\`, or after \`js_reset\`, execute exactly one entry point call below (optionally assigning it to a variable) before doing anything else. The result returns documentation and initial UI state:

- Inventory all running apps, windows, displays, and browser tabs:
  \`await cua.getState();\`
- Attach to (or launch) a native desktop app by name, executable/bundle ID, path, or PID:
  \`let app = await cua.getApp("${process.platform === "win32" ? "Notepad" : "Notes"}");\`
- Attach to or open a browser tab when coordinating desktop + browser together:
  \`let tab = await cua.getTab({ url });\`
  \`let tab = await cua.createBrowserTab("chrome", url);\`

All \`let\`/\`const\`/\`var\` bindings persist across \`js\` calls until \`js_reset\`.
Sandbox: \`require\`, \`fs\`, \`process\`, and dynamic \`import()\` are unavailable inside \`js\` (use host file/shell tools for local file I/O and pass file paths to \`tab.setInputFiles()\` or \`nodeRepl.emitImage()\`).
Use \`nodeRepl.write(value)\` to emit extra text and \`await nodeRepl.emitImage(img)\` to attach images.
If context was compacted mid-task, call \`await cua.rewriteDocumentation()\`.
For required manual user steps (login, 2FA, CAPTCHA, payment), call \`await cua.requestTakeover(reason)\` and wait for the user.`;

const server = new Server(
  { name: "computer-use-repl", version: "1.1.13" },
  { capabilities: { tools: {} } }
);

startExtensionBridge();

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "js",
      description: JS_TOOL_DESCRIPTION,
      inputSchema: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description: "JavaScript code to execute inside the persistent computer-use-repl runtime."
          },
          title: {
            type: "string",
            description: "Short user-facing present-progressive summary of what this code block is doing (e.g. 'Inspecting Notes window')."
          },
          sessionId: {
            type: "string",
            description: "Optional isolated REPL session ID so multiple parallel conversations/agents do not share JS variables."
          }
        },
        required: ["code"]
      }
    },
    {
      name: "js_reset",
      description: "Reset a persistent computer-use-repl JavaScript session. Discards JS bindings and progressive doc state without closing apps or windows.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: {
            type: "string",
            description: "Optional session ID to reset (defaults to 'default'; pass '*' to reset all sessions)."
          }
        }
      }
    },
    {
      name: "turn_ended",
      description: "Clean up active computer-use overlay, agent cursor, and Esc cancel monitor at the end of a turn (kept active if another parallel session is still running).",
      inputSchema: {
        type: "object",
        properties: {
          reason: { type: "string" },
          sessionId: { type: "string" }
        }
      }
    }
  ]
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  if (name === "js") {
    const s = getSession(args.sessionId);
    return s.execute(String(args.code || ""), String(args.title || ""));
  }
  if (name === "js_reset") {
    if (args.sessionId === "*") {
      for (const s of sessions.values()) s.reset();
      sessions.clear();
    } else {
      getSession(args.sessionId).reset();
    }
    if (activeExecutions === 0) {
      await notifyTurnEnded();
    }
    return { content: [{ type: "text", text: `computer-use-repl session reset (${args.sessionId || "default"}).` }] };
  }
  if (name === "turn_ended") {
    if (activeExecutions === 0) {
      await notifyTurnEnded();
      return { content: [{ type: "text", text: "Turn ended; overlay and Esc monitor deactivated." }] };
    }
    return { content: [{ type: "text", text: `Turn ended; overlay kept active for ${activeExecutions} other running session(s).` }] };
  }
  return {
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
    isError: true
  };
});

process.on("SIGINT", async () => {
  stopExtensionBridge();
  closeAllBrowserCdpClients();
  await notifyTurnEnded();
  process.exit(0);
});
process.on("SIGTERM", async () => {
  stopExtensionBridge();
  closeAllBrowserCdpClients();
  await notifyTurnEnded();
  process.exit(0);
});

const transport = new StdioServerTransport();
await server.connect(transport);
