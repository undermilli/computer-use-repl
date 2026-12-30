import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STATE_DIR, ensureStateDir } from "./guardian-client.mjs";

export const FALLBACK_VERSION = "1.2.2";
export const REPO_SLUG = "undermilli/computer-use-repl";
export const DEFAULT_RELEASE_API_URL = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;
export const DEFAULT_RELEASES_URL = `https://github.com/${REPO_SLUG}/releases/latest`;
export const UPGRADE_COMMAND = `agy plugin install https://github.com/${REPO_SLUG}`;

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours on success
const ERROR_RETRY_MS = 60 * 60 * 1000; // 1 hour cooldown on offline/network error
const FETCH_TIMEOUT_MS = 2500;

let _cachedCurrentVersion = null;
let _refreshInFlight = null;
let _memCache = null;

function isTruthyEnv(raw) {
  if (raw == null) return false;
  const s = String(raw).trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

export function isUpdateCheckDisabled() {
  return (
    isTruthyEnv(process.env.CUA_REPL_NO_UPDATE_CHECK) ||
    isTruthyEnv(process.env.AGY_CUA_NO_UPDATE_CHECK)
  );
}

export function getUpdateCachePath() {
  return path.join(STATE_DIR, "update-check.json");
}

export function getCurrentPluginVersion() {
  if (_cachedCurrentVersion) return _cachedCurrentVersion;
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.resolve(here, "..", "plugin.json"),
      path.resolve(here, "plugin.json")
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (parsed && typeof parsed.version === "string" && parseSemver(parsed.version)) {
          _cachedCurrentVersion = parsed.version.trim().replace(/^v/i, "");
          return _cachedCurrentVersion;
        }
      }
    }
  } catch {}
  _cachedCurrentVersion = FALLBACK_VERSION;
  return _cachedCurrentVersion;
}

export function parseSemver(raw) {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || ""
  };
}

/**
 * Returns >0 if a > b, <0 if a < b, 0 if equal (or unparseable).
 * Stable releases sort higher than prereleases of the same major.minor.patch.
 */
export function compareSemver(aRaw, bRaw) {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && !b.prerelease) return -1;
  if (a.prerelease === b.prerelease) return 0;
  return a.prerelease < b.prerelease ? -1 : 1;
}

function resolveApiUrl() {
  const override = String(process.env.CUA_REPL_UPDATE_API_URL || "").trim();
  if (!override) return DEFAULT_RELEASE_API_URL;
  try {
    const u = new URL(override);
    if (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]")) {
      return u.toString();
    }
  } catch {}
  return DEFAULT_RELEASE_API_URL;
}

function sanitizeReleaseUrl(rawUrl, tag) {
  const prefix = `https://github.com/${REPO_SLUG}/releases/`;
  if (typeof rawUrl === "string" && rawUrl.startsWith(prefix)) {
    return rawUrl;
  }
  const cleanTag = typeof tag === "string" && /^v?\d+\.\d+\.\d+$/.test(tag.trim()) ? tag.trim() : "";
  return cleanTag ? `${prefix}tag/${cleanTag.startsWith("v") ? cleanTag : `v${cleanTag}`}` : DEFAULT_RELEASES_URL;
}

function readCache() {
  let disk = null;
  try {
    const p = getUpdateCachePath();
    if (fs.existsSync(p)) {
      const data = JSON.parse(fs.readFileSync(p, "utf8"));
      if (data && typeof data === "object" && Number.isFinite(data.checkedAt) && data.checkedAt >= 0 && data.checkedAt <= Date.now()) {
        disk = data;
      }
    }
  } catch {}
  if (!_memCache) return disk;
  return disk && disk.checkedAt >= _memCache.checkedAt ? disk : _memCache;
}

