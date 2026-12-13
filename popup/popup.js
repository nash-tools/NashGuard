(function () {
  "use strict";

  const DEFAULT_SETTINGS = {
    paused: false,
    strictMode: false,
    focusShield: false
  };

  const domainLabel = document.getElementById("domainLabel");
  const statusPill = document.getElementById("statusPill");
  const protectedBanner = document.getElementById("protectedBanner");
  const controlsCard = document.querySelector(".controls-card");

  const togglePaused = document.getElementById("togglePaused");
  const toggleStrict = document.getElementById("toggleStrict");
  const toggleFocus = document.getElementById("toggleFocus");

  const detectedTotal = document.getElementById("detectedTotal");
  const detectedMouse = document.getElementById("detectedMouse");
  const detectedKeyboard = document.getElementById("detectedKeyboard");
  const detectedFocus = document.getElementById("detectedFocus");

  const blockedTotal = document.getElementById("blockedTotal");
  const blockedMouse = document.getElementById("blockedMouse");
  const blockedKeyboard = document.getElementById("blockedKeyboard");
  const blockedFocus = document.getElementById("blockedFocus");

  const logList = document.getElementById("logList");
  const clearLogBtn = document.getElementById("clearLogBtn");

  let activeTabId = null;
  let activeDomainKey = "";
  let isProtectedPage = false;

  function isProtectedUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return true;
    try {
      const parsed = new URL(rawUrl);
      const proto = parsed.protocol.toLowerCase();
      if (
        proto === "chrome:" ||
        proto === "chrome-extension:" ||
        proto === "edge:" ||
        proto === "about:" ||
        proto === "devtools:" ||
        proto === "view-source:"
      ) {
        return true;
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === "chromewebstore.google.com" ||
        (host === "chrome.google.com" && parsed.pathname.startsWith("/webstore"))
      ) {
        return true;
      }
      return false;
    } catch (_) {
      return true;
    }
  }

  function extractDomainInfo(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "file:") {
        return {
          domainKey: "file://",
          displayHost: "Local File (file://)"
        };
      }
      const host = parsed.hostname ? parsed.hostname.toLowerCase() : "";
      return {
        domainKey: host,
        displayHost: host || rawUrl
      };
    } catch (_) {
      return { domainKey: "", displayHost: "Unknown page" };
    }
  }

  function updateStatusUI(settings) {
    if (isProtectedPage) {
      statusPill.textContent = "Protected Page";
      statusPill.className = "status-pill status-protected";
      protectedBanner.classList.remove("hidden");
      controlsCard.classList.add("disabled");
      togglePaused.disabled = true;
      toggleStrict.disabled = true;
      toggleFocus.disabled = true;
      clearLogBtn.disabled = true;
      return;
    }

    protectedBanner.classList.add("hidden");
    controlsCard.classList.remove("disabled");
    togglePaused.disabled = false;
    toggleStrict.disabled = false;
    toggleFocus.disabled = false;
    clearLogBtn.disabled = false;

    if (settings.paused) {
      statusPill.textContent = "Paused";
      statusPill.className = "status-pill status-paused";
    } else {
      statusPill.textContent = "Active";
      statusPill.className = "status-pill status-active";
    }
  }

  function renderSettings(settings) {
    const normalized = {
      paused: Boolean(settings && settings.paused),
      strictMode: Boolean(settings && settings.strictMode),
      focusShield: Boolean(settings && settings.focusShield)
    };
    togglePaused.checked = normalized.paused;
    toggleStrict.checked = normalized.strictMode;
    toggleFocus.checked = normalized.focusShield;
    updateStatusUI(normalized);
  }

  function makePill(text, extraClass) {
    const span = document.createElement("span");
    span.className = `pill ${extraClass}`;
    span.textContent = text;
    return span;
  }

  function formatCategoryLabel(category) {
    if (category === "mouse") return "Mouse";
    if (category === "keyboard") return "Keyboard";
    if (category === "focus") return "Focus";
    return category;
  }

  function formatScopeLabel(scope) {
    return scope === "element" ? "Element" : "Global";
  }

  function renderTabState(tabState) {
    const counts = (tabState && tabState.counts) || {
      detected: { mouse: 0, keyboard: 0, focus: 0 },
      blocked: { mouse: 0, keyboard: 0, focus: 0 }
    };

    const detM = counts.detected.mouse || 0;
    const detK = counts.detected.keyboard || 0;
    const detF = counts.detected.focus || 0;
    detectedMouse.textContent = String(detM);
    detectedKeyboard.textContent = String(detK);
    detectedFocus.textContent = String(detF);
    detectedTotal.textContent = String(detM + detK + detF);

    const blkM = counts.blocked.mouse || 0;
    const blkK = counts.blocked.keyboard || 0;
    const blkF = counts.blocked.focus || 0;
    blockedMouse.textContent = String(blkM);
    blockedKeyboard.textContent = String(blkK);
    blockedFocus.textContent = String(blkF);
    blockedTotal.textContent = String(blkM + blkK + blkF);

    const entriesObj = (tabState && tabState.entries) || {};
    const entries = Object.values(entriesObj).sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));

    logList.textContent = "";
    if (entries.length === 0) {
      const emptyDiv = document.createElement("div");
      emptyDiv.className = "log-empty";
      emptyDiv.textContent = isProtectedPage
        ? "NashGuard does not inspect browser-protected pages."
        : "No tracking listeners or blocked events recorded on this tab yet.";
      logList.appendChild(emptyDiv);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const entry of entries) {
      const item = document.createElement("div");
      item.className = "log-item";

      const top = document.createElement("div");
      top.className = "log-item-top";

      const eventName = document.createElement("span");
      eventName.className = "log-event-name";
      eventName.textContent = entry.detail || entry.event || "unknown";

      const badges = document.createElement("div");
      badges.className = "log-badges";
      badges.appendChild(
        makePill(formatCategoryLabel(entry.category), `pill-${entry.category}`)
      );
      badges.appendChild(makePill(formatScopeLabel(entry.scope), "pill-scope"));

      if (entry.hook === "inline") {
        badges.appendChild(makePill("Inline", "pill-inline"));
      }
      if (entry.iframe) {
        badges.appendChild(makePill("Iframe", "pill-iframe"));
      }

      top.appendChild(eventName);
      top.appendChild(badges);

      const bottom = document.createElement("div");
      bottom.className = "log-item-bottom";

      const countsSpan = document.createElement("div");
      countsSpan.className = "log-counts";

      const detSpan = document.createElement("span");
      detSpan.textContent = `Listeners: ${entry.detectedCount || 0}`;

      const blkSpan = document.createElement("span");
      blkSpan.className = "count-blocked";
      blkSpan.textContent = `Blocked: ${entry.blockedCount || 0}`;

      countsSpan.appendChild(detSpan);
      countsSpan.appendChild(blkSpan);

      const hookSpan = document.createElement("span");
      hookSpan.textContent = entry.hook === "dom0" ? "DOM0 on*" : entry.hook || "";

      bottom.appendChild(countsSpan);
      bottom.appendChild(hookSpan);

      item.appendChild(top);
      item.appendChild(bottom);
      fragment.appendChild(item);
    }
    logList.appendChild(fragment);
  }

  async function saveDomainSettings() {
    if (isProtectedPage || !activeDomainKey) return;
    const nextSettings = {
      paused: togglePaused.checked,
      strictMode: toggleStrict.checked,
      focusShield: toggleFocus.checked
    };
    updateStatusUI(nextSettings);

    const key = `settings:${activeDomainKey}`;
    await chrome.storage.local.set({ [key]: nextSettings });
    try {
      await chrome.runtime.sendMessage({
        type: "NASHGUARD_PUSH_SETTINGS",
        domainKey: activeDomainKey,
        settings: nextSettings
      });
    } catch (_) {}
  }

  async function init() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      isProtectedPage = true;
      domainLabel.textContent = "No active tab";
      renderSettings(DEFAULT_SETTINGS);
      renderTabState(null);
      return;
    }

    activeTabId = tab.id;
    const rawUrl = tab.url || "";
    isProtectedPage = isProtectedUrl(rawUrl);

    if (isProtectedPage) {
      let label = "Protected page";
      try {
        label = new URL(rawUrl).protocol + "//" + (new URL(rawUrl).hostname || "");
      } catch (_) {}
      domainLabel.textContent = label;
      domainLabel.title = rawUrl;
      renderSettings(DEFAULT_SETTINGS);
      renderTabState(null);
      return;
    }

    const info = extractDomainInfo(rawUrl);
    activeDomainKey = info.domainKey;
    domainLabel.textContent = info.displayHost;
    domainLabel.title = rawUrl;

    const settingsKey = `settings:${activeDomainKey}`;
    const sessionKey = `tab:${activeTabId}`;

    const [localRes, sessionRes] = await Promise.all([
      chrome.storage.local.get(settingsKey),
      chrome.storage.session.get(sessionKey)
    ]);

    renderSettings(localRes[settingsKey] || DEFAULT_SETTINGS);
    renderTabState(sessionRes[sessionKey] || null);
  }

  togglePaused.addEventListener("change", saveDomainSettings);
  toggleStrict.addEventListener("change", saveDomainSettings);
  toggleFocus.addEventListener("change", saveDomainSettings);

  clearLogBtn.addEventListener("click", async () => {
    if (isProtectedPage || activeTabId === null) return;
    try {
      await chrome.runtime.sendMessage({
        type: "NASHGUARD_CLEAR_LOG",
        tabId: activeTabId
      });
    } catch (_) {}
    renderTabState(null);
  });

  // Live updates while popup remains open.
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "session" && activeTabId !== null) {
      const sessionKey = `tab:${activeTabId}`;
      if (Object.prototype.hasOwnProperty.call(changes, sessionKey)) {
        renderTabState(changes[sessionKey].newValue || null);
      }
    }
    if (areaName === "local" && activeDomainKey) {
      const settingsKey = `settings:${activeDomainKey}`;
      if (Object.prototype.hasOwnProperty.call(changes, settingsKey)) {
        renderSettings(changes[settingsKey].newValue || DEFAULT_SETTINGS);
      }
    }
  });

  init();
})();
