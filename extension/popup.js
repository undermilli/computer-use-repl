const elDot = document.getElementById("statusDot");
const elLabel = document.getElementById("statusLabel");
const elMeta = document.getElementById("statusMeta");
const elToken = document.getElementById("token");
const elPort = document.getElementById("port");
const elGroupTitle = document.getElementById("groupTitle");
const elGroupColor = document.getElementById("groupColor");
const elEnabled = document.getElementById("enabled");
const elAutoGroupCreated = document.getElementById("autoGroupCreated");
const elAutoGroupAttached = document.getElementById("autoGroupAttached");
const elSaveBtn = document.getElementById("saveBtn");
const elDetachBtn = document.getElementById("detachBtn");

const STATUS_TEXT = {
  connected: "Connected",
  connecting: "Connecting...",
  disconnected: "Waiting",
  auth_failed: "Invalid Token",
  no_token: "Token Needed",
  disabled: "Disabled"
};

function renderStatus(res) {
  if (!res) return;
  const st = res.status || "disconnected";
  elDot.className = `dot ${st}`;
  elLabel.textContent = STATUS_TEXT[st] || st;
  elMeta.className = st === "auth_failed" ? "meta error" : "meta";

  if (st === "connected") {
    elMeta.textContent = `Attached tabs: ${res.attachedCount || 0} · Browser: ${res.browser || "chrome"} · Auto-reconnect active`;
  } else if (res.error) {
    elMeta.textContent = res.error;
  } else if (st === "disabled") {
    elMeta.textContent = "Bridge disabled.";
  } else {
    elMeta.textContent = "Waiting for local Computer Use REPL MCP server...";
  }
  elDetachBtn.textContent = res.attachedCount > 0 ? `Detach All (${res.attachedCount})` : "Detach All";
}

async function refresh(populateFields = false) {
  const res = await chrome.runtime.sendMessage({ type: "getStatus" });
  renderStatus(res);
  if (populateFields && res?.config) {
    elToken.value = res.config.token || "";
    elPort.value = res.config.port || 19222;
    elGroupTitle.value = res.config.groupTitle || "CUA";
    elGroupColor.value = res.config.groupColor || "blue";
    elEnabled.checked = res.config.enabled !== false;
    elAutoGroupCreated.checked = res.config.autoGroupCreated !== false;
    elAutoGroupAttached.checked = res.config.autoGroupAttached !== false;
  }
}

elSaveBtn.addEventListener("click", async () => {
  elSaveBtn.disabled = true;
  elSaveBtn.textContent = "Saving...";
  try {
    await chrome.runtime.sendMessage({
      type: "saveConfig",
      config: {
        token: elToken.value.trim(),
        port: Number(elPort.value) || 19222,
        groupTitle: elGroupTitle.value.trim() || "CUA",
        groupColor: elGroupColor.value || "blue",
        enabled: elEnabled.checked,
        autoGroupCreated: elAutoGroupCreated.checked,
        autoGroupAttached: elAutoGroupAttached.checked
      }
    });
    setTimeout(() => refresh(false), 450);
  } finally {
    elSaveBtn.disabled = false;
    elSaveBtn.textContent = "Save & Connect";
  }
});

elDetachBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "detachAll" });
  await refresh(false);
});

refresh(true);
setInterval(() => refresh(false), 1500);