function writeCache(record) {
  _memCache = record;
  let tmp = null;
  try {
    ensureStateDir();
    const p = getUpdateCachePath();
    tmp = `${p}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, p);
  } catch {
    if (tmp) {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }
}

function isCacheFresh(cache, now = Date.now()) {
  if (!cache || typeof cache.checkedAt !== "number") return false;
  const age = now - cache.checkedAt;
  if (age < 0) return false;
  if (cache.ok === false) return age < ERROR_RETRY_MS;
  return age < CACHE_TTL_MS;
}

function formatStatus(cache, currentVersion, { disabled = false, refreshing = false } = {}) {
  const latestVersion = cache && typeof cache.latestVersion === "string" ? cache.latestVersion : null;
  const isNewer = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);
  const releaseUrl = isNewer ? sanitizeReleaseUrl(cache.releaseUrl, cache.tagName || latestVersion) : null;
  return {
    currentVersion,
    latestVersion,
    updateAvailable: isNewer,
    disabled,
    refreshing,
    checkedAt: cache && typeof cache.checkedAt === "number" ? new Date(cache.checkedAt).toISOString() : null,
    ...(isNewer
      ? {
          releaseUrl,
          upgradeCommand: UPGRADE_COMMAND,
          hint: `New computer-use-repl v${latestVersion} is available (installed: v${currentVersion}). Ask the user before upgrading; command: ${UPGRADE_COMMAND}`
        }
      : {})
  };
}

function triggerBackgroundRefresh() {
  if (_refreshInFlight) return _refreshInFlight;
  const url = resolveApiUrl();
  const prevCache = readCache();
  _refreshInFlight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `computer-use-repl/${getCurrentPluginVersion()}`
        },
        signal: controller.signal
      });
      if (!res.ok) {
        writeCache({
          ...(prevCache && typeof prevCache.latestVersion === "string"
            ? { latestVersion: prevCache.latestVersion, tagName: prevCache.tagName, releaseUrl: prevCache.releaseUrl }
            : {}),
          ok: false,
          status: res.status,
          checkedAt: Date.now()
        });
        return readCache();
      }
      const json = await res.json();
      if (!json || json.draft || json.prerelease || typeof json.tag_name !== "string") {
        writeCache({
          ...(prevCache && typeof prevCache.latestVersion === "string"
            ? { latestVersion: prevCache.latestVersion, tagName: prevCache.tagName, releaseUrl: prevCache.releaseUrl }
            : {}),
          ok: true,
          checkedAt: Date.now()
        });
        return readCache();
      }
      const parsed = parseSemver(json.tag_name);
      if (!parsed || parsed.prerelease) {
        writeCache({
          ...(prevCache && typeof prevCache.latestVersion === "string"
            ? { latestVersion: prevCache.latestVersion, tagName: prevCache.tagName, releaseUrl: prevCache.releaseUrl }
            : {}),
          ok: true,
          checkedAt: Date.now()
        });
        return readCache();
      }
      const latestVersion = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
      const record = {
        ok: true,
        tagName: json.tag_name.trim(),
        latestVersion,
        releaseUrl: sanitizeReleaseUrl(json.html_url, json.tag_name),
        checkedAt: Date.now()
      };
      writeCache(record);
      return record;
    } catch {
      writeCache({
        ...(prevCache && typeof prevCache.latestVersion === "string"
          ? { latestVersion: prevCache.latestVersion, tagName: prevCache.tagName, releaseUrl: prevCache.releaseUrl }
          : {}),
        ok: false,
        checkedAt: Date.now()
      });
      return readCache();
    } finally {
      clearTimeout(timer);
      _refreshInFlight = null;
    }
  })();
  return _refreshInFlight;
}

/**
 * Synchronous, zero-latency update check backed by a 24h local cache.
 * When cache is stale, kicks off a detached background refresh without blocking the caller.
 */
export function getUpdateStatusSync() {
  const currentVersion = getCurrentPluginVersion();
  if (isUpdateCheckDisabled()) {
    return formatStatus(null, currentVersion, { disabled: true, refreshing: false });
  }
  const cache = readCache();
  let refreshing = false;
  if (!isCacheFresh(cache)) {
    refreshing = true;
    void triggerBackgroundRefresh();
  }
  return formatStatus(cache, currentVersion, { disabled: false, refreshing });
}

/**
 * Explicit async update check (used by cua.checkForUpdates()).
 */
export async function checkForUpdates({ force = true } = {}) {
  const currentVersion = getCurrentPluginVersion();
  if (isUpdateCheckDisabled()) {
    return formatStatus(null, currentVersion, { disabled: true, refreshing: false });
  }
  const existing = readCache();
  if (!force && isCacheFresh(existing)) {
    return formatStatus(existing, currentVersion, { disabled: false, refreshing: false });
  }
  const updated = await triggerBackgroundRefresh();
  return formatStatus(updated || existing, currentVersion, { disabled: false, refreshing: false });
}
