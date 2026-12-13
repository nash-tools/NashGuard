"use strict";

const DEFAULT_SETTINGS = {
  paused: false,
  strictMode: false,
  focusShield: false
};

const BADGE_COLORS = {
  OFF: "#6B7280",
  KM: "#DC2626",
  K: "#D97706",
  M: "#2563EB"
};

const MAX_LOG_ENTRIES = 250;

// In-memory per-tab mutex to serialize concurrent top-frame + iframe updates
// before reading/writing authoritative state in chrome.storage.session.
const tabMutexes = new Map();

function withTabLock(tabId, fn) {
  const prev = tabMutexes.get(tabId) || Promise.resolve();
  const next = prev.then(fn, fn).finally(() => {
    if (tabMutexes.get(tabId) === next) {
      tabMutexes.delete(tabId);
    }
  });
  tabMutexes.set(tabId, next);
  return next;
}

function tabSessionKey(tabId) {
  return `tab:${tabId}`;
}

function settingsStorageKey(domainKey) {
  return `settings:${domainKey}`;
}

function createEmptyTabState(domainKey) {
  return {
    domainKey: domainKey || "",
    counts: {
      detected: { mouse: 0, keyboard: 0, focus: 0 },
      blocked: { mouse: 0, keyboard: 0, focus: 0 }
    },
    scopeFlags: {
      global: { mouse: false, keyboard: false },
      element: { mouse: false, keyboard: false }
    },
    entries: {}
  };
}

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

function extractDomainKeyFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "file:") return "file://";
    return parsed.hostname ? parsed.hostname.toLowerCase() : "";
  } catch (_) {
    return "";
  }
}

async function getDomainSettings(domainKey) {
  if (!domainKey) return { ...DEFAULT_SETTINGS };
  const key = settingsStorageKey(domainKey);
  const res = await chrome.storage.local.get(key);
  const raw = res && res[key];
  return {
    paused: Boolean(raw && raw.paused),
    strictMode: Boolean(raw && raw.strictMode),
    focusShield: Boolean(raw && raw.focusShield)
  };
}

async function getTabState(tabId, fallbackDomainKey) {
  const key = tabSessionKey(tabId);
  const res = await chrome.storage.session.get(key);
  if (res && res[key]) {
    return res[key];
  }
  return createEmptyTabState(fallbackDomainKey || "");
}

async function saveTabState(tabId, state) {
  const key = tabSessionKey(tabId);
  await chrome.storage.session.set({ [key]: state });
}

function computeBadgeSpec(tabState, settings, protectedPage) {
  if (protectedPage) {
    return { text: "", color: null };
  }
  if (settings && settings.paused) {
    return { text: "OFF", color: BADGE_COLORS.OFF };
  }
  if (!tabState) {
    return { text: "", color: null };
  }

  const strict = Boolean(settings && settings.strictMode);
  const flags = tabState.scopeFlags || {
    global: { mouse: false, keyboard: false },
    element: { mouse: false, keyboard: false }
  };

  const hasMouse = Boolean(
    flags.global.mouse || (strict && flags.element.mouse)
  );
  const hasKeyboard = Boolean(
    flags.global.keyboard || (strict && flags.element.keyboard)
  );

  if (hasKeyboard && hasMouse) {
    return { text: "KM", color: BADGE_COLORS.KM };
  }
  if (hasKeyboard) {
    return { text: "K", color: BADGE_COLORS.K };
  }
  if (hasMouse) {
    return { text: "M", color: BADGE_COLORS.M };
  }
  return { text: "", color: null };
}

async function applyBadgeToTab(tabId, spec) {
  try {
    await chrome.action.setBadgeText({ tabId, text: spec.text });
    await chrome.action.setBadgeTextColor({ tabId, color: "#FFFFFF" });
    if (spec.color) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: spec.color });
    }
  } catch (_) {
    // Tab may have closed while updating badge.
  }
}

async function refreshTabBadge(tabId, knownUrl) {
  let tabUrl = knownUrl;
  if (!tabUrl) {
    try {
      const tab = await chrome.tabs.get(tabId);
      tabUrl = tab ? tab.url : "";
    } catch (_) {
      return;
    }
  }

  const protectedPage = isProtectedUrl(tabUrl);
  if (protectedPage) {
    await applyBadgeToTab(tabId, { text: "", color: null });
    return;
  }

  const domainKey = extractDomainKeyFromUrl(tabUrl);
  const [settings, tabState] = await Promise.all([
    getDomainSettings(domainKey),
    getTabState(tabId, domainKey)
  ]);

  const spec = computeBadgeSpec(tabState, settings, false);
  await applyBadgeToTab(tabId, spec);
}

