(function () {
  "use strict";

  const EVT_BRIDGE_READY = "__ng_bridge_ready_v1__";
  const EVT_SYNC_CFG = "__ng_sync_cfg_v1__";
  const EVT_TELEMETRY = "__ng_telemetry_v1__";

  const DEFAULT_SETTINGS = {
    paused: false,
    strictMode: false,
    focusShield: false
  };

  /**
   * Resolve the effective domain key for per-domain settings.
   * Uses top-level ancestor origin for iframes (including about:srcdoc) so all
   * frames in a tab share the parent site's configuration seamlessly.
   */
  function resolveDomainKey() {
    try {
      if (window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0) {
        const topOrigin = window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1];
        if (topOrigin === "file://") return "file://";
        try {
          const parsed = new URL(topOrigin);
          if (parsed.hostname) return parsed.hostname.toLowerCase();
        } catch (_) {}
      }

      if (window.location.hostname) {
        return window.location.hostname.toLowerCase();
      }

      if (window.location.protocol === "file:") {
        return "file://";
      }

      if (document.referrer) {
        const ref = new URL(document.referrer);
        if (ref.protocol === "file:") return "file://";
        if (ref.hostname) return ref.hostname.toLowerCase();
      }
    } catch (_) {}

    return "unknown";
  }

  const domainKey = resolveDomainKey();
  const storageKey = `settings:${domainKey}`;

  function normalizeSettings(raw) {
    return {
      paused: Boolean(raw && raw.paused),
      strictMode: Boolean(raw && raw.strictMode),
      focusShield: Boolean(raw && raw.focusShield)
    };
  }

  function pushSettingsToMain(settings) {
    try {
      window.dispatchEvent(
        new CustomEvent(EVT_SYNC_CFG, {
          detail: JSON.stringify(normalizeSettings(settings))
        })
      );
    } catch (_) {}
  }

  // Forward telemetry batches from MAIN world to the MV3 service worker.
  window.addEventListener(EVT_TELEMETRY, function (ev) {
    if (!ev || typeof ev.detail !== "string") return;
    let items;
    try {
      items = JSON.parse(ev.detail);
    } catch (_) {
      return;
    }
    if (!Array.isArray(items) || items.length === 0) return;

    try {
      chrome.runtime.sendMessage(
        {
          type: "NASHGUARD_TELEMETRY",
          domainKey: domainKey,
          items: items
        },
        function () {
          // Consume lastError silently if service worker is waking or tab is closing.
          void chrome.runtime.lastError;
        }
      );
    } catch (_) {}
  });

  // Notify guard-main.js that the isolated telemetry listener is attached.
  try {
    window.dispatchEvent(new CustomEvent(EVT_BRIDGE_READY));
  } catch (_) {}

  // Fetch initial per-domain settings immediately on startup.
  try {
    chrome.storage.local.get(storageKey, function (result) {
      if (chrome.runtime.lastError) return;
      const saved = result && result[storageKey] ? result[storageKey] : DEFAULT_SETTINGS;
      pushSettingsToMain(saved);
    });
  } catch (_) {}

  // Sync live setting updates from popup without page reload.
  try {
    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== "local") return;
      if (Object.prototype.hasOwnProperty.call(changes, storageKey)) {
        const next = changes[storageKey].newValue || DEFAULT_SETTINGS;
        pushSettingsToMain(next);
      }
    });
  } catch (_) {}

  // Fast-path message listener for explicit setting pushes from popup/background.
  try {
    chrome.runtime.onMessage.addListener(function (message) {
      if (!message || message.type !== "NASHGUARD_SETTINGS_UPDATE") return;
      if (message.domainKey === domainKey && message.settings) {
        pushSettingsToMain(message.settings);
      }
    });
  } catch (_) {}
})();
