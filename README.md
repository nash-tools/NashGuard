# NashGuard — Anti-Tracking Chrome Extension (Manifest V3)

**NashGuard** is a standalone Google Chrome (Windows 11) Manifest V3 extension that detects and blocks intrusive website tracking of keyboard shortcuts/modifiers, non-left mouse clicks, viewport exits, clipboard actions, and optional focus/tab-switch events—while preserving all native Chrome and Windows 11 behaviors.

---

## Features

- **Dual-World MV3 Injection (`document_start`):**
  - `content/guard-main.js` (`world: "MAIN"`) intercepts `addEventListener`, `removeEventListener`, DOM0 `on*` setters, inline HTML `on*` attributes, `MouseEvent.prototype.buttons`, and `Document` visibility/focus getters before page scripts execute.
  - `content/bridge-isolated.js` (`world: "ISOLATED"`) syncs per-domain settings immediately from `chrome.storage.local` without page reloads and forwards batched telemetry to `background.js`.
- **Native Behavior Preserved:** Never calls `event.preventDefault()`. Native Chrome right-click menus, `Ctrl+C`/`V`/`X`, `Tab`, `Alt+Tab`, `Win` key, `PrintScreen`, `Escape`, left-clicks, internal hover menus, and scrolling continue working normally.
- **Scope Modes:**
  - **Global-only Mode (default):** Blocks listeners attached to `window`, `document`, `document.documentElement`, and `document.body`, leaving element-level UI components functional.
  - **Strict Mode (All Elements):** Blocks tracking across both Global targets and all child DOM elements (including capture-phase `stopImmediatePropagation()` for inline element attributes).
- **Dynamic Toolbar Warning Badge:**
  - `OFF` (Gray `#6B7280`): Paused on current domain
  - `KM` (Red `#DC2626`): Both Keyboard/Clipboard and Mouse tracking detected
  - `K` (Amber `#D97706`): Keyboard/Clipboard tracking only
  - `M` (Blue `#2563EB`): Mouse tracking only
  - *(blank)*: Clean page or browser-protected page (`chrome://`, `edge://`, `about:`, Chrome Web Store)
- **Live Inspection Popup:** Separate **Listeners Detected** vs. **Events Blocked** counters, live event log with category/scope/hook/iframe tags, instant per-domain toggles, and **Clear Log**.

---

## Installation (Windows 11 — Google Chrome)

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Toggle **Developer mode** ON (top-right corner).
3. Click **Load unpacked**.
4. Select the folder:
   `D:\GitHub\nas-tools\NashGuard`
5. Pin **NashGuard** to the Chrome toolbar from the Extensions jigsaw icon so the live warning badge is always visible.

---

## Running the Verification Sandbox (`test/test.html`)

### Option A — One-Key F5 Run & Debug (Antigravity IDE / VS Code)
1. Open `D:\GitHub\nas-tools\NashGuard` in Antigravity IDE.
2. Press **`F5`** (**Run & Debug NashGuard (Chromium + Test Sandbox)**, or choose **Microsoft Edge** from the Run & Debug dropdown).
   *(Note: Recent branded Google Chrome releases ignore the `--load-extension` CLI flag, so the F5 launch config targets Playwright Chromium / Microsoft Edge for automated extension sideloading, while manual **Load unpacked** in `chrome://extensions` works in Google Chrome.)*
3. The `Start NashGuard Test Server` pre-launch task starts `python -m http.server 8080 --bind 127.0.0.1` if port `8080` is not already listening, then opens the debug browser with NashGuard pre-loaded at `http://127.0.0.1:8080/test/test.html`.

### Option B — Local HTTP Server (Manual)
1. Open PowerShell or Command Prompt in `D:\GitHub\nas-tools\NashGuard`:
   ```powershell
   cd D:\GitHub\nas-tools\NashGuard
   python -m http.server 8080
   ```
2. Open Chrome and navigate to:
   `http://localhost:8080/test/test.html`

### Option C — Direct `file://` URL
1. Open `chrome://extensions`, find **NashGuard**, and click **Details**.
2. Enable **Allow access to file URLs**.
3. Open `file:///D:/GitHub/nas-tools/NashGuard/test/test.html` in Chrome.

---

## Manual Verification Checklist

