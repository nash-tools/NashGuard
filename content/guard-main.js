(function () {
  "use strict";

  // Prevent double-injection in the same realm without leaking onto window.
  const GLOBAL_GUARD_SYMBOL = Symbol.for("nashguard.main.installed.v1");
  if (Object.prototype.hasOwnProperty.call(EventTarget.prototype, GLOBAL_GUARD_SYMBOL)) {
    return;
  }
  Object.defineProperty(EventTarget.prototype, GLOBAL_GUARD_SYMBOL, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false
  });

  // Internal bridge event channels (filtered out from tracking logs).
  const EVT_BRIDGE_READY = "__ng_bridge_ready_v1__";
  const EVT_SYNC_CFG = "__ng_sync_cfg_v1__";
  const EVT_TELEMETRY = "__ng_telemetry_v1__";

  // Cache native prototypes & functions before page scripts can tamper with them.
  const nativeAddEventListener = EventTarget.prototype.addEventListener;
  const nativeRemoveEventListener = EventTarget.prototype.removeEventListener;
  const nativeDispatchEvent = EventTarget.prototype.dispatchEvent;
  const NativeCustomEvent = window.CustomEvent;
  const nativeJSONStringify = JSON.stringify;
  const nativeJSONParse = JSON.parse;
  const nativeDefineProperty = Object.defineProperty;
  const nativeGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const nativeHasAttribute = Element.prototype.hasAttribute;
  const nativeContains = Node.prototype.contains;

  const isIframe = (function () {
    try {
      return window.self !== window.top;
    } catch (_) {
      return true;
    }
  })();

  // Safe defaults before isolated-world storage resolves (zero race window).
  const settings = {
    paused: false,
    strictMode: false,
    focusShield: true
  };

  // Event taxonomy definitions.
  const VIEWPORT_EXIT_EVENTS = new Set([
    "mouseleave",
    "pointerleave",
    "mouseout",
    "pointerout"
  ]);

  const VIEWPORT_ENTRY_EVENTS = new Set([
    "mouseenter",
    "pointerenter",
    "mouseover",
    "pointerover"
  ]);

  const NON_LEFT_BUTTON_EVENTS = new Set([
    "mousedown",
    "mouseup",
    "auxclick",
    "pointerdown",
    "pointerup"
  ]);

  const MOUSE_EVENTS = new Set([
    "mouseleave",
    "mouseenter",
    "pointerleave",
    "pointerenter",
    "mouseout",
    "mouseover",
    "pointerout",
    "pointerover",
    "mousedown",
    "mouseup",
    "auxclick",
    "pointerdown",
    "pointerup",
    "contextmenu"
  ]);

  const KEYBOARD_EVENTS = new Set([
    "keydown",
    "keyup",
    "keypress"
  ]);

  const CLIPBOARD_EVENTS = new Set([
    "copy",
    "paste",
    "cut",
    "beforecopy",
    "beforepaste",
    "beforecut"
  ]);

  const FOCUS_EVENTS = new Set([
    "blur",
    "focus",
    "focusout",
    "visibilitychange",
    "webkitvisibilitychange"
  ]);

  const TRACKED_EVENTS = new Set([
    ...MOUSE_EVENTS,
    ...KEYBOARD_EVENTS,
    ...CLIPBOARD_EVENTS,
    ...FOCUS_EVENTS
  ]);

  const DOM0_EVENT_LIST = [
    "mouseleave",
    "mouseenter",
    "mouseout",
    "mouseover",
    "pointerleave",
    "pointerenter",
    "pointerout",
    "pointerover",
    "mousedown",
    "mouseup",
    "auxclick",
    "contextmenu",
    "keydown",
    "keyup",
    "keypress",
    "copy",
    "paste",
    "cut",
    "beforecopy",
    "beforepaste",
    "beforecut",
    "blur",
    "focus",
    "focusout",
    "visibilitychange"
  ];

  const DOM0_ATTR_LIST = DOM0_EVENT_LIST.map((name) => "on" + name);

  function getCategory(eventType) {
    if (MOUSE_EVENTS.has(eventType)) return "mouse";
    if (KEYBOARD_EVENTS.has(eventType) || CLIPBOARD_EVENTS.has(eventType)) return "keyboard";
    if (FOCUS_EVENTS.has(eventType)) return "focus";
    return null;
  }

  function isGlobalTarget(target) {
    if (!target) return false;
    return (
      target === window ||
      target === document ||
      target === document.documentElement ||
      target === document.body
    );
  }

  function getScope(target) {
    return isGlobalTarget(target) ? "global" : "element";
  }

  function shouldBlockForScope(scope) {
    if (settings.paused) return false;
    if (scope === "global") return true;
    return settings.strictMode === true;
  }

  // Telemetry batching and bridge synchronization.
  let bridgeReady = false;
  let telemetryQueue = [];
  let flushTimer = null;
  const MAX_QUEUE_SIZE = 600;

  function flushTelemetry() {
    flushTimer = null;
    if (!bridgeReady || telemetryQueue.length === 0) return;
    const batch = telemetryQueue;
    telemetryQueue = [];
    try {
      nativeDispatchEvent.call(
        window,
        new NativeCustomEvent(EVT_TELEMETRY, {
          detail: nativeJSONStringify(batch)
        })
      );
    } catch (_) {
      // Ignore dispatch failures on teardown.
    }
  }

  function enqueueTelemetry(item) {
    if (telemetryQueue.length >= MAX_QUEUE_SIZE) {
      telemetryQueue.shift();
    }
    telemetryQueue.push(item);
    if (bridgeReady && flushTimer === null) {
      flushTimer = setTimeout(flushTelemetry, 35);
    }
  }

  function reportDetected(eventType, category, scope, hook) {
    enqueueTelemetry({
      action: "detected",
      event: eventType,
      detail: eventType,
      category: category,
      scope: scope,
      hook: hook,
      iframe: isIframe,
      ts: Date.now()
    });
  }

  function reportBlocked(eventType, detail, category, scope, hook) {
    enqueueTelemetry({
      action: "blocked",
      event: eventType,
      detail: detail || eventType,
      category: category,
      scope: scope,
      hook: hook,
      iframe: isIframe,
      ts: Date.now()
    });
  }

  function applySettings(next) {
    if (!next || typeof next !== "object") return;
    if (typeof next.paused === "boolean") settings.paused = next.paused;
    if (typeof next.strictMode === "boolean") settings.strictMode = next.strictMode;
    if (typeof next.focusShield === "boolean") settings.focusShield = next.focusShield;
  }

  nativeAddEventListener.call(window, EVT_BRIDGE_READY, function () {
    bridgeReady = true;
    flushTelemetry();
  });

  nativeAddEventListener.call(window, EVT_SYNC_CFG, function (ev) {
    try {
      if (ev && typeof ev.detail === "string") {
        applySettings(nativeJSONParse(ev.detail));
      }
    } catch (_) {}
    bridgeReady = true;
    flushTelemetry();
  });

  // Event matching logic (returns null if allowed, or string detail if blocked).
  function isCrossingViewportBoundary(event) {
    const rel = event.relatedTarget;
    if (rel === null || rel === undefined) {
      return true;
    }
    try {
      if (rel !== document && !nativeContains.call(document, rel)) {
        return true;
      }
    } catch (_) {
      return true;
    }
    return false;
  }

  function matchBlockedKeyboardDetail(event) {
    const rawKey = typeof event.key === "string" ? event.key : "";
    const keyLower = rawKey.toLowerCase();
    const code = typeof event.code === "string" ? event.code : "";

    if (event.ctrlKey) {
      if (code === "KeyC" || keyLower === "c") return "Ctrl+C";
      if (code === "KeyV" || keyLower === "v") return "Ctrl+V";
      if (code === "KeyX" || keyLower === "x") return "Ctrl+X";
      if (code === "Insert" || keyLower === "insert") return "Ctrl+Insert";
    }

    if (event.shiftKey) {
      if (code === "Insert" || keyLower === "insert") return "Shift+Insert";
      if (code === "Delete" || keyLower === "delete") return "Shift+Delete";
    }

    if (event.metaKey) {
      if (code === "KeyC" || keyLower === "c") return "Meta+C";
      if (code === "KeyV" || keyLower === "v") return "Meta+V";
      if (code === "KeyX" || keyLower === "x") return "Meta+X";
      if (event.shiftKey && (code === "KeyS" || keyLower === "s")) return "Win+Shift+S";
      if (event.altKey && (code === "KeyR" || keyLower === "r")) return "Win+Alt+R";
      if (code === "KeyS" || keyLower === "s") return "Win+S";
      if (code === "KeyG" || keyLower === "g") return "Win+G";
      if (
        event.shiftKey &&
        (code === "Digit3" || code === "Digit4" || code === "Digit5")
      ) {
        return "ScreenCapture";
      }
    }

    if (keyLower === "alt" || keyLower === "altgraph" || code === "AltLeft" || code === "AltRight") {
      return "Alt";
    }
    if (keyLower === "control" || code === "ControlLeft" || code === "ControlRight") {
      return "Control";
    }
    if (
      keyLower === "meta" ||
      keyLower === "os" ||
      code === "MetaLeft" ||
      code === "MetaRight" ||
      code === "OSLeft" ||
      code === "OSRight"
    ) {
      return "Meta";
    }
    if (keyLower === "escape" || keyLower === "esc" || code === "Escape") {
      return "Escape";
    }
    if (keyLower === "tab" || code === "Tab") {
      return "Tab";
    }
    if (keyLower === "printscreen" || code === "PrintScreen") {
      return "PrintScreen";
    }

    return null;
  }

  // Track initial window entry so the first entry is allowed (giving the impression
  // the user entered the workspace once), while all exits and subsequent re-entries
  // are blocked.
  let firstEntryState = "pending"; // "pending" | "entering" | "completed"
  let firstEntryTimer = null;

  function completeFirstEntry() {
    firstEntryState = "completed";
    if (firstEntryTimer !== null) {
      clearTimeout(firstEntryTimer);
      firstEntryTimer = null;
    }
  }

  function evaluateBlockedEvent(eventType, event) {
    if (settings.paused) return null;

    if (VIEWPORT_EXIT_EVENTS.has(eventType)) {
      if (isCrossingViewportBoundary(event)) {
        completeFirstEntry();
        return eventType;
      }
      return null;
    }

    if (VIEWPORT_ENTRY_EVENTS.has(eventType)) {
      if (!isCrossingViewportBoundary(event)) {
        return null;
      }
      if (firstEntryState === "pending") {
        firstEntryState = "entering";
        firstEntryTimer = setTimeout(completeFirstEntry, 50);
        return null;
      }
      if (firstEntryState === "entering") {
        return null;
      }
      return eventType;
    }

    if (NON_LEFT_BUTTON_EVENTS.has(eventType)) {
      return typeof event.button === "number" && event.button !== 0 ? eventType : null;
    }

    if (eventType === "contextmenu") {
      return "contextmenu";
    }

    if (KEYBOARD_EVENTS.has(eventType)) {
      const keyLabel = matchBlockedKeyboardDetail(event);
      return keyLabel ? `${eventType} (${keyLabel})` : null;
    }

    if (CLIPBOARD_EVENTS.has(eventType)) {
      return eventType;
    }

    if (FOCUS_EVENTS.has(eventType)) {
      return settings.focusShield ? eventType : null;
    }

    return null;
  }

  // Mask MouseEvent.prototype.buttons bitmask to primary left button only (raw & 1) when active.
  (function wrapMouseButtons() {
    const desc = nativeGetOwnPropertyDescriptor(MouseEvent.prototype, "buttons");
    if (!desc || typeof desc.get !== "function") return;
    const nativeButtonsGet = desc.get;
    try {
      nativeDefineProperty(MouseEvent.prototype, "buttons", {
        configurable: true,
        enumerable: desc.enumerable,
        get: function buttons() {
          const raw = nativeButtonsGet.call(this);
          if (settings.paused) return raw;
          return raw & 1;
        }
      });
    } catch (_) {}
  })();

  // Optional Focus / Tab-Switch Shield Document.prototype overrides.
  (function wrapDocumentFocusVisibility() {
    function wrapGetter(prop, shieldedValue) {
      const desc = nativeGetOwnPropertyDescriptor(Document.prototype, prop);
      if (!desc || typeof desc.get !== "function") return;
      const nativeGet = desc.get;
      try {
        nativeDefineProperty(Document.prototype, prop, {
          configurable: true,
          enumerable: desc.enumerable,
          get: function () {
            if (!settings.paused && settings.focusShield) {
              return shieldedValue;
            }
            return nativeGet.call(this);
          }
        });
      } catch (_) {}
    }

    wrapGetter("hidden", false);
    wrapGetter("visibilityState", "visible");
    wrapGetter("webkitHidden", false);
    wrapGetter("webkitVisibilityState", "visible");

    const hasFocusDesc = nativeGetOwnPropertyDescriptor(Document.prototype, "hasFocus");
    if (hasFocusDesc && typeof hasFocusDesc.value === "function") {
      const nativeHasFocus = hasFocusDesc.value;
      try {
        nativeDefineProperty(Document.prototype, "hasFocus", {
          configurable: true,
          enumerable: hasFocusDesc.enumerable,
          writable: hasFocusDesc.writable,
          value: function hasFocus() {
            if (!settings.paused && settings.focusShield) {
              return true;
            }
            return nativeHasFocus.apply(this, arguments);
          }
        });
      } catch (_) {}
    }
  })();

  // Layer 1A: EventTarget.prototype.addEventListener / removeEventListener hooking.
  // Structure: WeakMap<target, Map<type_capture_key, WeakMap<originalListener, { wrapper }>>>
  const listenerStore = new WeakMap();

  function getTargetKeyMap(target, create) {
    let map = listenerStore.get(target);
    if (!map && create) {
      map = new Map();
      listenerStore.set(target, map);
    }
    return map;
  }

  function getTypeListenerMap(target, type, capture, create) {
    const keyMap = getTargetKeyMap(target, create);
    if (!keyMap) return null;
    const key = `${type}:${capture ? "1" : "0"}`;
    let weakMap = keyMap.get(key);
    if (!weakMap && create) {
      weakMap = new WeakMap();
      keyMap.set(key, weakMap);
    }
    return weakMap;
  }

  function parseCaptureOption(options) {
    if (typeof options === "boolean") return options;
    if (options && typeof options === "object") return Boolean(options.capture);
    return false;
  }

  function buildNativeOptions(options, capture) {
    if (!options || typeof options === "boolean") {
      return capture;
    }
    // We enforce `once` manually inside the wrapper so a blocked event doesn't consume a one-shot listener.
    const normalized = {
      capture: capture
    };
    if (options.passive !== undefined) normalized.passive = Boolean(options.passive);
    if (options.signal !== undefined) normalized.signal = options.signal;
    return normalized;
  }

  function invokeOriginalListener(listener, context, event, args) {
    if (typeof listener === "function") {
      return listener.apply(context, args);
    }
    if (listener && typeof listener.handleEvent === "function") {
      return listener.handleEvent(event);
    }
    return undefined;
  }

  EventTarget.prototype.addEventListener = function addEventListener(type, listener, options) {
    if (
      typeof type !== "string" ||
      !TRACKED_EVENTS.has(type) ||
      !listener ||
      (typeof listener !== "function" && typeof listener !== "object")
    ) {
      return nativeAddEventListener.call(this, type, listener, options);
    }

    const capture = parseCaptureOption(options);
    const isOnce = Boolean(options && typeof options === "object" && options.once);
    const perTypeMap = getTypeListenerMap(this, type, capture, true);

    if (perTypeMap.has(listener)) {
      // Duplicate registration of same (target, type, listener, capture) is a no-op per DOM spec.
      return;
    }

    const target = this;
    const category = getCategory(type);
    const scope = getScope(target);

    reportDetected(type, category, scope, "addEventListener");

    const wrapper = function nashguardListenerWrapper(event) {
      const currentScope = getScope(target);
      if (shouldBlockForScope(currentScope)) {
        const blockedDetail = evaluateBlockedEvent(type, event);
        if (blockedDetail) {
          reportBlocked(type, blockedDetail, category, currentScope, "addEventListener");
          return;
        }
      }

      if (isOnce) {
        perTypeMap.delete(listener);
        nativeRemoveEventListener.call(target, type, wrapper, capture);
      }
      return invokeOriginalListener(listener, this, event, arguments);
    };

    perTypeMap.set(listener, wrapper);

    if (options && typeof options === "object" && options.signal && typeof options.signal.addEventListener === "function") {
      nativeAddEventListener.call(
        options.signal,
        "abort",
        function () {
          perTypeMap.delete(listener);
        },
        { once: true }
      );
    }

    return nativeAddEventListener.call(this, type, wrapper, buildNativeOptions(options, capture));
  };

  EventTarget.prototype.removeEventListener = function removeEventListener(type, listener, options) {
    if (
      typeof type === "string" &&
      TRACKED_EVENTS.has(type) &&
      listener &&
      (typeof listener === "function" || typeof listener === "object")
    ) {
      const capture = parseCaptureOption(options);
      const perTypeMap = getTypeListenerMap(this, type, capture, false);
      if (perTypeMap && perTypeMap.has(listener)) {
        const wrapper = perTypeMap.get(listener);
        perTypeMap.delete(listener);
        return nativeRemoveEventListener.call(this, type, wrapper, capture);
      }
    }
    return nativeRemoveEventListener.call(this, type, listener, options);
  };

  // Layer 1B: DOM0 `on*` property setters + inline `on*` attribute wrapping.
  // Tracks original functions assigned to `on*` properties per target so reads return original values.
  const dom0Values = new WeakMap(); // WeakMap<target, Map<prop, { original, wrapper }>>
  const wrappedInlineFns = new WeakSet();
  const discoveredInlineAttrs = new WeakMap(); // WeakMap<Element, Set<attr>>

  function getDom0Map(target, create) {
    let map = dom0Values.get(target);
    if (!map && create) {
      map = new Map();
      dom0Values.set(target, map);
    }
    return map;
  }

  function createDom0Wrapper(target, eventType, originalFn, hookName) {
    const category = getCategory(eventType);
    const wrapper = function nashguardDom0Wrapper(event) {
      const currentScope = getScope(target);
      if (shouldBlockForScope(currentScope)) {
        const blockedDetail = evaluateBlockedEvent(eventType, event);
        if (blockedDetail) {
          reportBlocked(eventType, blockedDetail, category, currentScope, hookName);
          return undefined;
        }
      }
      return originalFn.apply(this, arguments);
    };
    wrappedInlineFns.add(wrapper);
    return wrapper;
  }

  function patchOnProperty(host, propName, eventType) {
    if (!host) return;
    const desc = nativeGetOwnPropertyDescriptor(host, propName);
    if (!desc || typeof desc.set !== "function" || typeof desc.get !== "function") return;
    if (desc.configurable === false) return;

    const nativeGet = desc.get;
    const nativeSet = desc.set;

    try {
      nativeDefineProperty(host, propName, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () {
          const map = getDom0Map(this, false);
          if (map && map.has(propName)) {
            return map.get(propName).original;
          }
          return nativeGet.call(this);
        },
        set: function (fn) {
          const map = getDom0Map(this, true);
          if (typeof fn !== "function") {
            map.delete(propName);
            return nativeSet.call(this, fn);
          }

          if (wrappedInlineFns.has(fn)) {
            return nativeSet.call(this, fn);
          }

          const scope = getScope(this);
          const category = getCategory(eventType);
          reportDetected(eventType, category, scope, "dom0");

          const wrapper = createDom0Wrapper(this, eventType, fn, "dom0");
          map.set(propName, { original: fn, wrapper: wrapper });
          return nativeSet.call(this, wrapper);
        }
      });
    } catch (_) {}
  }

  const dom0Hosts = [
    window,
    typeof Window !== "undefined" ? Window.prototype : null,
    typeof Document !== "undefined" ? Document.prototype : null,
    typeof HTMLBodyElement !== "undefined" ? HTMLBodyElement.prototype : null,
    typeof HTMLElement !== "undefined" ? HTMLElement.prototype : null,
    typeof Element !== "undefined" ? Element.prototype : null
  ];

  for (const eventType of DOM0_EVENT_LIST) {
    const propName = "on" + eventType;
    for (const host of dom0Hosts) {
      patchOnProperty(host, propName, eventType);
    }
  }

  // Inline HTML attribute inspection & safe wrapping (supports Global-only vs Strict Mode).
  function inspectAndWrapInlineAttr(el, attrName, wrapEvenIfElement) {
    if (!el || el.nodeType !== 1) return false;
    let hasAttr = false;
    try {
      hasAttr = nativeHasAttribute.call(el, attrName);
    } catch (_) {
      return false;
    }
    if (!hasAttr) return false;

    const eventType = attrName.slice(2);
    const category = getCategory(eventType);
    if (!category) return false;

    const scope = getScope(el);

    let seenSet = discoveredInlineAttrs.get(el);
    if (!seenSet) {
      seenSet = new Set();
      discoveredInlineAttrs.set(el, seenSet);
    }
    if (!seenSet.has(attrName)) {
      seenSet.add(attrName);
      reportDetected(eventType, category, scope, "inline");
    }

    // Wrap compiled inline handler on Global targets immediately, or on Elements when requested.
    if (scope === "global" || wrapEvenIfElement) {
      try {
        const currentVal = el[attrName];
        if (typeof currentVal === "function" && !wrappedInlineFns.has(currentVal)) {
          const map = getDom0Map(el, true);
          const wrapper = createDom0Wrapper(el, eventType, currentVal, "inline");
          map.set(attrName, { original: currentVal, wrapper: wrapper });
          // Assign via patched or prototype setter; wrappedInlineFns bypasses duplicate dom0 detection.
          el[attrName] = wrapper;
        }
      } catch (_) {}
    }

    return true;
  }

  function scanElementInlineAttrs(el) {
    if (!el || el.nodeType !== 1) return;
    for (const attrName of DOM0_ATTR_LIST) {
      inspectAndWrapInlineAttr(el, attrName, false);
    }
  }

  // Observe DOM additions/attribute changes to detect and wrap inline `on*` attributes early.
  try {
    const observer = new MutationObserver(function (mutations) {
      for (const m of mutations) {
        if (m.type === "attributes" && m.attributeName) {
          if (TRACKED_EVENTS.has(m.attributeName.slice(2))) {
            inspectAndWrapInlineAttr(m.target, m.attributeName, false);
          }
        } else if (m.type === "childList" && m.addedNodes) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) {
              scanElementInlineAttrs(node);
              if (typeof node.querySelectorAll === "function") {
                const descendants = node.querySelectorAll("*");
                for (let i = 0; i < descendants.length; i++) {
                  scanElementInlineAttrs(descendants[i]);
                }
              }
            }
          }
        }
      }
    });
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: DOM0_ATTR_LIST
    });
  } catch (_) {}

  // Scan any nodes already present at startup.
  if (document.documentElement) scanElementInlineAttrs(document.documentElement);
  if (document.body) scanElementInlineAttrs(document.body);

  // Layer 2: Capture-phase safety net for inline HTML attributes.
  // - Global-only Mode: ONLY wraps/stops inline attributes on Global targets (documentElement / body),
  //   NEVER calling stopImmediatePropagation() on child elements so element listeners keep working.
  // - Strict Mode: wraps inline attributes on the path and calls stopImmediatePropagation() when
  //   an inline element attribute exists on the path (or ensures no inline element handler executes).
  function captureInlineSafetyNet(event) {
    if (!event || settings.paused) return;
    const type = event.type;
    if (!TRACKED_EVENTS.has(type)) return;

    const blockedDetail = evaluateBlockedEvent(type, event);
    if (!blockedDetail) return;

    const attrName = "on" + type;
    const category = getCategory(type);

    // Ensure Global targets have their inline attributes wrapped before bubbling reaches them.
    if (document.documentElement) inspectAndWrapInlineAttr(document.documentElement, attrName, false);
    if (document.body) inspectAndWrapInlineAttr(document.body, attrName, false);

    if (!settings.strictMode) {
      // Global-only mode: do not call stopImmediatePropagation() for inner child elements.
      return;
    }

    // Strict Mode: check composedPath for any inline element attributes and stop them in capture phase.
    let path = [];
    try {
      path = typeof event.composedPath === "function" ? event.composedPath() : [];
    } catch (_) {
      path = [];
    }

    let foundUnwrappedInline = false;
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (!node || node.nodeType !== 1) continue;
      if (nativeHasAttribute.call(node, attrName)) {
        const currentVal = node[attrName];
        const wasWrapped = typeof currentVal === "function" && wrappedInlineFns.has(currentVal);
        inspectAndWrapInlineAttr(node, attrName, true);
        if (!wasWrapped) {
          foundUnwrappedInline = true;
          reportBlocked(type, blockedDetail, category, getScope(node), "inline");
        }
      }
    }

    if (foundUnwrappedInline) {
      event.stopImmediatePropagation();
    }
  }

  for (const eventType of TRACKED_EVENTS) {
    nativeAddEventListener.call(window, eventType, captureInlineSafetyNet, true);
  }
})();