function mergeTelemetryIntoState(state, domainKey, items) {
  if (!state.domainKey && domainKey) {
    state.domainKey = domainKey;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const category = item.category;
    if (category !== "mouse" && category !== "keyboard" && category !== "focus") {
      continue;
    }

    const action = item.action === "blocked" ? "blocked" : "detected";
    const scope = item.scope === "element" ? "element" : "global";
    const hook = typeof item.hook === "string" ? item.hook : "addEventListener";
    const eventName = typeof item.event === "string" ? item.event : "";
    const detail = typeof item.detail === "string" ? item.detail : eventName;
    const iframe = Boolean(item.iframe);
    const ts = typeof item.ts === "number" ? item.ts : Date.now();

    if (action === "detected") {
      state.counts.detected[category] = (state.counts.detected[category] || 0) + 1;
    } else {
      state.counts.blocked[category] = (state.counts.blocked[category] || 0) + 1;
    }

    if (category === "mouse" || category === "keyboard") {
      state.scopeFlags[scope][category] = true;
    }

    const entryKey = `${detail}|${category}|${scope}|${hook}|${iframe ? 1 : 0}`;
    if (!state.entries[entryKey]) {
      const keys = Object.keys(state.entries);
      if (keys.length >= MAX_LOG_ENTRIES) {
        // Evict the oldest entry to keep session storage bounded.
        let oldestKey = keys[0];
        let oldestTs = state.entries[oldestKey].lastTs || 0;
        for (let i = 1; i < keys.length; i++) {
          const k = keys[i];
          if ((state.entries[k].lastTs || 0) < oldestTs) {
            oldestTs = state.entries[k].lastTs || 0;
            oldestKey = k;
          }
        }
        delete state.entries[oldestKey];
      }

      state.entries[entryKey] = {
        event: eventName,
        detail: detail,
        category: category,
        scope: scope,
        hook: hook,
        iframe: iframe,
        detectedCount: 0,
        blockedCount: 0,
        lastTs: ts
      };
    }

    const entry = state.entries[entryKey];
    if (action === "detected") {
      entry.detectedCount += 1;
    } else {
      entry.blockedCount += 1;
    }
    if (ts > entry.lastTs) {
      entry.lastTs = ts;
    }
  }
}

// Handle incoming telemetry from top frame and embedded iframes.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "NASHGUARD_TELEMETRY") {
    const tabId = sender && sender.tab && typeof sender.tab.id === "number" ? sender.tab.id : null;
    if (tabId === null || tabId < 0) return false;

    const tabUrl = sender.tab.url || "";
    const topDomain = extractDomainKeyFromUrl(tabUrl) || message.domainKey || "";
    const items = Array.isArray(message.items) ? message.items : [];
    if (items.length === 0) return false;

    withTabLock(tabId, async () => {
      const state = await getTabState(tabId, topDomain);
      mergeTelemetryIntoState(state, topDomain, items);
      await saveTabState(tabId, state);

      const settings = await getDomainSettings(state.domainKey || topDomain);
      const spec = computeBadgeSpec(state, settings, isProtectedUrl(tabUrl));
      await applyBadgeToTab(tabId, spec);
    });
    return false;
  }

  if (message.type === "NASHGUARD_CLEAR_LOG") {
    const tabId = message.tabId;
    if (typeof tabId !== "number" || tabId < 0) {
      sendResponse({ ok: false });
      return false;
    }
    withTabLock(tabId, async () => {
      let tabUrl = "";
      try {
        const tab = await chrome.tabs.get(tabId);
        tabUrl = tab ? tab.url : "";
      } catch (_) {}

      const domainKey = extractDomainKeyFromUrl(tabUrl);
      await chrome.storage.session.set({
        [tabSessionKey(tabId)]: createEmptyTabState(domainKey)
      });
      await refreshTabBadge(tabId, tabUrl);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === "NASHGUARD_PUSH_SETTINGS") {
    const { domainKey, settings } = message;
    if (!domainKey || !settings) {
      sendResponse({ ok: false });
      return false;
    }
    (async () => {
      const tabs = await chrome.tabs.query({});
      await Promise.all(
        tabs.map(async (tab) => {
          if (typeof tab.id !== "number") return;
          if (extractDomainKeyFromUrl(tab.url) !== domainKey) return;
          try {
            await chrome.tabs.sendMessage(tab.id, {
              type: "NASHGUARD_SETTINGS_UPDATE",
              domainKey,
              settings
            });
          } catch (_) {}
          await refreshTabBadge(tab.id, tab.url);
        })
      );
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});

// Refresh badges across matching tabs whenever per-domain settings change.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  const changedDomains = [];
  for (const key of Object.keys(changes)) {
    if (key.startsWith("settings:")) {
      changedDomains.push(key.slice("settings:".length));
    }
  }
  if (changedDomains.length === 0) return;

  const domainSet = new Set(changedDomains);
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (typeof tab.id !== "number") continue;
      const d = extractDomainKeyFromUrl(tab.url);
      if (domainSet.has(d)) {
        refreshTabBadge(tab.id, tab.url);
      }
    }
  });
});

// Clear session data and reset badge on top-level navigation / reload.
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "loading") {
    const tabUrl = changeInfo.url || (tab && tab.url) || "";
    withTabLock(tabId, async () => {
      await chrome.storage.session.remove(tabSessionKey(tabId));
      await refreshTabBadge(tabId, tabUrl);
    });
  } else if (changeInfo.url) {
    refreshTabBadge(tabId, changeInfo.url);
  }
});

// Ensure badge reflects current tab when switching tabs.
chrome.tabs.onActivated.addListener(({ tabId }) => {
  refreshTabBadge(tabId);
});

// Clean up tab session storage when tab is closed.
chrome.tabs.onRemoved.addListener((tabId) => {
  withTabLock(tabId, async () => {
    await chrome.storage.session.remove(tabSessionKey(tabId));
  });
});
