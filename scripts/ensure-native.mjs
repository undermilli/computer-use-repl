#!/usr/bin/env node
// Cross-platform native binary auto-builder (macOS Swift & Windows C#/.NET Framework)
// Compiles into writable plugin state dir on first run (or when native/<platform>/* changes).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

export function resolveRuntimeDirs() {
  const stateDir =
    process.env.CUA_REPL_STATE_DIR ||
    process.env.MAC_CUA_STATE_DIR ||
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), ".computer-use-repl");
  const binDir =
    process.env.CUA_REPL_BIN_DIR ||
    process.env.MAC_CUA_BIN_DIR ||
    path.join(stateDir, "bin");
  return { stateDir, binDir };
}

function sha256Files(filePaths) {
  const hash = crypto.createHash("sha256");
  for (const p of filePaths) {
    hash.update(path.basename(p));
    hash.update("\0");
    hash.update(fs.readFileSync(p));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function findWindowsCompiler() {
  const winDir = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
  const fwCandidates = [
    path.join(winDir, "Microsoft.NET", "Framework64", "v4.0.30319"),
    path.join(winDir, "Microsoft.NET", "Framework", "v4.0.30319")
  ];

  let fwDir = fwCandidates.find((d) => fs.existsSync(path.join(d, "System.Drawing.dll")));
  if (!fwDir) {
    throw new Error(
      "Could not locate .NET Framework 4.x assemblies under %WINDIR%\\Microsoft.NET\\Framework64\\v4.0.30319."
    );
  }

  // 1. Explicit override
  const envCsc = process.env.CUA_REPL_CSC_BIN;
  if (envCsc && fs.existsSync(envCsc)) {
    return { kind: "csc", command: envCsc, prefixArgs: [], fwDir };
  }

  // 2. Built-in Windows .NET Framework csc.exe (zero SDK installation required)
  for (const dir of fwCandidates) {
    const cscPath = path.join(dir, "csc.exe");
    if (fs.existsSync(cscPath)) {
      return { kind: "csc", command: cscPath, prefixArgs: [], fwDir: dir };
    }
  }

  // 3. Fallback: Roslyn csc.dll inside installed dotnet SDK
  try {
    const probe = spawnSync("dotnet", ["--list-sdks"], { encoding: "utf8", timeout: 5000, windowsHide: true });
    if (probe.status === 0 && probe.stdout) {
      const lines = probe.stdout.trim().split(/\r?\n/).filter(Boolean).reverse();
      for (const line of lines) {
        const m = line.match(/^([^\s]+)\s+\[(.+)\]$/);
        if (!m) continue;
        const cscDll = path.join(m[2], m[1], "Roslyn", "bincore", "csc.dll");
        if (fs.existsSync(cscDll)) {
          return { kind: "dotnet-csc", command: "dotnet", prefixArgs: [cscDll], fwDir };
        }
      }
    }
  } catch {}

  throw new Error(
    "No C# compiler found on Windows. Expected built-in %WINDIR%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe or a .NET SDK (dotnet)."
  );
}

function findWinMetadataFiles() {
  const winDir = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
  const required = [
    "Windows.Foundation.winmd",
    "Windows.Globalization.winmd",
    "Windows.Graphics.winmd",
    "Windows.Media.winmd",
    "Windows.Storage.winmd"
  ];
  const dirs = [
    path.join(winDir, "System32", "WinMetadata"),
    path.join(winDir, "Sysnative", "WinMetadata")
  ];
  for (const dir of dirs) {
    const paths = required.map((f) => path.join(dir, f));
    if (paths.every((p) => fs.existsSync(p))) {
      return paths;
    }
  }
  return [];
}

function tryShutdownExistingWindowsGuardian(stateDir) {
  const endpointFile = path.join(stateDir, "guardian.json");
  if (!fs.existsSync(endpointFile)) return;
  try {
    const meta = JSON.parse(fs.readFileSync(endpointFile, "utf8"));
    if (!meta || !meta.port) return;
    // Best-effort synchronous fire-and-forget via child node one-liner? Keep simple with short wait
    const client = net.createConnection({ host: meta.host || "127.0.0.1", port: Number(meta.port) });
    client.on("connect", () => {
      client.write(JSON.stringify({ cmd: "shutdown", token: meta.token || "" }) + "\n");
      client.end();
    });
    client.on("error", () => {});
  } catch {}
}

function compileCSharp(compiler, args) {
  const res = spawnSync(compiler.command, [...compiler.prefixArgs, ...args], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 60000
  });
  if (res.status !== 0) {
    const details = [res.stdout, res.stderr, res.error?.message].filter(Boolean).join("\n").trim();
    throw new Error(`C# compilation failed (exit=${res.status}):\n${details}`);
  }
}

function ensureWindowsBinaries(stateDir, binDir) {
  const nativeDir = path.join(ROOT_DIR, "native", "windows");
  const helperSrc = path.join(nativeDir, "WinCuaHelper.cs");
  const guardianSrc = path.join(nativeDir, "WinCuaGuardian.cs");
  const helperOut = path.join(binDir, "WinCuaHelper.exe");
  const guardianOut = path.join(binDir, "WinCuaGuardian.exe");
  const stampFile = path.join(binDir, ".build-stamp");

  fs.mkdirSync(binDir, { recursive: true });

  const winmdFiles = findWinMetadataFiles();
  const srcHash = sha256Files([helperSrc, guardianSrc]);
  const wantStamp = `win32:${process.arch}:${winmdFiles.length > 0 ? "ocr" : "no-ocr"}:${srcHash}`;

  if (
    fs.existsSync(helperOut) &&
    fs.existsSync(guardianOut) &&
    fs.existsSync(stampFile) &&
    fs.readFileSync(stampFile, "utf8").trim() === wantStamp
  ) {
    return { built: false, helperOut, guardianOut };
  }

  const compiler = findWindowsCompiler();
  const fwDir = compiler.fwDir;
  const wpfDir = path.join(fwDir, "WPF");

  const tmpDir = fs.mkdtempSync(path.join(binDir, ".build-"));
  try {
    const tmpHelper = path.join(tmpDir, "WinCuaHelper.exe");
    const tmpGuardian = path.join(tmpDir, "WinCuaGuardian.exe");

    const helperArgs = [
      "/nologo",
      "/optimize+",
      "/target:exe",
      "/platform:anycpu",
      `/out:${tmpHelper}`,
      `/r:${path.join(fwDir, "System.dll")}`,
      `/r:${path.join(fwDir, "System.Core.dll")}`,
      `/r:${path.join(fwDir, "System.Drawing.dll")}`,
      `/r:${path.join(fwDir, "System.Web.Extensions.dll")}`,
      `/r:${path.join(fwDir, "System.Runtime.dll")}`,
      `/r:${path.join(fwDir, "System.Runtime.WindowsRuntime.dll")}`,
      `/r:${path.join(wpfDir, "WindowsBase.dll")}`,
      `/r:${path.join(wpfDir, "UIAutomationClient.dll")}`,
      `/r:${path.join(wpfDir, "UIAutomationTypes.dll")}`
    ];
    if (winmdFiles.length > 0) {
      helperArgs.push("/define:HAS_WINRT_OCR");
      for (const wm of winmdFiles) helperArgs.push(`/r:${wm}`);
    }
    helperArgs.push(helperSrc);

    const guardianArgs = [
      "/nologo",
      "/optimize+",
      "/target:winexe",
      "/platform:anycpu",
      `/out:${tmpGuardian}`,
      `/r:${path.join(fwDir, "System.dll")}`,
      `/r:${path.join(fwDir, "System.Core.dll")}`,
      `/r:${path.join(fwDir, "System.Drawing.dll")}`,
      `/r:${path.join(fwDir, "System.Windows.Forms.dll")}`,
      `/r:${path.join(fwDir, "System.Web.Extensions.dll")}`,
      guardianSrc
    ];

    process.stderr.write(`[computer-use-repl] Building Windows native helpers into ${binDir}...\n`);
    compileCSharp(compiler, helperArgs);
    compileCSharp(compiler, guardianArgs);

    tryShutdownExistingWindowsGuardian(stateDir);
    fs.copyFileSync(tmpHelper, helperOut);
    try {
      fs.copyFileSync(tmpGuardian, guardianOut);
    } catch {
      // Wait briefly if running Guardian process is exiting and releasing file lock
      const deadline = Date.now() + 1200;
      let copied = false;
      while (Date.now() < deadline) {
        try {
          fs.copyFileSync(tmpGuardian, guardianOut);
          copied = true;
          break;
        } catch {}
      }
      if (!copied && !fs.existsSync(guardianOut)) {
        throw new Error(`Failed to write ${guardianOut} (file locked).`);
      }
    }

    fs.writeFileSync(stampFile, wantStamp + "\n", "utf8");
    return { built: true, helperOut, guardianOut };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

function ensureMacosBinaries(stateDir, binDir) {
  const shScript = path.join(__dirname, "ensure-native.sh");
  const res = spawnSync("/bin/sh", [shScript], {
    env: {
      ...process.env,
      CUA_REPL_STATE_DIR: stateDir,
      CUA_REPL_BIN_DIR: binDir,
      MAC_CUA_STATE_DIR: stateDir,
      MAC_CUA_BIN_DIR: binDir
    },
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8"
  });
  if (res.stdout) process.stderr.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    throw new Error(`ensure-native.sh failed with exit code ${res.status}`);
  }
  return { built: true };
}

export function ensureNativeBinaries() {
  const { stateDir, binDir } = resolveRuntimeDirs();
  if (process.platform === "win32") {
    return ensureWindowsBinaries(stateDir, binDir);
  }
  if (process.platform === "darwin") {
    return ensureMacosBinaries(stateDir, binDir);
  }
  throw new Error(
    `Unsupported platform '${process.platform}'. computer-use-repl currently supports macOS (darwin) and Windows (win32).`
  );
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  try {
    ensureNativeBinaries();
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}
