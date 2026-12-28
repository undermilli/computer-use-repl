// Optional opt-in TypeSafe AI Jev System One visual grounding client
// Works identically on macOS and Windows using Node 18+ built-in fetch/FormData/Blob (zero dependencies).
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR, ensureStateDir, isCanceled, execStore, assertNotCanceled } from "./guardian-client.mjs";

export const JEV_CONFIG_PATH = path.join(STATE_DIR, "jev.json");
export const DEFAULT_JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const DEFAULT_JEV_MODEL = "jev-preview";
export const DEFAULT_JEV_MIN_CONFIDENCE = 0.55;

function round1(n) {
  return Math.round(n * 10) / 10;
}

export function validateJevEndpoint(raw) {
  const s = String(raw || "").trim();
  if (!s) return DEFAULT_JEV_ENDPOINT;
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error("Invalid Jev endpoint URL.");
  }
  const proto = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();
  if (proto === "https:") {
    return parsed.toString();
  }
  if (proto === "http:" && (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1")) {
    return parsed.toString();
  }
  throw new Error("Jev endpoint must use https:// (or http://localhost for local testing).");
}

function validateApiKeyFormat(key) {
  if (!/^[\x21-\x7e]+$/.test(key)) {
    const err = new Error("Jev API key contains invalid characters.");
    err.code = "ERR_JEV_AUTH";
    throw err;
  }
}

function pickNonEmpty(...vals) {
  return vals.find((x) => x !== undefined && x !== null && String(x).trim() !== "");
}

function clampConfidence(raw, fallback = DEFAULT_JEV_MIN_CONFIDENCE) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0.05, Math.min(0.99, Math.round(n * 100) / 100));
}