### 1. Badge States (`K`, `M`, `KM`, `OFF`, Blank)
- [ ] **Blank (`""`):** Open `chrome://extensions` or `chrome://settings`. Confirm the badge is blank and the popup displays **"Protected browser page — NashGuard inactive"** with disabled toggles.
- [ ] **`KM` (Red):** Open `test/test.html`. Confirm the toolbar badge shows `KM` on a red background because both Mouse and Keyboard/Clipboard global listeners are registered.
- [ ] **`K` (Amber):** Test or inspect a page with only Keyboard/Clipboard listeners (or verify in DevTools console on `about:blank` / a minimal page with only `window.addEventListener('keydown', () => {})`) and confirm badge shows `K` (amber).
- [ ] **`M` (Blue):** On a minimal page with only `window.addEventListener('mouseleave', () => {})`, confirm badge shows `M` (blue).
- [ ] **`OFF` (Gray):** Open the NashGuard popup on `test/test.html` and toggle **Pause on this site** ON. Confirm the badge immediately switches to `OFF` (gray) and status pill shows `Paused`.

### 2. Mouse Protection & Native Behavior
- [ ] Move the cursor into the window for the **first** time: confirm the initial `mouseenter` / `mouseover` entry is allowed. Then move the cursor outside the Chrome window and back inside multiple times: confirm `window.mouseleave` / `document.mouseleave` / boundary `mouseout` exits **and all subsequent re-entries** do **not** appear in section 1's log, while `Events Blocked (Mouse)` increments in the popup.
- [ ] Hover over **"Hover me (internal menu must stay open)"**: confirm the dropdown opens and internal `mouseover` logs cleanly.
- [ ] Right-click anywhere on `test/test.html` (except the inline child box in Strict Mode): confirm Chrome's native context menu **opens**, while `DOM0 document.oncontextmenu` and `body oncontextmenu` do **not** fire.
- [ ] Hold the **Right** mouse button and move the cursor: confirm `Live event.buttons` reads `0` when active, and reads `2` when **Pause on this site** is ON.
- [ ] Hold the **Left** mouse button and move the cursor: confirm `Live event.buttons` reads `1`, Left Click Test button increments, and Scroll Box scrolls normally.

### 3. Keyboard, Clipboard & `removeEventListener`
- [ ] Focus the textarea and type normal text: confirm all normal letters work and reach the page.
- [ ] Press `Alt`, `Control`, `Win`/`Meta`, `Escape`, `Tab`, `PrintScreen`, and `Ctrl+C` / `Ctrl+V` / `Ctrl+X`: confirm native copy/paste/tab/OS behavior works, while Section 3's log does **not** record those keys or `copy`/`paste`/`cut` events and the popup logs entries like `keydown (Alt)` and `keydown (Ctrl+C)`.
- [ ] Click **Test removeEventListener** and type normal keys: confirm the removable listener stops firing after removal.

### 4. Global-Only vs. Strict Mode
- [ ] With **Strict Mode (All Elements)** **OFF** (default): focus `#elementTrackerBox` and press `Alt` or `Escape` -> element listener fires; select text in `#inlineChildBox` and press `Ctrl+C` -> inline child `oncopy` fires, while `<body>` inline `oncopy` remains blocked.
- [ ] Toggle **Strict Mode (All Elements)** **ON** (no page reload): repeat the same actions on `#elementTrackerBox` and `#inlineChildBox` -> both element and inline child handlers are now blocked.

### 5. Focus / Tab-Switch Shield
- [ ] **Focus / Tab-Switch Shield** is **ON by default** (so Snipping Tool `Win+Shift+S` / `PrintScreen` overlays and tab switches do not expose focus loss): click outside Chrome or switch tabs -> `hidden` stays `false`, `visibilityState` stays `"visible"`, `hasFocus()` stays `true`, and `blur`/`focus`/`focusout`/`visibilitychange` are blocked and logged under `Focus` without changing `K`/`M`/`KM` badge logic.
- [ ] Toggle **Focus / Tab-Switch Shield** **OFF** (no reload): switch tabs or click outside Chrome -> `blur`, `visibilitychange`, `document.hidden === true`, and `document.hasFocus() === false` behave natively.

### 6. Iframe Aggregation, Clear Log & Service Worker Resilience
- [ ] Click inside the **Embedded `srcdoc` Iframe** and press `Alt` / right-click -> confirm the popup live log shows `Iframe`-tagged entries aggregated under the same tab.
- [ ] Click **Clear Log** in the popup -> confirm counters reset to `0`, log clears, and badge resets (staying `OFF` if currently paused).
- [ ] In `chrome://extensions`, click **Inspect views: service worker** (or wait ~30s until the MV3 worker goes inactive), then trigger an event on `test/test.html` and reopen the popup -> confirm previous counts and entries persisted via `chrome.storage.session`.
- [ ] Reload `test/test.html` -> confirm session log resets cleanly for the new navigation.