function readJevFileConfig() {
  try {
    if (!fs.existsSync(JEV_CONFIG_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(JEV_CONFIG_PATH, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function maskApiKey(key) {
  const s = String(key || "").trim();
  if (!s) return null;
  if (s.length <= 10) return "••••••••";
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function resolveJevConfig(overrides = {}) {
  const fileCfg = readJevFileConfig();
  const envCuaKey = (process.env.CUA_REPL_JEV_API_KEY || "").trim();
  const envTypesafeKey = (process.env.TYPESAFE_API_KEY || "").trim();
  const fileKey = typeof fileCfg.apiKey === "string" ? fileCfg.apiKey.trim() : "";
  const overrideKey = typeof overrides.apiKey === "string" ? overrides.apiKey.trim() : "";

  let apiKey = "";
  let source = "none";
  if (overrideKey) {
    apiKey = overrideKey;
    source = "override";
  } else if (envCuaKey) {
    apiKey = envCuaKey;
    source = "env:CUA_REPL_JEV_API_KEY";
  } else if (envTypesafeKey) {
    apiKey = envTypesafeKey;
    source = "env:TYPESAFE_API_KEY";
  } else if (fileKey) {
    apiKey = fileKey;
    source = "file";
  }

  const rawEndpoint =
    (typeof overrides.endpoint === "string" && overrides.endpoint.trim()) ||
    (process.env.CUA_REPL_JEV_ENDPOINT || "").trim() ||
    (typeof fileCfg.endpoint === "string" && fileCfg.endpoint.trim()) ||
    DEFAULT_JEV_ENDPOINT;

  let endpoint = DEFAULT_JEV_ENDPOINT;
  let endpointError = null;
  try {
    endpoint = validateJevEndpoint(rawEndpoint);
  } catch (err) {
    endpoint = rawEndpoint;
    endpointError = err?.message || "Invalid Jev endpoint URL.";
  }

  const model =
    (typeof overrides.model === "string" && overrides.model.trim()) ||
    (process.env.CUA_REPL_JEV_MODEL || "").trim() ||
    (typeof fileCfg.model === "string" && fileCfg.model.trim()) ||
    DEFAULT_JEV_MODEL;

  const minConfidence = clampConfidence(
    pickNonEmpty(overrides.minConfidence, process.env.CUA_REPL_JEV_MIN_CONFIDENCE, fileCfg.minConfidence),
    DEFAULT_JEV_MIN_CONFIDENCE
  );

  return {
    apiKey,
    source,
    fileConfigured: Boolean(fileKey),
    envConfigured: Boolean(envCuaKey || envTypesafeKey),
    endpoint,
    endpointError,
    model,
    minConfidence
  };
}

export function getJevStatus() {
  const cfg = resolveJevConfig();
  return {
    configured: Boolean(cfg.apiKey),
    source: cfg.source,
    envConfigured: cfg.envConfigured,
    fileConfigured: cfg.fileConfigured,
    maskedKey: maskApiKey(cfg.apiKey),
    model: cfg.model,
    endpoint: cfg.endpoint,
    ...(cfg.endpointError ? { endpointError: cfg.endpointError } : {}),
    minConfidence: cfg.minConfidence,
    configFile: JEV_CONFIG_PATH
  };
}

export function saveJevConfig({ apiKey, model, endpoint, minConfidence } = {}) {
  ensureStateDir();
  const prev = readJevFileConfig();
  const next = { ...prev };

  if (typeof apiKey === "string" && apiKey.trim()) {
    const cleanKey = apiKey.trim();
    validateApiKeyFormat(cleanKey);
    next.apiKey = cleanKey;
  }
  if (typeof model === "string") {
    const cleanModel = model.trim();
    if (cleanModel) next.model = cleanModel;
    else delete next.model;
  }
  if (typeof endpoint === "string") {
    const cleanEndpoint = endpoint.trim();
    if (cleanEndpoint) next.endpoint = validateJevEndpoint(cleanEndpoint);
    else delete next.endpoint;
  }
  if (minConfidence !== undefined && minConfidence !== null && String(minConfidence).trim() !== "") {
    next.minConfidence = clampConfidence(minConfidence, DEFAULT_JEV_MIN_CONFIDENCE);
  }
  next.updatedAt = new Date().toISOString();

  const tmpPath = `${JEV_CONFIG_PATH}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmpPath, JEV_CONFIG_PATH);
    try { fs.chmodSync(JEV_CONFIG_PATH, 0o600); } catch {}
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
  return getJevStatus();
}

export function clearJevConfig() {
  fs.rmSync(JEV_CONFIG_PATH, { force: true, maxRetries: 3, retryDelay: 50 });
  return getJevStatus();
}

async function postJevSystemOne({
  apiKey,
  endpoint,
  endpointError = null,
  requestObj,
  imageBuffer = null,
  imageName = "screen.jpg",
  imageMimeType = "image/jpeg",
  timeoutMs = 15000,
  respectCancel = true
}) {
  if (endpointError) {
    const err = new Error(`Invalid Jev endpoint configuration: ${endpointError}`);
    err.code = "ERR_JEV_ENDPOINT";
    throw err;
  }
  if (!apiKey) {
    const err = new Error(
      "Jev visual grounding is not configured (optional feature). Set TYPESAFE_API_KEY or open the local settings page via cua.getSettingsUrl()."
    );
    err.code = "ERR_JEV_NOT_CONFIGURED";
    throw err;
  }
  validateApiKeyFormat(apiKey);
  const safeEndpoint = validateJevEndpoint(endpoint);
  if (respectCancel) assertNotCanceled();

  const controller = new AbortController();
  let abortedByCancel = false;
  const timer = setTimeout(() => controller.abort(), Math.max(2000, Number(timeoutMs) || 15000));
  const cancelPoll = respectCancel
    ? setInterval(() => {
        if (isCanceled() || execStore.getStore()?.aborted) {
          abortedByCancel = true;
          controller.abort();
        }
      }, 100)
    : null;
  cancelPoll?.unref?.();
  const t0 = Date.now();
  try {
    const headers = {
      Authorization: `Bearer ${apiKey}`
    };
    let body;
    if (imageBuffer) {
      headers["TypeSafe-Danger-Zone-Images"] = "true";
      const form = new FormData();
      form.append("request", JSON.stringify(requestObj));
      form.append("screen_image", new Blob([imageBuffer], { type: imageMimeType }), imageName);
      body = form;
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(requestObj);
    }

    const resp = await fetch(safeEndpoint, {
      method: "POST",
      headers,
      body,
      signal: controller.signal
    });
    const elapsedMs = Date.now() - t0;
    const rawText = await resp.text();
    if (respectCancel) assertNotCanceled();
    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {}

    if (!resp.ok) {
      const detail =
        parsed?.detail?.message ||
        (typeof parsed?.detail === "string" ? parsed.detail : null) ||
        parsed?.error?.message ||
        rawText.slice(0, 300);
      const err = new Error(`Jev API HTTP ${resp.status}: ${detail || resp.statusText}`);
      err.code = resp.status === 401 || resp.status === 403 ? "ERR_JEV_AUTH" : "ERR_JEV_API";
      err.status = resp.status;
      throw err;
    }
    if (!parsed || typeof parsed !== "object" || !parsed.answers) {
      throw new Error("Jev API returned unexpected response payload.");
    }
    return {
      model: parsed.model || requestObj.model,
      answers: parsed.answers,
      usage: parsed.usage || null,
      elapsedMs
    };
  } catch (err) {
    if (respectCancel && (abortedByCancel || isCanceled() || execStore.getStore()?.aborted)) {
      assertNotCanceled();
    }
    if (err?.name === "AbortError") {
      const te = new Error(`Jev API request timed out after ${timeoutMs}ms`);
      te.code = "ERR_JEV_TIMEOUT";
      throw te;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (cancelPoll) clearInterval(cancelPoll);
  }
}

export async function testJevConnection(overrides = {}) {
  const cfg = resolveJevConfig(overrides);
  const t0 = Date.now();
  try {
    const res = await postJevSystemOne({
      apiKey: cfg.apiKey,
      endpoint: cfg.endpoint,
      endpointError: cfg.endpointError,
      requestObj: {
        model: cfg.model,
        state: { check: "connectivity" },
        questions: {
          ok: {
            type: "choice",
            instructions: "Confirm the connectivity check is valid.",
            criteria: { yes: "Valid check", no: "Invalid" }
          }
        }
      },
      timeoutMs: 10000,
      respectCancel: false
    });
    return {
      ok: true,
      model: res.model,
      elapsedMs: res.elapsedMs,
      source: cfg.source
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || String(err),
      code: err?.code || "ERR_JEV_TEST",
      elapsedMs: Date.now() - t0
    };
  }
}

function normalizeBoxResult(rawAnswer, logicalBounds, threshold) {
  const box = rawAnswer?.box && typeof rawAnswer.box === "object" ? rawAnswer.box : rawAnswer;
  const left = Number(box?.left);
  const top = Number(box?.top);
  const right = Number(box?.right);
  const bottom = Number(box?.bottom);
  const confidence = Number(rawAnswer?.confidence);
  const conf = Number.isFinite(confidence) ? Math.round(confidence * 1000) / 1000 : 0;

  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom)
  ) {
    return { matched: false, confidence: conf, box: null, frame: null, center: null };
  }

  const cl = Math.max(0, Math.min(1, left));
  const ct = Math.max(0, Math.min(1, top));
  const cr = Math.max(0, Math.min(1, right));
  const cb = Math.max(0, Math.min(1, bottom));
  if (cr <= cl || cb <= ct) {
    return { matched: false, confidence: conf, box: { left: cl, top: ct, right: cr, bottom: cb }, frame: null, center: null };
  }

  const lb = logicalBounds || { x: 0, y: 0, width: 1, height: 1 };
  const x = round1(lb.x + cl * lb.width);
  const y = round1(lb.y + ct * lb.height);
  const width = round1((cr - cl) * lb.width);
  const height = round1((cb - ct) * lb.height);
  const center = {
    x: round1(x + width / 2),
    y: round1(y + height / 2)
  };

  return {
    matched: conf >= threshold,
    confidence: conf,
    box: { left: cl, top: ct, right: cr, bottom: cb },
    frame: { x, y, width, height },
    center
  };
}

export async function locateVisualElements({
  imageBuffer,
  mimeType = "image/jpeg",
  logicalBounds,
  appName = "desktop window",
  queries,
  minConfidence,
  model,
  timeoutMs = 15000
}) {
  const cfg = resolveJevConfig({ minConfidence, model });
  const threshold = cfg.minConfidence;

  let isSingle = false;
  let queryMap = {};
  if (typeof queries === "string") {
    const clean = queries.trim();
    if (!clean) throw new Error("locateVisual requires a non-empty query string, array, or object.");
    isSingle = true;
    queryMap = { target: clean };
  } else if (Array.isArray(queries)) {
    const cleanList = queries.map((q) => String(q || "").trim()).filter(Boolean);
    if (cleanList.length === 0) throw new Error("locateVisual array must contain at least one query.");
    for (let i = 0; i < cleanList.length; i++) {
      queryMap[`q${i}`] = cleanList[i];
    }
  } else if (queries && typeof queries === "object") {
    for (const [k, v] of Object.entries(queries)) {
      const clean = String(v || "").trim();
      if (clean) queryMap[k] = clean;
    }
    if (Object.keys(queryMap).length === 0) {
      throw new Error("locateVisual object must contain at least one non-empty query.");
    }
  } else {
    throw new Error("locateVisual requires a query string, array, or key-value object.");
  }

  const questions = {};
  for (const [k, desc] of Object.entries(queryMap)) {
    questions[k] = {
      type: "box",
      instructions: `the UI element matching ${JSON.stringify(desc)} in screenshot \`screen-1\``
    };
  }

  const ext = mimeType === "image/png" ? "png" : "jpg";
  const res = await postJevSystemOne({
    apiKey: cfg.apiKey,
    endpoint: cfg.endpoint,
    endpointError: cfg.endpointError,
    requestObj: {
      model: cfg.model,
      state: { app: appName, screenshot: "screen-1" },
      assets: { "screen-1": { type: "image", part: "screen_image" } },
      questions
    },
    imageBuffer,
    imageName: `screen.${ext}`,
    imageMimeType: mimeType,
    timeoutMs
  });

  const results = {};
  for (const [k, desc] of Object.entries(queryMap)) {
    results[k] = {
      query: desc,
      ...normalizeBoxResult(res.answers[k], logicalBounds, threshold)
    };
  }

  if (isSingle) {
    const single = results.target;
    return {
      ok: true,
      model: res.model,
      elapsedMs: res.elapsedMs,
      threshold,
      usage: res.usage,
      ...single
    };
  }

  return {
    ok: true,
    model: res.model,
    elapsedMs: res.elapsedMs,
    threshold,
    usage: res.usage,
    results
  };
}

export async function checkVisualCondition({
  imageBuffer,
  mimeType = "image/jpeg",
  appName = "desktop window",
  condition,
  minConfidence = 0.7,
  model,
  timeoutMs = 15000
}) {
  const clean = String(condition || "").trim();
  if (!clean) throw new Error("waitForVisual requires a non-empty condition description.");
  const cfg = resolveJevConfig({ minConfidence, model });
  const threshold = clampConfidence(minConfidence, 0.7);
  const ext = mimeType === "image/png" ? "png" : "jpg";

  const res = await postJevSystemOne({
    apiKey: cfg.apiKey,
    endpoint: cfg.endpoint,
    endpointError: cfg.endpointError,
    requestObj: {
      model: cfg.model,
      state: { app: appName, screenshot: "screen-1" },
      assets: { "screen-1": { type: "image", part: "screen_image" } },
      questions: {
        satisfied: {
          type: "choice",
          instructions: `In screenshot \`screen-1\` of ${appName}, is the following condition currently true: ${JSON.stringify(clean)}?`,
          criteria: {
            yes: "Yes, the condition is clearly visible and true in screenshot `screen-1`.",
            no: "No, the condition is false or not visible in screenshot `screen-1`."
          }
        }
      }
    },
    imageBuffer,
    imageName: `screen.${ext}`,
    imageMimeType: mimeType,
    timeoutMs
  });

  const ans = res.answers?.satisfied || {};
  const choice = String(ans.choice || "no").toLowerCase();
  const confidence = Number.isFinite(Number(ans.confidence)) ? Math.round(Number(ans.confidence) * 1000) / 1000 : 0;
  return {
    ok: true,
    satisfied: choice === "yes" && confidence >= threshold,
    choice,
    confidence,
    threshold,
    probabilities: ans.probabilities || null,
    model: res.model,
    elapsedMs: res.elapsedMs,
    usage: res.usage
  };
}
