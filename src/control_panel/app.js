/* Smart Greenhouse Control Panel — Carbon Minimal Controller */
(() => {
  const LIVE_WIDGETS = [
    { id: "scene3d", label: "3D view" },
    { id: "liveevents", label: "Live events" },
    { id: "probes", label: "Metrics" },
    { id: "tiles", label: "Tiles" },
  ];

  const STREAMS = [
    { id: "mosquitto", label: "mosquitto" },
    { id: "nginx_onem2m", label: "nginx" },
    { id: "docker_monitoring", label: "docker" },
    { id: "ubuntu_auth", label: "auth" },
    { id: "sensor01", label: "sensor01" },
    { id: "sensor02b", label: "sensor02b" },
    { id: "bridge", label: "bridge" },
  ];

  // Grafana and Node-RED live on the same host as this page
  const PAGE_HOST = location.hostname || "127.0.0.1";
  if (PAGE_HOST !== "127.0.0.1") {
    for (const el of document.querySelectorAll("[href*='127.0.0.1']")) {
      for (const a of [...el.attributes]) {
        if (a.value.includes("//127.0.0.1:")) el.setAttribute(a.name, a.value.replace("//127.0.0.1:", `//${PAGE_HOST}:`));
      }
    }
  }

  const GRAFANA_DASH_BASE = `http://${PAGE_HOST}:3000/d/greenhouse/greenhouse-security-monitoring?orgId=1`;

  const EMBEDS = {
    grafana: {
      probeId: "grafana_3000",
      iframeId: "iframe-grafana",
      offlineId: "embed-grafana-offline",
      reloadBtnId: "btn-grafana-reload",
      retryBtnId: "btn-grafana-retry",
      url: `${GRAFANA_DASH_BASE}&kiosk`,
    },
    nodered: {
      probeId: "nodered_1880",
      iframeId: "iframe-nodered",
      offlineId: "embed-nodered-offline",
      reloadBtnId: "btn-nodered-reload",
      retryBtnId: "btn-nodered-retry",
      url: `http://${PAGE_HOST}:1880/`,
    },
  };

  const DEFAULT_PREFS = {
    widgets: { scene3d: true, liveevents: true, probes: true, tiles: true },
    streams: {
      mosquitto: true,
      nginx_onem2m: true,
      docker_monitoring: true,
      ubuntu_auth: true,
      sensor01: true,
      sensor02b: true,
      bridge: true,
    },
    activeStream: "mosquitto",
  };

  let PREFS = loadPrefs();
  let LAST_STATE = null;
  let LAST_STREAMS = {};

  /* State poll */
  let POLL = null; // the running one, so polls never overlap
  let POLL_FAILS = 0;
  let PANEL_OFFLINE = false;

  /* Live event stream and feed */
  // Readings and refusals have their own limits, so about 24 readings a minute never push a denial out
  const FEED_ROWS = { accepted: 150, failed: 50, other: 100 };
  const FEED = [];
  const ACCEPTED_STAGES = ["broker", "bridge", "platform"];
  const ACCEPTED_TEXT = { broker: "published", bridge: "forwarded", platform: "stored" };
  let STREAM = null;
  let STREAM_UP = false;
  let STREAM_RETRY = 0;
  let FEED_TIMER = 0;
  let FEED_DRAWN = 0;

  /* Host-only Defense Check controls */
  const CHECK_RESULTS = new Map(); // id -> {ok, detail}
  let CHECK_SUMMARY = "";
  let CHECK_SEEN = "";
  let CHECK_CATALOG = [];
  let CHECK_RUNNING = null;
  let CHECK_ERROR = "";

  /* Log viewer state */
  let LOG_AUTO_FOLLOW = true;
  let LOG_PAUSED = false;
  let LOG_QUERY = "";
  let LOG_PROGRAMMATIC_SCROLL = false;
  let LAST_LOG_RENDER_KEY = "";
  let STREAM_SHOWN = "";

  /* Scene / tab / embed state */
  let SCENE_INIT = false;
  let CURRENT_TAB = "live";
  let DOC_LOADED = false;
  let DOC_WANTED = "";
  let GRAFANA_KIOSK = true;
  const EMBED_LOADED = { grafana: false, nodered: false };

  const DOCS = new Set([...document.querySelectorAll("#doc-seg [data-doc]")].map(btn => btn.dataset.doc));
  const REPO_FILES = "https://github.com/tariqaq/secure-greenhouse-iot-lab/blob/main/";

  /* Export modal state */
  let EXPORT_OPENER = null;
  const EXPORT_CFG = {
    tab: "csv",
    csv: {
      timestamp_format: "iso_utc",
      packaging: "single_csv",
      max_rows: 500,
    },
    pdf: {
      paper: "A4",
      max_log_rows: 10,
    },
  };

  function loadPrefs() {
    try {
      const raw = localStorage.getItem("gh_netbug_prefs_v1");
      if (!raw) return structuredClone(DEFAULT_PREFS);
      const p = JSON.parse(raw);
      return {
        widgets: { ...DEFAULT_PREFS.widgets, ...(p.widgets || {}) },
        streams: { ...DEFAULT_PREFS.streams, ...(p.streams || {}) },
        activeStream: p.activeStream || "mosquitto",
      };
    } catch {
      return structuredClone(DEFAULT_PREFS);
    }
  }

  function savePrefs() {
    try { localStorage.setItem("gh_netbug_prefs_v1", JSON.stringify(PREFS)); } catch {}
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function setTxt(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  // Writes a label with the word ESP32 in bold, only when it changed
  function setHw(el, text) {
    const html = esc(text).replace(/ESP32/g, '<b class="hw">ESP32</b>');
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  function setDot(id, tone) {
    const el = document.getElementById(id);
    if (el) el.className = `dot ${tone}`;
  }

  // Brings a list to new HTML but keeps its elements: focus, hover and a press survive the poll
  function setList(el, html) {
    if (!el || el.listHtml === html) return;
    el.listHtml = html;
    const next = document.createElement("template");
    next.innerHTML = html;
    syncNodes(el, next.content);
  }

  function syncNodes(from, to) {
    const old = [...from.childNodes];
    const next = [...to.childNodes];
    next.forEach((node, i) => {
      const cur = old[i];
      if (!cur) from.append(node);
      else if (cur.nodeName !== node.nodeName) cur.replaceWith(node);
      else if (node.nodeType !== Node.ELEMENT_NODE) {
        if (cur.data !== node.data) cur.data = node.data;
      } else {
        for (const a of [...cur.attributes]) if (!node.hasAttribute(a.name)) cur.removeAttribute(a.name);
        for (const a of node.attributes) if (cur.getAttribute(a.name) !== a.value) cur.setAttribute(a.name, a.value);
        syncNodes(cur, node);
      }
    });
    old.slice(next.length).forEach(node => node.remove());
  }

  function parseTimestampMs(val) {
    if (val == null || val === "") return null;
    if (typeof val === "number" && Number.isFinite(val)) {
      return val > 1e12 ? val : val * 1000;
    }
    const num = Number(val);
    if (Number.isFinite(num) && String(val).trim() !== "") {
      return num > 1e12 ? num : num * 1000;
    }
    const parsed = Date.parse(String(val));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function isFreshTelemetry(t, lastSeenMap, key, maxAgeMs = 30000) {
    const rawTs = lastSeenMap?.[key] ?? t?.ts;
    const ms = parseTimestampMs(rawTs);
    if (ms == null) return false;
    return (Date.now() - ms) <= maxAgeMs;
  }

  function formatBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function getEmbedTargetUrl(key) {
    if (key === "grafana") {
      return GRAFANA_KIOSK ? `${GRAFANA_DASH_BASE}&kiosk` : GRAFANA_DASH_BASE;
    }
    return EMBEDS[key]?.url || "";
  }

  /* ========================================================================
     Tab Switching & Seamless Embedded Workspaces (Grafana / Node-RED)
     ======================================================================== */
  function syncEmbedWorkspace(key) {
    const cfg = EMBEDS[key];
    if (!cfg) return;
    const pMap = Object.fromEntries((LAST_STATE?.probes || []).map(p => [p.id, p]));
    const probe = pMap[cfg.probeId];
    const iframe = document.getElementById(cfg.iframeId);
    const offline = document.getElementById(cfg.offlineId);

    if (!probe) {
      if (PANEL_OFFLINE && !EMBED_LOADED[key]) {
        offline?.classList.remove("hidden");
        iframe?.classList.add("hidden");
      }
      return;
    }

    const isUp = Boolean(probe.up);
    const isActiveTab = CURRENT_TAB === key;
    if (isUp) {
      offline?.classList.add("hidden");
      iframe?.classList.remove("hidden");
      if (isActiveTab && !EMBED_LOADED[key] && iframe) {
        loadEmbed(key, iframe, getEmbedTargetUrl(key));
      }
    } else {
      offline?.classList.remove("hidden");
      iframe?.classList.add("hidden");
    }
  }

  // The frame stays unseen until its page has loaded and settled, then fades in (motion.css)
  const EMBED_SETTLE = {};
  function loadEmbed(key, iframe, url) {
    EMBED_LOADED[key] = true;
    clearTimeout(EMBED_SETTLE[key]);
    iframe.classList.remove("is-ready");
    iframe.parentElement.classList.add("is-loading");
    iframe.onload = () => {
      if (iframe.getAttribute("src") === "about:blank") return;
      clearTimeout(EMBED_SETTLE[key]);
      EMBED_SETTLE[key] = setTimeout(() => {
        iframe.classList.add("is-ready");
        iframe.parentElement.classList.remove("is-loading");
      }, 350);
    };
    // A tab only passed over does not start its page: these block the main thread while they load
    PAGE_CHANGE.then(() => {
      EMBED_SETTLE[key] = setTimeout(() => {
        if (CURRENT_TAB === key) iframe.src = url;
        else EMBED_LOADED[key] = false;
      }, 120);
    });
  }

  function reloadEmbed(key) {
    const cfg = EMBEDS[key];
    if (!cfg) return;
    const iframe = document.getElementById(cfg.iframeId);
    if (!iframe) return;
    const targetUrl = getEmbedTargetUrl(key);
    iframe.classList.remove("is-ready");
    iframe.src = "about:blank";
    requestAnimationFrame(() => loadEmbed(key, iframe, targetUrl));
  }

  function toggleGrafanaKiosk() {
    GRAFANA_KIOSK = !GRAFANA_KIOSK;
    const btn = document.getElementById("btn-grafana-kiosk");
    btn?.setAttribute("aria-pressed", String(!GRAFANA_KIOSK));
    const iframe = document.getElementById("iframe-grafana");
    if (iframe) {
      const targetUrl = getEmbedTargetUrl("grafana");
      if (EMBED_LOADED.grafana) {
        loadEmbed("grafana", iframe, targetUrl);
      }
    }
  }

  // Settles when the page change is over; heavy loading waits for it, so no frame drops
  let PAGE_CHANGE = Promise.resolve();

  // While a page change runs the browser hit-tests nothing: a click on the header or in Customize still counts
  window.addEventListener("click", e => {
    if (e.target !== document.documentElement) return;
    const hit = [...document.querySelectorAll(".nav .tab, .nav .wordmark, .nav .quick-pill, #cust-pop:not(.hidden) :is(.sw, button)")].find(el => {
      const r = el.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
    });
    if (!hit) return;
    e.stopPropagation();
    hit.focus({ preventScroll: true });
    hit.click();
  }, true);

  // The header answers at once; the page follows as one cross-fade. A newer click skips the running one
  function switchTab(tab) {
    if (tab === CURRENT_TAB) return;
    CURRENT_TAB = tab;
    document.body.classList.remove("first-load");
    document.querySelectorAll(".tab[data-tab]").forEach(btn => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    movePill();
    if (document.startViewTransition) {
      const change = document.startViewTransition(showView);
      change.ready.catch(() => {});
      PAGE_CHANGE = change.finished.catch(() => {});
    } else {
      showView();
      document.getElementById(`view-${tab}`)?.classList.add("view-enter");
    }
  }

  // Rows of buttons scroll on narrow windows: bring the active one into view
  function showActive(row, active) {
    if (!active) return;
    const end = active.offsetLeft + active.offsetWidth;
    if (active.offsetLeft < row.scrollLeft || end > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2 });
    }
  }

  function movePill() {
    const tabs = document.querySelector(".tabs");
    const active = tabs.querySelector(".tab.active");
    const pill = tabs.querySelector(".tab-pill");
    pill.style.width = `${active.offsetWidth}px`;
    pill.style.transform = `translateX(${active.offsetLeft}px)`;
    showActive(tabs, active);
  }

  // Sizes change with the window and when the font arrives; the pill glides only after its first place
  function watchPill() {
    const tabs = document.querySelector(".tabs");
    const sizes = new ResizeObserver(movePill);
    [tabs, ...tabs.querySelectorAll(".tab")].forEach(el => sizes.observe(el));
    requestAnimationFrame(() => requestAnimationFrame(() => tabs.classList.add("pill-live")));
  }
  watchPill();

  // The first document is fetched while the page is idle, so Docs does not pop in after its fade
  setTimeout(() => {
    if (!DOC_LOADED) {
      DOC_LOADED = true;
      loadDoc("docs/PROPOSAL_SMART_GREENHOUSE.md");
    }
  }, 2000);

  // The page blocks fade up once, at the first load only (index.html sets the class before the first paint)
  setTimeout(() => document.body.classList.remove("first-load"), 700);

  // Behind the other tabs: the World picture at 48 x 27, softened and darkened once. Dusk colours without one
  function paintBackdrop() {
    const canvas = document.getElementById("backdrop");
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const sharp = document.createElement("canvas");
    sharp.width = width;
    sharp.height = height;
    const draw = sharp.getContext("2d");
    const world = document.body.dataset.scene !== "minimal" && PREFS.widgets.scene3d;
    if (!world || !window.Greenhouse3D?.snapshot?.(draw, width, height)) {
      const dusk = draw.createLinearGradient(0, 0, 0, height);
      [[0, "#1b2233"], [0.45, "#3a3346"], [0.6, "#5a4438"], [0.68, "#232a20"], [1, "#121510"]]
        .forEach(([stop, colour]) => dusk.addColorStop(stop, colour));
      draw.fillStyle = dusk;
      draw.fillRect(0, 0, width, height);
    }
    ctx.filter = "blur(1.5px)";
    // Drawn a little larger, so the blur does not fade out at the edges
    ctx.drawImage(sharp, -3, -3, width + 6, height + 6);
    ctx.filter = "none";
    ctx.fillStyle = "rgba(10, 11, 13, 0.55)";
    ctx.fillRect(0, 0, width, height);
    // The scrollbar column cannot show the picture, so it takes the mean colour of the right edge
    const edge = ctx.getImageData(width - 1, 0, 1, height).data;
    const mean = [0, 1, 2].map(k => Math.round(edge.reduce((sum, v, i) => (i % 4 === k ? sum + v : sum), 0) / height));
    document.documentElement.style.setProperty("--edge-colour", `rgb(${mean.join(", ")})`);
  }

  // Always shows the latest tab, also when clicks came faster than the transitions
  function showView() {
    const tab = CURRENT_TAB;
    // Before Live is hidden: its last picture can only be taken while it is still there
    if (document.body.dataset.tab === "live" && tab !== "live") paintBackdrop();
    document.body.dataset.tab = tab;
    document.body.classList.remove("scene-fade", "is-scrolled");
    const shell = document.getElementById("app-shell");
    shell?.classList.toggle("wide-view", tab === "grafana" || tab === "nodered");
    document.querySelectorAll(".view").forEach(v => {
      v.classList.toggle("active", v.id === `view-${tab}`);
    });

    if (tab === "live") scheduleLayout();
    if (tab === "logs") {
      LOG_AUTO_FOLLOW = true;
      LOG_PAUSED = false;
      const pb = document.getElementById("btn-log-pause");
      if (pb) pb.textContent = "Pause";
      document.getElementById("jump")?.classList.add("hidden");
      renderLogs({ forceScrollBottom: true });
      scrollLogsToBottom({ reenableFollow: true });
    }
    if (tab === "grafana" || tab === "nodered") {
      syncEmbedWorkspace(tab);
    }
    if (tab === "docs" && !DOC_LOADED) {
      DOC_LOADED = true;
      loadDoc("docs/PROPOSAL_SMART_GREENHOUSE.md");
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    if (tab === "live") {
      updateInsets();
      syncScroll();
      // Draws one frame now, so the page change shows the scene and not an old picture
      window.Greenhouse3D?.resize?.();
    }
  }

  /* ========================================================================
     Live Page Layout: the 3D view fills the window behind the interface
     ======================================================================== */
  const WIDE = window.matchMedia("(min-width: 1100px)");
  let LAYOUT_TIMER = 0;
  const EV_FEED = 96; // px, the feed below 1100px (styles.css)
  let EV_COLLAPSED = document.body.classList.contains("events-collapsed");

  // What is out of sight takes no focus
  function syncEvents() {
    document.getElementById("ev-panel").inert = EV_COLLAPSED && WIDE.matches;
    document.getElementById("ev-feed").inert = EV_COLLAPSED;
    const btn = document.getElementById("ev-collapse");
    btn.setAttribute("aria-expanded", String(!EV_COLLAPSED));
    btn.setAttribute("aria-label", EV_COLLAPSED ? "Expand events" : "Collapse events");
  }

  function setEventsCollapsed(collapsed) {
    EV_COLLAPSED = collapsed;
    document.body.classList.toggle("events-collapsed", collapsed);
    try { localStorage.setItem("gh_events_collapsed", collapsed ? "1" : "0"); } catch {}
    syncEvents();
    if (WIDE.matches) document.getElementById(collapsed ? "ev-expand" : "ev-collapse").focus({ preventScroll: true });
  }

  // The part of the window the interface covers at scroll position 0
  function updateInsets() {
    if (CURRENT_TAB !== "live" || !PREFS.widgets.scene3d) return;
    const box = sel => document.querySelector(sel).getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const y = window.scrollY;
    let top = box(".nav").bottom;
    let left = 0;
    let right = 0;
    const events = document.querySelector("#view-live .ev-dock:not(.hidden)");
    if (WIDE.matches) {
      // The camera column stands right under the readings
      document.querySelector("#view-live .chart-bar").style.top = `${Math.round(box(".hero-r").bottom + y + 20)}px`;
      // The same area with Events open or collapsed, so the camera stays still
      if (events) left = events.getBoundingClientRect().right;
      right = width - box("#view-live .chart-bar").left;
      // The labels keep inside this area: unless heading and readings are far apart, it starts below
      // what reaches into it. Beside Events that is only the heading
      const l = box(".hero-l");
      const r = box(".hero-r");
      if (r.left - l.right < 1100) {
        const parts = [...document.querySelectorAll(".hero-l > *, .hero-r")].map(el => el.getBoundingClientRect());
        const inside = parts.filter(p => p.right > left + 4 && p.left < width - right - 4);
        top = Math.max(top, ...inside.map(p => p.bottom + y + 8));
      }
    } else {
      top = box(".chart-bar").bottom + y;
    }
    let under = document.querySelector("#view-live .lower").getBoundingClientRect().top;
    if (!WIDE.matches && events) {
      // Events lies at the bottom: always count its top with the feed open, so the camera stays still
      const head = document.getElementById("ev-panel").offsetHeight - document.getElementById("ev-feed").offsetHeight;
      const gap = parseFloat(getComputedStyle(document.querySelector("#view-live .chart-bar")).marginBottom);
      under = Math.max(box(".chart-bar").bottom + gap, events.getBoundingClientRect().bottom - head - EV_FEED);
    }
    const bottom = Math.max(64, window.innerHeight - under - y); // free of the scroll cue
    window.Greenhouse3D?.setInsets?.({ top, right, bottom, left });
  }

  // Header blur once content is under it; a rail fades where the lower content reaches it
  function syncScroll() {
    if (CURRENT_TAB !== "live") return;
    document.body.classList.toggle("is-scrolled", window.scrollY > 8);
    // Device labels fade out as the lower content rises over the scene, so none shines through a panel
    const shown = Math.max(0, 1 - window.scrollY / (window.innerHeight * 0.35));
    const labels = document.getElementById("three-labels");
    labels.style.opacity = shown;
    labels.style.visibility = shown ? "" : "hidden";
    const low = document.querySelector("#view-live .lower").getBoundingClientRect();
    // Both groups of the right column go together, once the lower content reaches the lower one
    const bar = document.querySelector("#view-live .chart-bar").getBoundingClientRect();
    const out = WIDE.matches && low.top < bar.bottom + 12 && bar.right > low.left && bar.left < low.right;
    document.querySelectorAll("#view-live .rail").forEach(rail => rail.classList.toggle("out", out));
  }

  function scheduleLayout() {
    clearTimeout(LAYOUT_TIMER);
    LAYOUT_TIMER = setTimeout(() => { updateInsets(); syncScroll(); }, 150);
  }

  function watchLayout() {
    const sizes = new ResizeObserver(scheduleLayout);
    document.querySelectorAll(".nav, .hero, .hero-r, .chart-bar, .live-first, .rail-r, .ev-dock, .ev-panel").forEach(el => sizes.observe(el));
    window.addEventListener("resize", scheduleLayout);
    window.addEventListener("scroll", syncScroll, { passive: true });
    syncEvents();
    WIDE.addEventListener("change", syncEvents);
    document.getElementById("ev-collapse").addEventListener("click", () => setEventsCollapsed(!EV_COLLAPSED));
    document.getElementById("ev-expand").addEventListener("click", () => setEventsCollapsed(false));
    document.getElementById("scroll-cue").addEventListener("click", () => {
      const lower = document.querySelector("#view-live .lower").getBoundingClientRect();
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      // All of it if it fits under the header
      const from = Math.max(document.querySelector(".nav").offsetHeight + 16, Math.min(window.innerHeight * 0.4, window.innerHeight - lower.height));
      window.scrollTo({ top: lower.top + window.scrollY - from, behavior: still ? "instant" : "smooth" });
    });
    document.fonts.ready.then(scheduleLayout);
  }

  /* ========================================================================
     Customize Popover
     ======================================================================== */
  function renderCustomizePop() {
    const wEl = document.getElementById("cust-widgets");
    const sEl = document.getElementById("cust-streams");
    if (wEl) {
      wEl.innerHTML = LIVE_WIDGETS.map(w => `
        <div class="pop-row">
          <span>${esc(w.label)}</span>
          <label class="sw">
            <input type="checkbox" aria-label="${esc(w.label)}" data-pref-group="widgets" data-pref-key="${w.id}" ${PREFS.widgets[w.id] ? "checked" : ""} />
            <span class="sw-track"></span>
          </label>
        </div>
      `).join("");
    }
    if (sEl) {
      sEl.innerHTML = STREAMS.map(s => `
        <div class="pop-row">
          <span style="font-family:var(--mono,monospace)">${esc(s.label)}</span>
          <label class="sw">
            <input type="checkbox" aria-label="${esc(s.label)}" data-pref-group="streams" data-pref-key="${s.id}" ${PREFS.streams[s.id] ? "checked" : ""} />
            <span class="sw-track"></span>
          </label>
        </div>
      `).join("");
    }
  }

  function changePrefs(change) {
    const scene = PREFS.widgets.scene3d;
    change();
    savePrefs();
    if (scene === PREFS.widgets.scene3d || !document.startViewTransition) applyPrefs();
    else document.startViewTransition(applyPrefs).ready.catch(() => {});
  }

  function applyPrefs() {
    for (const w of LIVE_WIDGETS) {
      document.querySelectorAll(`[data-widget="${w.id}"]`).forEach(el => {
        el.classList.toggle("hidden", !PREFS.widgets[w.id]);
      });
    }
    document.body.classList.toggle("no-scene", !PREFS.widgets.scene3d);
    scheduleLayout();
    renderLogSeg();
    renderLogs();
    if (CURRENT_TAB === "live") {
      requestAnimationFrame(() => window.Greenhouse3D?.resize?.());
    }
  }

  /* ========================================================================
     Logs Auto-Scroll & Jump-to-Latest State Machine
     ======================================================================== */
  // Mosquitto starts its lines with Unix seconds
  function readableLine(line) {
    return line.replace(/^\d{10}(?=:)/, s => new Date(s * 1000).toLocaleString("sv-SE"));
  }

  function formatLogLine(line) {
    let s = esc(readableLine(line));
    s = s.replace(/^(\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[^\s]*)/, '<span class="log-ts">$1</span>');
    let cls = "log-line";
    if (/error|fail(?!2ban)|denied|reject|refused|critical|alert/i.test(line)) cls += " log-err";
    else if (/warn|timeout|disconnect|retry/i.test(line)) cls += " log-warn";
    else if (/forwarded|connected|active|started|2001|200 OK/i.test(line)) cls += " log-ok";
    return `<div class="${cls}">${s}</div>`;
  }

  function scrollLogsToBottom({ reenableFollow = true } = {}) {
    const box = document.getElementById("log");
    const jump = document.getElementById("jump");
    if (reenableFollow) {
      LOG_AUTO_FOLLOW = true;
    }
    jump?.classList.add("hidden");
    if (!box) return;
    LOG_PROGRAMMATIC_SCROLL = true;
    box.scrollTop = box.scrollHeight;
    requestAnimationFrame(() => {
      if (LOG_AUTO_FOLLOW && !LOG_PAUSED && box) {
        box.scrollTop = box.scrollHeight;
        jump?.classList.add("hidden");
      }
      requestAnimationFrame(() => {
        LOG_PROGRAMMATIC_SCROLL = false;
      });
    });
  }

  function renderLogSeg() {
    const enabled = STREAMS.filter(s => PREFS.streams[s.id]);
    if (enabled.length && !PREFS.streams[PREFS.activeStream]) {
      PREFS.activeStream = enabled[0].id;
    }
    const seg = document.getElementById("log-seg");
    if (!seg) return;
    setList(seg, enabled.map(s => {
      const cnt = (LAST_STREAMS[s.id] || []).length;
      const active = PREFS.activeStream === s.id ? " active" : "";
      return `<button class="seg-btn${active}" type="button" role="tab" data-stream="${s.id}">${esc(s.label)}<span class="seg-cnt">${cnt}</span></button>`;
    }).join(""));
    if (seg.clientWidth && STREAM_SHOWN !== PREFS.activeStream) {
      STREAM_SHOWN = PREFS.activeStream;
      showActive(seg, seg.querySelector(".active"));
    }
  }

  function renderLogs({ forceScrollBottom = false, forceRender = false } = {}) {
    const box = document.getElementById("log");
    const empty = document.getElementById("log-empty");
    const jump = document.getElementById("jump");
    if (!box) return;

    if (LOG_PAUSED && !forceRender && !forceScrollBottom) {
      return;
    }

    const raw = LAST_STREAMS[PREFS.activeStream] || [];
    const q = LOG_QUERY.trim().toLowerCase();
    const lines = q ? raw.filter(l => `${l}\n${readableLine(l)}`.toLowerCase().includes(q)) : raw;

    const renderKey = `${PREFS.activeStream}\0${q}\0${lines.length}\0${lines[0] || ""}\0${lines[lines.length - 1] || ""}`;

    if (!lines.length) {
      LAST_LOG_RENDER_KEY = renderKey;
      box.innerHTML = "";
      empty?.classList.remove("hidden");
      jump?.classList.add("hidden");
      return;
    }
    empty?.classList.add("hidden");

    const contentChanged = forceRender || forceScrollBottom || renderKey !== LAST_LOG_RENDER_KEY;
    if (contentChanged) {
      const prevScrollTop = box.scrollTop;
      LAST_LOG_RENDER_KEY = renderKey;
      LOG_PROGRAMMATIC_SCROLL = true;
      box.innerHTML = lines.map(formatLogLine).join("");

      if (forceScrollBottom || (LOG_AUTO_FOLLOW && !LOG_PAUSED)) {
        if (forceScrollBottom) LOG_AUTO_FOLLOW = true;
        box.scrollTop = box.scrollHeight;
        jump?.classList.add("hidden");
        requestAnimationFrame(() => {
          if (LOG_AUTO_FOLLOW && !LOG_PAUSED) {
            box.scrollTop = box.scrollHeight;
            jump?.classList.add("hidden");
          }
          requestAnimationFrame(() => {
            LOG_PROGRAMMATIC_SCROLL = false;
          });
        });
      } else {
        box.scrollTop = prevScrollTop;
        const distFromBottom = box.scrollHeight - box.scrollTop - box.clientHeight;
        if (distFromBottom > 32) {
          jump?.classList.remove("hidden");
        } else {
          jump?.classList.add("hidden");
        }
        requestAnimationFrame(() => {
          LOG_PROGRAMMATIC_SCROLL = false;
        });
      }
    } else if (forceScrollBottom) {
      scrollLogsToBottom({ reenableFollow: true });
    }
  }

  /* ========================================================================
     Pipeline Health State Machine (ALL Toggle Combinations)
     ======================================================================== */
  // Sensor processes as this page first saw them: a new one has 30 s to send its first reading
  const FIRST_SEEN = {};
  function isSensorLive(key, d) {
    const proc = d.processes?.[key];
    if (!proc?.running) {
      delete FIRST_SEEN[key];
      return false;
    }
    if (FIRST_SEEN[key]?.pid !== proc.pid) FIRST_SEEN[key] = { pid: proc.pid, at: Date.now() };
    return Date.now() - FIRST_SEEN[key].at < 30000 || isFreshTelemetry(d.telemetry?.[key], d.last_seen_ts, key, 30000);
  }

  // Since when a reading could reach Mobius: the 20 s without one count from there, also after an outage.
  // 0 when the page opened on a running pipeline
  let PATH_SINCE = null;
  function isUndelivered(d, pathReady) {
    if (!pathReady) PATH_SINCE = Date.now();
    else PATH_SINCE ??= 0;
    const { last_ts: last, started_ts: started } = d.bridge || {};
    if (!pathReady || (last == null && started == null)) return false;
    // Without newer readings nothing waits for delivery: a sensor stopped
    if (last != null && Math.max(0, ...Object.values(d.last_seen_ts || {})) < last + 5) return false;
    return Date.now() > Math.max((last || 0) * 1000 + 20000, (started || 0) * 1000 + 30000, PATH_SINCE + 20000);
  }

  function computePipelineState(d) {
    const isEsp32 = d.mode === "esp32";
    const procs = d.processes || {};
    const vm = d.vm_stats || {};
    const host = d.host_stats || {};
    const tel = d.telemetry || {};
    const lastSeen = d.last_seen_ts || {};
    const pMap = Object.fromEntries((d.probes || []).map(p => [p.id, p]));

    const mosqSvc = String(host.mosquitto_service || "").toLowerCase();
    const brokerProbeUp = Boolean(pMap.mosquitto_8883?.up);
    const brokerUp = brokerProbeUp && mosqSvc !== "stopped";
    const vmOnline = Boolean(vm.online);
    const nginxUp = Boolean(pMap.nginx_8443?.up);

    const esp32Fresh = isEsp32 && isFreshTelemetry(tel.sensor01, lastSeen, "sensor01", 30000);
    const sensor01Running = isEsp32 ? esp32Fresh : isSensorLive("sensor01", d);
    const sensor02bRunning = isSensorLive("sensor02b", d);
    const bridgeRunning = Boolean(procs.bridge?.running);
    const activeSensors = (sensor01Running ? 1 : 0) + (sensor02bRunning ? 1 : 0);

    const undelivered = isUndelivered(d, brokerUp && vmOnline && nginxUp && bridgeRunning && activeSensors > 0);

    let pipelineStatus = "streaming";
    let tone = "ok";
    let headline = "Telemetry streaming.";
    let sub = "2/2 sensors · bridge on";

    if (!brokerUp) {
      pipelineStatus = "broker_down";
      tone = "down";
      headline = "Broker offline.";
      sub = mosqSvc === "stopped" ? "Mosquitto service stopped" : "Mosquitto unreachable";
    } else if (!vmOnline || !nginxUp) {
      pipelineStatus = "degraded";
      tone = "down";
      headline = "Platform degraded.";
      sub = !vmOnline ? "VM unreachable" : "Nginx unreachable";
    } else if (activeSensors === 0) {
      pipelineStatus = "sensors_offline";
      tone = "down";
      headline = "Sensors offline.";
      sub = `0/2 sensors · bridge ${bridgeRunning ? "idle" : "stopped"}`;
    } else if (undelivered) {
      pipelineStatus = "undelivered";
      tone = "down";
      headline = "Readings not delivered.";
      sub = "Mobius unreachable";
    } else if (activeSensors === 2 && !bridgeRunning) {
      pipelineStatus = "bridge_paused";
      tone = "lag";
      headline = "Bridge stopped.";
      sub = "2/2 sensors · bridge stopped";
    } else if (activeSensors === 1) {
      pipelineStatus = "partial";
      tone = "lag";
      headline = "Partial telemetry.";
      const liveZone = sensor01Running ? (isEsp32 ? "ESP32" : "sensor01") : "sensor02b";
      const offZone = sensor01Running ? "sensor02b" : (isEsp32 ? "ESP32" : "sensor01");
      sub = `${liveZone} live · ${offZone} offline · bridge ${bridgeRunning ? "on" : "stopped"}`;
    } else {
      pipelineStatus = "streaming";
      tone = "ok";
      headline = "Telemetry streaming.";
      sub = "2/2 sensors · bridge on";
    }

    return {
      isEsp32,
      esp32Fresh,
      sensor01Running,
      sensor02bRunning,
      bridgeRunning,
      activeSensors,
      brokerUp,
      vmOnline,
      nginxUp,
      undelivered,
      pMap,
      pipelineStatus,
      tone,
      headline,
      sub,
    };
  }

  /* Helper to update unboxed probe cell */
  function setProbe(id, val, sub, tone = "") {
    const el = document.getElementById(id);
    if (!el) return;
    const v = el.querySelector('[data-role="val"]');
    const s = el.querySelector('[data-role="sub"]');
    if (v) {
      v.textContent = val;
      v.className = `p-v${tone ? " " + tone : ""}`;
    }
    if (s) s.textContent = sub;
  }

  /* ========================================================================
     Main 1-Second Poll
     ======================================================================== */
  function poll() {
    POLL ??= readState().finally(() => { POLL = null; });
    return POLL;
  }

  // After a command: a poll that started before it may still bring the old state
  async function refresh() {
    await POLL;
    await poll();
  }

  async function readState() {
    try {
      const res = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showState(await res.json());
      POLL_FAILS = 0;
    } catch (err) {
      // A single failed poll changes nothing; a second one in a row, or 5 s without an answer, does
      POLL_FAILS += err.name === "TimeoutError" ? 2 : 1;
      if (POLL_FAILS >= 2 && !PANEL_OFFLINE) showPanelOffline();
    }
  }

  function setPanelOffline(off) {
    PANEL_OFFLINE = off;
    document.body.classList.toggle("panel-offline", off);
    ["btn-start-all", "btn-stop-all", "sw-esp32"].forEach(id => { document.getElementById(id).disabled = off; });
  }

  function showPanelOffline() {
    setPanelOffline(true);
    LAST_STATE = null;
    CHECK_RUNNING = null;
    setTxt("headline", "Panel offline.");
    setDot("sub-dot", "down");
    setTxt("sub-text", "/api/state unreachable");
    for (const short of ["s01", "s02b"]) {
      document.getElementById(`hero-${short}`).classList.add("is-offline");
      setTxt(`hero-${short}-temp`, "--.-°C");
      document.getElementById(`hero-${short}-hum`).innerHTML = `--.-% <span class="bm-unit">RH</span>`;
      setTxt(`val-${short}`, "--.-°C · --.-%");
      const sub = document.getElementById(`hero-${short}-sub`);
      sub.textContent = short === "s02b" ? "Virtual sim offline" : "offline";
      sub.className = "bm-sub";
    }
    setTxt("val-bridge", "--");
    for (const short of ["s01", "s02b", "bridge"]) {
      document.getElementById(`row-${short}`).classList.add("is-offline");
      setDot(`dot-${short}`, "down");
      const badge = document.getElementById(`badge-${short}`);
      badge.textContent = short === "s02b" ? "Virtual sim offline" : "offline";
      badge.className = "row-state";
      const sw = document.getElementById(`sw-${short}`);
      sw.checked = false;
      sw.disabled = true;
    }
    ["r-mosq", "r-nginx", "r-vmcpu", "r-vmram", "r-hram", "r-docker"].forEach(id => setProbe(id, "--", "offline"));
    for (const id of ["tile-sensors", "tile-vm", "tile-sec", "tile-logs"]) {
      setTxt(`${id}-val`, "--");
      setTxt(`${id}-sub`, "offline");
      setDot(`${id}-dot`, "down");
    }
    setTxt("sys-vm-uptime", "offline");
    setTxt("sys-host-mosq", "offline");
    ["sys-vm-cpu", "sys-vm-ram", "sys-vm-disk", "sys-host-cpu", "sys-host-ram"].forEach(id => setTxt(id, "--%"));
    ["sys-vm-load", "sys-vm-ram-sub", "sys-vm-disk-sub", "sys-host-cores", "sys-host-ram-sub"].forEach(id => setTxt(id, "offline"));
    ["sys-vm-services", "sys-vm-docker", "sys-endpoints"].forEach(id =>
      setList(document.getElementById(id), '<div class="sys-row"><div class="sys-row-s">Panel offline</div></div>'));
    syncEmbedWorkspace("grafana");
    syncEmbedWorkspace("nodered");
    renderCounts();
    renderChecks();
    window.Greenhouse3D?.update?.({
      sensor01Running: false,
      sensor02bRunning: false,
      bridgeRunning: false,
      brokerUp: false,
      vmOnline: false,
      nginxUp: false,
      sensor01: { check: null },
      pipelineStatus: "panel_offline",
    });
  }

  function showState(d) {
    if (PANEL_OFFLINE) setPanelOffline(false);
    LAST_STATE = d;

    const procs = d.processes || {};
    const vm = d.vm_stats || {};
    const host = d.host_stats || {};
    const br = d.bridge || { forwarded: 0, rejected: 0 };
    const brCounts = `${br.forwarded} forwarded · ${br.rejected} denied${br.failed ? ` · ${br.failed} not delivered` : ""}`;
    const st = computePipelineState(d);

    // Minimal Carbon hero headline & subtle dot + monospace sub
    const hl = document.getElementById("headline");
    const subDot = document.getElementById("sub-dot");
    const subText = document.getElementById("sub-text");
    if (hl) hl.textContent = st.headline;
    if (subDot) subDot.className = `dot ${st.tone}`;
    if (subText) setHw(subText, st.sub);

    // Hero per-sensor metrics (plain understated monospace live/offline text)
    const heroSpecs = [
      { short: "s01", key: "sensor01", active: st.sensor01Running, isHw: st.isEsp32 },
      { short: "s02b", key: "sensor02b", active: st.sensor02bRunning, isHw: false },
    ];
    for (const spec of heroSpecs) {
      const t = d.telemetry?.[spec.key];
      const card = document.getElementById(`hero-${spec.short}`);
      const tempEl = document.getElementById(`hero-${spec.short}-temp`);
      const humEl = document.getElementById(`hero-${spec.short}-hum`);
      const subEl = document.getElementById(`hero-${spec.short}-sub`);

      if (card) card.classList.toggle("is-offline", !spec.active);

      if (tempEl) {
        tempEl.textContent = t && t.temperature != null ? `${Number(t.temperature).toFixed(1)}°C` : "--.-°C";
      }
      if (humEl) {
        humEl.innerHTML = t && t.hum != null
          ? `${Number(t.hum).toFixed(1)}% <span class="bm-unit">RH</span>`
          : `--.-% <span class="bm-unit">RH</span>`;
      }
      if (subEl) {
        if (spec.isHw) {
          setHw(subEl, spec.active ? "ESP32 live" : "ESP32 awaiting");
          subEl.className = `bm-sub ${spec.active ? "ok" : "lag"}`;
        } else {
          setHw(subEl, spec.active ? "Virtual sim live" : "Virtual sim offline");
          subEl.className = spec.active ? "bm-sub ok" : "bm-sub";
        }
      }
    }

    // 6-col unboxed probe strip
    const mosqP = st.pMap.mosquitto_8883;
    const ngP = st.pMap.nginx_8443;
    setProbe("r-mosq", st.brokerUp ? (mosqP.latency_ms == null ? "UP" : `${mosqP.latency_ms}ms`) : "DOWN", st.brokerUp ? "" : "offline", st.brokerUp ? "ok" : "down");
    setProbe("r-nginx", ngP?.up ? (ngP.latency_ms == null ? "UP" : `${ngP.latency_ms}ms`) : "DOWN", ngP?.up ? "" : "offline", ngP?.up ? "ok" : "down");
    setProbe("r-vmcpu", vm.online ? `${Math.round(vm.cpu_pct || 0)}%` : "--%", vm.online ? `load ${(vm.load_avg || "0").split(" ")[0]}` : "offline", vm.online ? "ok" : "down");
    const vmRamPct = vm.ram_pct ?? (vm.ram_total_mb ? Math.round((vm.ram_used_mb || 0) * 100 / vm.ram_total_mb) : 0);
    setProbe("r-vmram", vm.online ? `${Math.round(vmRamPct)}%` : "--%", vm.online ? `${vm.ram_used_mb || 0} MB` : "2048 MB", !vm.online ? "down" : (vmRamPct >= 85 ? "lag" : "ok"));
    setProbe("r-hram", `${Math.round(host.ram_pct || 0)}%`, `${host.ram_used_gb || 0}/${host.ram_total_gb || 0} GB`, (host.ram_pct || 0) >= 88 ? "lag" : "");
    const dkList = vm.docker || [];
    const dkUp = dkList.filter(c => {
      const s = typeof c === "string" ? (c.split("|")[1] || "") : (c.status || "");
      return /^up\b/i.test(s) || /running/i.test(s);
    }).length;
    setProbe("r-docker", vm.online ? `${dkUp}/3` : "0/3", "", !vm.online ? "down" : (dkUp >= 3 ? "ok" : "lag"));

    // 2x2 Summary Tiles (accurate counts & subtle health dots)
    const tSensV = document.getElementById("tile-sensors-val");
    const tSensS = document.getElementById("tile-sensors-sub");
    const bridgeLabel = st.bridgeRunning ? (st.activeSensors === 0 ? "idle" : "on") : "stopped";
    if (tSensV) tSensV.textContent = `${st.activeSensors}/2 sensors · Bridge ${bridgeLabel}`;
    if (tSensS) tSensS.textContent = brCounts;
    const sensTone = st.undelivered ? "down" : (st.activeSensors === 2 && st.bridgeRunning) ? "ok" : (st.activeSensors === 0 ? "down" : "lag");
    setDot("tile-sensors-dot", sensTone);

    const svcEntries = Object.entries(vm.services || {});
    const svcTotal = svcEntries.length || 7;
    const svcUp = svcEntries.filter(([, v]) => v === "active").length;
    const tVmV = document.getElementById("tile-vm-val");
    const tVmS = document.getElementById("tile-vm-sub");
    if (tVmV) tVmV.textContent = vm.online ? `${svcUp} / ${svcTotal} active` : "VM offline";
    if (tVmS) tVmS.textContent = vm.online ? `Up ${vm.uptime}` : "";
    setDot("tile-vm-dot", !vm.online ? "down" : (svcUp === svcTotal && dkUp >= 3 ? "ok" : "lag"));

    const p1883Open = Boolean(st.pMap.mosquitto_1883?.up);
    const grafUp = Boolean(st.pMap.grafana_3000?.up);
    const nrUp = Boolean(st.pMap.nodered_1880?.up);
    const tSecV = document.getElementById("tile-sec-val");
    const tSecS = document.getElementById("tile-sec-sub");
    if (tSecV) {
      if (p1883Open) tSecV.textContent = "Port 1883 open";
      else if (!st.brokerUp || !st.nginxUp) tSecV.textContent = "Endpoint down";
      else if (!grafUp || !nrUp) tSecV.textContent = "Tunnel down";
      else tSecV.textContent = "Endpoints OK";
    }
    if (tSecS) {
      tSecS.textContent = `1883 ${p1883Open ? "OPEN" : "closed"} · Grafana ${grafUp ? "up" : "down"} · Node-RED ${nrUp ? "up" : "down"}`;
    }
    const secTone = (p1883Open || !st.brokerUp || !st.nginxUp) ? "down" : ((!grafUp || !nrUp) ? "lag" : "ok");
    setDot("tile-sec-dot", secTone);

    const totalLogs = Object.values(d.log_streams || {}).reduce((a, b) => a + (b?.length || 0), 0);
    const tLogsV = document.getElementById("tile-logs-val");
    const tLogsS = document.getElementById("tile-logs-sub");
    if (tLogsV) tLogsV.textContent = `${totalLogs} lines`;
    if (tLogsS) {
      const histCnt = d.telemetry_history_count ?? 0;
      tLogsS.textContent = `${histCnt} readings`;
    }
    setDot("tile-logs-dot", totalLogs > 0 ? "ok" : "lag");

    // Sensors View (.sw switches + understated monospace live/offline/stopped status)
    const swEsp = document.getElementById("sw-esp32");
    if (swEsp && swEsp.checked !== st.isEsp32) swEsp.checked = st.isEsp32;

    const sRows = [
      { key: "sensor01", short: "s01", hwLocked: st.isEsp32, active: st.sensor01Running },
      { key: "sensor02b", short: "s02b", hwLocked: false, active: st.sensor02bRunning },
      { key: "bridge", short: "bridge", hwLocked: false, active: st.bridgeRunning },
    ];
    for (const item of sRows) {
      const procRunning = Boolean(procs[item.key]?.running);
      const rowEl = document.getElementById(`row-${item.short}`);
      const dot = document.getElementById(`dot-${item.short}`);
      const badge = document.getElementById(`badge-${item.short}`);
      const sw = document.getElementById(`sw-${item.short}`);
      const val = document.getElementById(`val-${item.short}`);

      if (rowEl) rowEl.classList.toggle("is-offline", !item.active);

      if (item.key === "bridge") {
        const brTone = !st.bridgeRunning ? "lag" : (st.activeSensors === 0 ? "lag" : (st.brokerUp && st.nginxUp && !st.undelivered ? "ok" : "down"));
        const brText = !st.bridgeRunning ? "stopped" : (st.activeSensors === 0 ? "idle" : (st.undelivered ? "not delivered" : "live"));
        if (dot) dot.className = `dot ${brTone}`;
        if (badge) {
          badge.textContent = brText;
          badge.className = `row-state ${brTone}`;
        }
        if (val) val.textContent = brCounts;
      } else {
        let tone = item.active ? "ok" : "down";
        let label = item.active ? "Virtual sim live" : "Virtual sim offline";
        if (item.hwLocked) {
          tone = item.active ? "ok" : "lag";
          label = item.active ? "ESP32 live" : "ESP32 awaiting";
        }
        if (dot) dot.className = `dot ${tone}`;
        if (badge) {
          setHw(badge, label);
          badge.className = `row-state${item.active ? " ok" : (item.hwLocked ? " lag" : "")}`;
        }
        if (val) {
          const t = d.telemetry?.[item.key];
          val.textContent = t && t.temperature != null
            ? `${Number(t.temperature).toFixed(1)}°C · ${Number(t.hum).toFixed(1)}%`
            : "--.-°C · --.-%";
        }
      }

      if (item.key === "sensor01") {
        const zone = rowEl?.querySelector(".row-s");
        if (zone) setHw(zone, item.hwLocked ? "Zone A · DHT22, checked by DHT11" : "Zone A");
      }

      if (sw) {
        sw.disabled = item.hwLocked;
        if (sw.checked !== procRunning) sw.checked = procRunning;
      }
    }

    // System View
    setTxt("sys-vm-uptime", vm.online ? `uptime ${vm.uptime}` : "vm offline");
    setTxt("sys-vm-cpu", vm.online ? `${Math.round(vm.cpu_pct || 0)}%` : "--%");
    setTxt("sys-vm-load", vm.online ? `load ${vm.load_avg || "--"}` : "offline");
    setTxt("sys-vm-ram", vm.online ? `${Math.round(vmRamPct)}%` : "--%");
    setTxt("sys-vm-ram-sub", vm.online ? `${vm.ram_used_mb || 0} / ${vm.ram_total_mb || 2048} MB` : "-- / 2048 MB");
    setTxt("sys-vm-disk", vm.online ? `${Math.round(vm.disk_pct || 0)}%` : "--%");
    setTxt("sys-vm-disk-sub", vm.online ? `${vm.disk_used_gb ?? "--"} / ${vm.disk_total_gb ?? "--"} GB` : "-- / -- GB");

    setList(document.getElementById("sys-vm-services"), svcEntries.map(([name, stVal]) => `
        <div class="sys-row">
          <div class="sys-row-l"><span class="dot ${stVal === "active" ? "ok" : "down"}"></span><span class="sys-row-k">${esc(name)}</span></div>
          <div class="sys-row-r ${stVal === "active" ? "ok" : "down"}">${esc(stVal)}</div>
        </div>
      `).join("") || '<div class="sys-row"><div class="sys-row-s">VM offline</div></div>');

    setList(document.getElementById("sys-vm-docker"), dkList.map(c => {
        const name = typeof c === "string" ? c.split("|")[0] : (c.name || "container");
        const status = typeof c === "string" ? (c.split("|")[1] || "running") : (c.status || "running");
        const image = typeof c === "string" ? (c.split("|")[2] || "") : (c.image || "");
        const isHealthy = /^up\b/i.test(status) || /running/i.test(status);
        return `<div class="sys-row">
          <div class="sys-row-l">
            <span class="dot ${isHealthy ? "ok" : "down"}"></span>
            <div class="sys-row-text"><div class="sys-row-k">${esc(name)}</div>${image ? `<div class="sys-row-s">${esc(image)}</div>` : ""}</div>
          </div>
          <div class="sys-row-r ${isHealthy ? "ok" : "down"}">${esc(status)}</div>
        </div>`;
      }).join("") || '<div class="sys-row"><div class="sys-row-s">No containers</div></div>');

    setTxt("sys-host-mosq", `mosquitto: ${host.mosquitto_service || "unknown"}`);
    setTxt("sys-host-cpu", `${Math.round(host.cpu_pct || 0)}%`);
    setTxt("sys-host-cores", `${host.cpu_cores || "--"} cores`);
    setTxt("sys-host-ram", `${Math.round(host.ram_pct || 0)}%`);
    setTxt("sys-host-ram-sub", `${host.ram_used_gb || 0} / ${host.ram_total_gb || 0} GB`);

    setList(document.getElementById("sys-endpoints"), (d.probes || []).map(p => {
        let dotCls = p.up ? "ok" : "down";
        let rCls = p.up ? "ok" : "down";
        let label = p.up ? (p.latency_ms == null ? "UP" : `UP · ${p.latency_ms}ms`) : "DOWN";
        if (p.expect_closed) {
          dotCls = p.up ? "down" : "ok";
          rCls = p.up ? "down" : "ok";
          label = p.up ? "OPEN" : "CLOSED";
        }
        const embedTab = p.id === "grafana_3000" ? "grafana" : (p.id === "nodered_1880" ? "nodered" : null);
        const embedBtn = embedTab ? `<button class="s-pill" type="button" data-go-embed="${embedTab}">Embed</button>` : "";
        const openLink = p.url ? `<a class="quick-pill" href="${esc(p.url.replace("127.0.0.1", PAGE_HOST))}" target="_blank" rel="noopener">Open &#8599;</a>` : "";
        return `<div class="sys-row">
          <div class="sys-row-l">
            <span class="dot ${dotCls}"></span>
            <div class="sys-row-text"><div class="sys-row-k">${esc(p.label)}</div><div class="sys-row-s">${esc(p.host)}:${esc(p.port)}</div></div>
          </div>
          <div class="sys-row-r ${rCls}">
            <span>${label}</span>${embedBtn}${openLink}
          </div>
        </div>`;
      }).join(""));

    // Sync embedded Grafana & Node-RED workspace probes
    syncEmbedWorkspace("grafana");
    syncEmbedWorkspace("nodered");

    renderCounts();
    syncCheckState(d);

    // Sync export modal counters if open
    updateExportModalLiveMeta();

    // Logs
    LAST_STREAMS = d.log_streams || {};
    renderLogSeg();
    renderLogs();

    // 3D Greenhouse — pass complete pipeline state on every tick
    if (!SCENE_INIT && window.Greenhouse3D?.init) {
      const wrap = document.getElementById("three-canvas-wrap");
      if (wrap) {
        window.Greenhouse3D.init(wrap);
        SCENE_INIT = true;
        scheduleLayout();
      }
    }
    window.Greenhouse3D?.update?.({
      sensor01Running: st.sensor01Running,
      sensor02bRunning: st.sensor02bRunning,
      bridgeRunning: st.bridgeRunning,
      brokerUp: st.brokerUp,
      vmOnline: st.vmOnline,
      nginxUp: st.nginxUp && !st.undelivered,
      mode: d.mode || "virtual",
      telemetry: d.telemetry || {},
      sensor01: { check: d.telemetry?.sensor01?.check || null },
      pipelineStatus: st.pipelineStatus,
      bridge: br,
      processes: procs,
      probes: d.probes || [],
      vm_stats: vm,
    });
  }

  /* ========================================================================
     Live Events: stream, counters, feed
     ======================================================================== */
  // null when no stage is reporting, so an old number is never shown as live
  function liveTotals(d) {
    const tot = d?.event_totals;
    if (!tot || !Object.values(tot.stages || {}).some(s => s.online !== false)) return null;
    return tot;
  }

  function renderCounts() {
    const tot = STREAM_UP ? liveTotals(LAST_STATE) : null;
    for (const [short, key] of [["acc", "accepted"], ["den", "denied"]]) {
      // The server's accepted total is the broker's count; denied covers every stage
      const live = tot && !(key === "accepted" && tot.stages.broker?.online === false);
      setTxt(`ev-${short}`, live ? Number(tot[key]).toLocaleString("en-US") : "—");
      setTxt(`ev-${short}-rate`, live ? `${Number(tot[`${key}_rate`]).toFixed(1)}/s` : "offline");
    }
    const off = Object.entries(tot?.stages || {}).filter(([, s]) => s.online === false).map(([name]) => name);
    setTxt("ev-fail", Number(tot?.failed || 0).toLocaleString("en-US"));
    document.getElementById("ev-fail-stat").classList.toggle("hidden", !(tot?.failed > 0));
    setTxt("ev-handle-den", tot?.denied > 0 ? Number(tot.denied).toLocaleString("en-US") : "");
    setTxt("ev-off", off.length ? `offline: ${off.join(", ")}` : "");
  }

  // Every reading is its own row: the broker starts it, the later stages only change its text
  function addReading(ev) {
    const source = ev.stage === "platform" ? ev.detail : ev.source;
    const stage = ACCEPTED_STAGES.indexOf(ev.stage);
    const count = ev.count || 1;
    // FEED is newest first. A broker event only joins a row that a faster later stage has just started
    const item = stage >= 0 && FEED.find(it => it.verdict === "accepted" && it.source === source &&
      Math.abs(ev.ts - it.ts) <= (stage ? 10 : 2) && (stage ? it.stage < stage : !it.published));
    if (!item) {
      FEED.unshift({ verdict: "accepted", ts: ev.ts, source, stage, published: stage === 0,
        what: ACCEPTED_TEXT[ev.stage] || "accepted", count, dirty: true });
      return;
    }
    if (!stage) item.published = true;
    if (stage > item.stage) {
      item.stage = stage;
      item.what = ACCEPTED_TEXT[ev.stage];
    }
    item.count = Math.max(item.count, count);
    item.dirty = true;
  }

  function addToFeed(ev) {
    if (ev.verdict === "accepted") {
      addReading(ev);
    } else {
      const key = [ev.stage, ev.source, ev.lane, ev.reason].join("\n");
      const lastIdx = FEED.findIndex(row => row.verdict !== "accepted");
      const last = lastIdx >= 0 ? FEED[lastIdx] : null;
      if (ev.verdict !== "alert" && last?.verdict === ev.verdict && last.key === key && Math.abs(ev.ts - last.ts) <= 5) {
        last.ts = Math.max(last.ts, ev.ts);
        last.count += ev.count || 1;
        last.dirty = true;
        FEED.splice(lastIdx, 1);
        FEED.unshift(last);
      } else {
        FEED.unshift({ key, verdict: ev.verdict, ts: ev.ts, source: ev.source, what: ev.reason, count: ev.count || 1, dirty: true });
      }
    }
    FEED.sort((a, b) => b.ts - a.ts);
    const kept = { accepted: 0, failed: 0, other: 0 };
    for (let i = 0; i < FEED.length; i++) {
      const kind = FEED[i].verdict in kept ? FEED[i].verdict : "other";
      if (++kept[kind] > FEED_ROWS[kind]) FEED.splice(i--, 1);
    }
    // At most 5 redraws a second, however fast events arrive
    if (!FEED_TIMER) FEED_TIMER = setTimeout(renderFeed, Math.max(0, 200 - (performance.now() - FEED_DRAWN)));
  }

  function renderFeed() {
    FEED_TIMER = 0;
    FEED_DRAWN = performance.now();
    const box = document.getElementById("ev-feed");
    if (!box) return;
    const items = new Map(FEED.map(item => [item.row, item]));
    // A reader further down keeps the same lines in view: hold the first visible row that did not change
    const mark = box.scrollTop > 0 && [...box.children].find(row =>
      items.get(row)?.ts === Number(row.dataset.ts) && row.offsetTop - box.offsetTop >= box.scrollTop);
    const markTop = mark ? mark.offsetTop : 0;
    [...box.children].forEach(row => { if (!items.has(row)) row.remove(); });
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let next = box.firstElementChild;
    for (const item of FEED) {
      const fresh = !item.row;
      if (fresh) {
        item.row = document.createElement("div");
        item.row.append(...[0, 1, 2, 3].map(() => document.createElement("span")));
      }
      const row = item.row;
      // Rows that stay are not moved in the document, so nothing restarts or jumps
      if (row === next) next = next.nextElementSibling;
      else box.insertBefore(row, next);
      if (!item.dirty) continue;
      item.dirty = false;
      row.className = `ev-row ${item.verdict}`;
      row.dataset.ts = item.ts;
      const cells = [
        new Date(item.ts * 1000).toLocaleTimeString("en-GB"),
        item.source,
        item.what,
        item.count > 1 ? `×${item.count}` : "",
      ];
      cells.forEach((text, k) => {
        if (row.children[k].textContent !== String(text ?? "")) row.children[k].textContent = text ?? "";
      });
      row.title = cells.filter(Boolean).join(" ");
      // A narrow panel gives a long reason its own line
      row.classList.toggle("long", String(item.what).length > 12);
      if (fresh && !still) {
        row.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }],
          { duration: 220, easing: "ease-out" });
      }
    }
    if (mark) box.scrollTop += mark.offsetTop - markTop;
    box.classList.toggle("empty", !FEED.length);
  }

  function openStream() {
    closeStream();
    STREAM = new EventSource("/api/events");
    STREAM.onopen = () => { STREAM_UP = true; renderCounts(); };
    STREAM.onmessage = msg => {
      let ev;
      try { ev = JSON.parse(msg.data); } catch { return; }
      // A hidden page draws no frames, so packets would only pile up
      if (!document.hidden) {
        try { window.Greenhouse3D?.event?.(ev); } catch (err) { console.warn(err); }
      }
      addToFeed(ev);
    };
    STREAM.onerror = () => {
      STREAM_UP = false;
      renderCounts();
      // The browser retries dropped connections itself, but not refused ones
      if (STREAM.readyState === EventSource.CLOSED) STREAM_RETRY = setTimeout(openStream, 3000);
    };
  }

  function closeStream() {
    clearTimeout(STREAM_RETRY);
    STREAM?.close();
    STREAM = null;
    STREAM_UP = false;
  }

  // Closed after 60 s out of sight; a new EventSource has no Last-Event-ID, so nothing old is replayed
  function watchVisibility() {
    let hiddenAt = 0;
    let timer = 0;
    const change = () => {
      clearTimeout(timer);
      if (document.hidden) {
        hiddenAt = Date.now();
        timer = setTimeout(() => { closeStream(); renderCounts(); }, 60000);
      } else if (!STREAM || (hiddenAt && Date.now() - hiddenAt > 60000)) {
        openStream();
      }
      if (!document.hidden) hiddenAt = 0;
    };
    document.addEventListener("visibilitychange", change);
    openStream();
    if (document.hidden) change();
  }

  /* ========================================================================
     Host-Only Defense Check Controls
     ======================================================================== */
  // Older servers send no "passed": nothing is shown for them
  function applyCheckResult(last) {
    if (!last || typeof last.passed !== "number") return;
    const key = `${last.id} ${last.started_at} ${last.finished_at}`;
    if (key === CHECK_SEEN) return;
    CHECK_SEEN = key;
    const steps = last.id === "all" ? (last.steps || []) : [{ id: last.id, ok: last.ok, detail: last.summary || last.error }];
    for (const s of steps) CHECK_RESULTS.set(s.id, { ok: Boolean(s.ok), detail: String(s.detail || "") });
    CHECK_SUMMARY = last.ok ? String(last.summary || "") : "";
    CHECK_ERROR = last.ok ? "" : String(last.error || "");
  }

  function clearCheckResults(id) {
    CHECK_SUMMARY = "";
    if (id === "all") CHECK_RESULTS.clear();
    else CHECK_RESULTS.delete(id);
  }

  function renderChecks() {
    const panel = document.getElementById("check-panel");
    const list = document.getElementById("check-list");
    const statusEl = document.getElementById("check-status");
    const allBtn = document.getElementById("btn-check-all");
    window.Greenhouse3D?.setCheck?.(CHECK_RUNNING); // the External Client shows while a check runs
    if (!panel || !list) return;

    if (!CHECK_CATALOG.length) {
      panel.classList.add("hidden");
      return;
    }
    panel.classList.remove("hidden");

    const runningId = typeof CHECK_RUNNING === "string"
      ? CHECK_RUNNING
      : (CHECK_RUNNING?.id || null);
    const busy = Boolean(runningId);

    if (list.children.length !== CHECK_CATALOG.length) {
      list.innerHTML = CHECK_CATALOG.map(c => (
        `<button class="s-pill check-pill" type="button" data-check-id="${esc(c.id)}"><span class="spinner hidden" aria-hidden="true"></span>${esc(c.label || c.id)}</button>`
      )).join("");
    }

    list.querySelectorAll("[data-check-id]").forEach(btn => {
      const id = btn.dataset.checkId;
      btn.disabled = busy || PANEL_OFFLINE;
      btn.classList.toggle("is-running", runningId === id);
      btn.querySelector(".spinner").classList.toggle("hidden", runningId !== id);
      const result = CHECK_RESULTS.get(id);
      btn.classList.toggle("is-pass", result?.ok === true);
      btn.classList.toggle("is-fail", result?.ok === false);
      if (result) {
        btn.title = result.detail;
        btn.setAttribute("aria-label", `${btn.textContent}: ${result.ok ? "passed" : "failed"}`);
      } else {
        btn.removeAttribute("title");
        btn.removeAttribute("aria-label");
      }
    });
    if (allBtn) {
      allBtn.disabled = busy || PANEL_OFFLINE;
      allBtn.classList.toggle("is-running", runningId === "all");
      allBtn.querySelector(".spinner").classList.toggle("hidden", runningId !== "all");
    }

    if (statusEl) {
      let text = CHECK_ERROR || CHECK_SUMMARY;
      let state = CHECK_ERROR ? " err" : "";
      if (busy) {
        const match = CHECK_CATALOG.find(c => c.id === runningId);
        text = runningId === "all" ? "Running" : (match ? match.label : runningId);
        state = " running";
      }
      // Rewriting the same text would make the live region announce it on every poll
      if (statusEl.textContent !== text) statusEl.textContent = text;
      statusEl.className = `check-status${state}`;
      statusEl.title = text;
    }
  }

  function syncCheckState(d) {
    if (!d) return;
    if ("check_running" in d) {
      const prevRunning = CHECK_RUNNING;
      CHECK_RUNNING = d.check_running || null;
      if (CHECK_RUNNING) {
        CHECK_ERROR = "";
        if (!prevRunning) clearCheckResults(CHECK_RUNNING);
      } else if (prevRunning && d.last_check && d.last_check.ok === false && d.last_check.error) {
        CHECK_ERROR = String(d.last_check.error);
      }
      if (!CHECK_RUNNING) applyCheckResult(d.last_check);
    }
    renderChecks();
  }

  async function loadChecks() {
    try {
      const res = await fetch("/api/checks", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      CHECK_CATALOG = Array.isArray(data.checks) ? data.checks : [];
      CHECK_RUNNING = data.running || null;
      if (!CHECK_RUNNING && data.last && data.last.ok === false && data.last.error) {
        CHECK_ERROR = String(data.last.error);
      }
      if (CHECK_RUNNING) clearCheckResults(CHECK_RUNNING);
      else applyCheckResult(data.last);
      renderChecks();
    } catch {
      renderChecks();
    }
  }

  async function triggerCheck(id) {
    if (CHECK_RUNNING) return;
    CHECK_ERROR = "";
    CHECK_RUNNING = id;
    clearCheckResults(id);
    renderChecks();
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        const msg = await extractErrorMessage(res);
        CHECK_RUNNING = null;
        CHECK_ERROR = msg;
        renderChecks();
        return;
      }
      await refresh();
    } catch (err) {
      CHECK_RUNNING = null;
      CHECK_ERROR = err?.message || "Request failed";
      renderChecks();
    }
  }

  /* ========================================================================
     Export Modal Dialog (CSV Export + PDF Report)
     ======================================================================== */
  function updateCsvDatasetCount() {
    const boxes = document.querySelectorAll('#csv-datasets input[type="checkbox"]');
    const checked = Array.from(boxes).filter(b => b.checked).length;
    const countEl = document.getElementById("csv-ds-count");
    if (countEl) countEl.textContent = `${checked} / ${boxes.length}`;
    const btn = document.getElementById("btn-download-csv");
    if (btn) {
      const lbl = btn.querySelector(".btn-label");
      if (lbl) lbl.textContent = EXPORT_CFG.csv.packaging === "zip_csvs" ? "Download ZIP" : "Download CSV";
    }
  }

  function updateExportModalLiveMeta() {
    const modal = document.getElementById("export-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    const d = LAST_STATE;
    if (!d) return;

    const counts = d.log_counts || {};
    const histCnt = d.telemetry_history_count ?? 0;
    const dsCounts = {
      telemetry: histCnt,
      mosquitto: counts.mosquitto,
      nginx_onem2m: counts.nginx_onem2m,
      ubuntu_auth: counts.ubuntu_auth,
      docker_monitoring: counts.docker_monitoring,
      bridge: counts.bridge,
      sensors_proc: (counts.sensor01 || 0) + (counts.sensor02b || 0),
    };
    document.querySelectorAll("[data-ds-count]").forEach(el => {
      const k = el.dataset.dsCount;
      const n = dsCounts[k];
      el.textContent = typeof n === "number" ? `(${n})` : "";
    });

    const pdfWarn = document.getElementById("pdf-cap-warn");
    if (pdfWarn) {
      const explicitFalse = d.export_capabilities && d.export_capabilities.pdf_available === false;
      pdfWarn.classList.toggle("hidden", !explicitFalse);
    }
  }

  function switchExportTab(tab) {
    EXPORT_CFG.tab = tab;
    document.querySelectorAll(".modal-tab[data-export-tab]").forEach(btn => {
      const active = btn.dataset.exportTab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.getElementById("export-pane-csv")?.classList.toggle("hidden", tab !== "csv");
    document.getElementById("export-pane-pdf")?.classList.toggle("hidden", tab !== "pdf");
  }

  function openExportModal(initialTab = null) {
    const modal = document.getElementById("export-modal");
    if (!modal) return;
    if (initialTab) switchExportTab(initialTab);
    EXPORT_OPENER = document.activeElement;
    modal.classList.remove("hidden");
    document.getElementById("app-shell").inert = true;
    modal.querySelector(".modal-tab.active").focus();
    setExpStatus("export-csv-status", "", "");
    setExpStatus("export-pdf-status", "", "");
    updateCsvDatasetCount();
    updateExportModalLiveMeta();
  }

  function closeExportModal() {
    document.getElementById("export-modal")?.classList.add("hidden");
    document.getElementById("app-shell").inert = false;
    EXPORT_OPENER?.focus({ preventScroll: true });
  }

  function setExpStatus(id, tone, msg, isHtml = false) {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = `exp-status${tone ? " " + tone : ""}`;
    if (isHtml) el.innerHTML = msg;
    else el.textContent = msg;
  }

  function setBtnLoading(btn, loading, busyText, idleText) {
    if (!btn) return;
    btn.disabled = loading;
    btn.querySelector(".spinner")?.classList.toggle("hidden", !loading);
    const lbl = btn.querySelector(".btn-label");
    if (lbl) lbl.textContent = loading ? busyText : idleText;
  }

  function parseFilename(contentDisposition, fallback) {
    if (!contentDisposition) return fallback;
    const m = contentDisposition.match(/filename\*?=(?:UTF-8''|")?([^";\r\n]+)"?/i);
    return m && m[1] ? decodeURIComponent(m[1].trim()) : fallback;
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  async function extractErrorMessage(res) {
    try {
      const ct = res.headers.get("Content-Type") || "";
      if (ct.includes("application/json")) {
        const j = await res.json();
        return j.error || j.message || `HTTP ${res.status}`;
      }
      const txt = (await res.text()).trim();
      return txt ? txt.slice(0, 180) : `HTTP ${res.status}`;
    } catch {
      return `HTTP ${res.status}`;
    }
  }

  async function runCsvExport() {
    const datasets = Array.from(document.querySelectorAll('#csv-datasets input[type="checkbox"]:checked')).map(el => el.value);
    if (!datasets.length) {
      setExpStatus("export-csv-status", "err", "Select at least one dataset.");
      return;
    }

    const includeMetadata = Boolean(document.getElementById("csv-include-meta")?.checked);
    const packaging = EXPORT_CFG.csv.packaging;
    const maxRows = EXPORT_CFG.csv.max_rows === "all" ? "all" : Number(EXPORT_CFG.csv.max_rows);
    const payload = {
      datasets,
      timestamp_format: EXPORT_CFG.csv.timestamp_format,
      include_metadata: includeMetadata,
      packaging,
      max_rows: maxRows,
    };

    const btn = document.getElementById("btn-download-csv");
    const idleText = packaging === "zip_csvs" ? "Download ZIP" : "Download CSV";
    setBtnLoading(btn, true, "Exporting…", idleText);
    setExpStatus("export-csv-status", "", "");

    try {
      const res = await fetch("/api/export/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await extractErrorMessage(res);
        setExpStatus("export-csv-status", "err", `Export failed: ${err}`);
        return;
      }
      const blob = await res.blob();
      const ext = packaging === "zip_csvs" ? "zip" : "csv";
      const fallback = `greenhouse-export-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`;
      const filename = parseFilename(res.headers.get("Content-Disposition"), fallback);
      triggerBlobDownload(blob, filename);
      setExpStatus("export-csv-status", "ok", `${filename} (${formatBytes(blob.size)})`);
    } catch (err) {
      setExpStatus("export-csv-status", "err", `Network error: ${err?.message || "request failed"}`);
    } finally {
      setBtnLoading(btn, false, "Exporting…", idleText);
    }
  }

  function buildReportPayload(format) {
    const sections = {};
    document.querySelectorAll('#pdf-sections input[type="checkbox"]').forEach(el => {
      sections[el.value] = el.checked;
    });
    const logStreams = Array.from(document.querySelectorAll('#pdf-log-streams input[type="checkbox"]:checked')).map(el => el.value);
    const title = (document.getElementById("pdf-title")?.value || "").trim() || "Smart Greenhouse Security & Telemetry Report";
    const author = (document.getElementById("pdf-author")?.value || "").trim() || "IIB20804 IoT Security Lab";
    return {
      format,
      title,
      author,
      paper: EXPORT_CFG.pdf.paper,
      sections,
      log_streams: logStreams,
      max_log_rows: Number(EXPORT_CFG.pdf.max_log_rows) || 10,
    };
  }

  async function runReportExport(format) {
    const payload = buildReportPayload(format);
    const anySection = Object.values(payload.sections).some(Boolean);
    if (!anySection) {
      setExpStatus("export-pdf-status", "err", "Select at least one section.");
      return;
    }

    const isPdf = format === "pdf";
    const btn = document.getElementById(isPdf ? "btn-download-pdf" : "btn-preview-report");
    const otherBtn = document.getElementById(isPdf ? "btn-preview-report" : "btn-download-pdf");
    const idleText = isPdf ? "Download PDF" : "Preview Report";
    const busyText = isPdf ? "Rendering…" : "Loading…";

    setBtnLoading(btn, true, busyText, idleText);
    if (otherBtn) otherBtn.disabled = true;
    setExpStatus("export-pdf-status", "", "");

    try {
      const res = await fetch("/api/export/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await extractErrorMessage(res);
        setExpStatus("export-pdf-status", "err", `Report failed: ${err}`);
        return;
      }

      if (isPdf) {
        const blob = await res.blob();
        const fallback = `greenhouse-report-${new Date().toISOString().replace(/[:.]/g, "-")}.pdf`;
        const filename = parseFilename(res.headers.get("Content-Disposition"), fallback);
        triggerBlobDownload(blob, filename);
        setExpStatus("export-pdf-status", "ok", `${filename} (${formatBytes(blob.size)})`);
      } else {
        const htmlText = await res.text();
        const blob = new Blob([htmlText], { type: "text/html; charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const win = window.open(url, "_blank");
        if (win) {
          win.opener = null;
          setExpStatus("export-pdf-status", "", "");
        } else {
          setExpStatus(
            "export-pdf-status",
            "err",
            `Popup blocked — <a href="${url}" target="_blank" rel="noopener">Open Preview &#8599;</a>`,
            true
          );
        }
        setTimeout(() => URL.revokeObjectURL(url), 120000);
      }
    } catch (err) {
      setExpStatus("export-pdf-status", "err", `Network error: ${err?.message || "request failed"}`);
    } finally {
      setBtnLoading(btn, false, busyText, idleText);
      if (otherBtn) otherBtn.disabled = false;
    }
  }

  /* ========================================================================
     Control Panel Actions & Markdown Docs Renderer
     ======================================================================== */
  let CONTROL_TIMER = 0;
  function showControlError(text) {
    clearTimeout(CONTROL_TIMER);
    document.querySelectorAll(".ctl-err").forEach(el => { el.textContent = el.title = text; });
    if (text) CONTROL_TIMER = setTimeout(() => showControlError(""), 8000);
  }

  async function postCommand(url, body) {
    showControlError("");
    let error = "";
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) error = await extractErrorMessage(res);
    } catch {
      error = "No connection";
    }
    await refresh();
    if (!error) return;
    showControlError(error);
    if (LAST_STATE) showState(LAST_STATE); // puts the switch back
  }

  const sendControl = (target, action) => postCommand("/api/control", { target, action });
  const sendMode = mode => postCommand("/api/mode", { mode });

  // A link between the documents opens in the Docs tab, another file of the repository on GitHub
  function renderLink(label, href) {
    const external = url => `<a href="${url}" target="_blank" rel="noopener">${label}</a>`;
    if (/^https?:\/\//i.test(href)) return external(href);
    const path = href.split("#")[0];
    if (!path || /^(\/|[a-z][\w+.-]*:)/i.test(path)) return label;
    const parts = ["docs"];
    for (const part of path.split("/")) {
      if (part === "..") parts.pop();
      else if (part !== ".") parts.push(part);
    }
    const name = parts.join("/");
    if (DOCS.has(name)) return `<a href="#docs" data-doc="${name}">${label}</a>`;
    return name.startsWith(".local") ? label : external(REPO_FILES + name);
  }

  function renderInline(text) {
    let s = esc(text);
    const spans = [];
    s = s.replace(/`([^`]+)`/g, (_, code) => { spans.push(`<code>${code}</code>`); return `\x00C${spans.length - 1}\x00`; });
    s = s.replace(/&lt;!--.*?--&gt;/g, "");
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => renderLink(label, href));
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    return s.replace(/\x00C(\d+)\x00/g, (_, idx) => spans[Number(idx)]);
  }

  function renderMarkdown(md) {
    const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let i = 0;
    const isSep = l => /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(l);
    const cells = l => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (/^\s*<!--/.test(line)) {
        const end = lines.findIndex((l, k) => k >= i && l.includes("-->"));
        if (end >= 0) {
          i = end;
          lines[i] = lines[i].slice(lines[i].indexOf("-->") + 3);
          continue;
        }
      }
      if (/^\s*```/.test(line)) {
        const buf = []; i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(esc(lines[i])); i++; }
        i++; out.push(`<pre><code>${buf.join("\n")}</code></pre>`); continue;
      }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push("<hr />"); i++; continue; }
      const hm = line.match(/^\s*(#{1,4})\s+(.*)$/);
      if (hm) { out.push(`<h${hm[1].length}>${renderInline(hm[2].trim())}</h${hm[1].length}>`); i++; continue; }
      if (line.includes("|") && i + 1 < lines.length && isSep(lines[i + 1])) {
        const hdr = cells(line); i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) { rows.push(cells(lines[i])); i++; }
        out.push(`<div class="md-table-wrap"><table><thead><tr>${hdr.map(h => `<th>${renderInline(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${hdr.map((_, k) => `<td>${renderInline(r[k] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const bq = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { bq.push(renderInline(lines[i].replace(/^\s*>\s?/, ""))); i++; }
        out.push(`<blockquote>${bq.join("<br />")}</blockquote>`); continue;
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const raw = lines[i].replace(/^\s*[-*+]\s+/, "");
          const tm = raw.match(/^\[([ xX])\]\s+(.*)$/);
          if (tm) {
            const chk = tm[1].toLowerCase() === "x";
            items.push(`<li class="task-item"><span class="task-box ${chk ? "checked" : ""}">${chk ? "&#10003;" : ""}</span><span>${renderInline(tm[2])}</span></li>`);
          } else { items.push(`<li>${renderInline(raw)}</li>`); }
          i++;
        }
        out.push(`<ul>${items.join("")}</ul>`); continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`); i++; }
        const first = parseInt(line, 10);
        out.push(`<ol${first === 1 ? "" : ` start="${first}"`}>${items.join("")}</ol>`); continue;
      }
      // Always takes its first line, so no text can stop the loop
      const p = [renderInline(line.trim())];
      i++;
      while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,4}\s|>\s?|[-*+]\s|\d+\.\s|-{3,}\s*$)/.test(lines[i]) && !(lines[i].includes("|") && i + 1 < lines.length && isSep(lines[i + 1]))) {
        p.push(renderInline(lines[i].trim())); i++;
      }
      out.push(`<p>${p.join(" ")}</p>`);
    }
    return out.join("\n");
  }

  // The old text stays until the new one is there
  async function loadDoc(name) {
    DOC_WANTED = name;
    let html;
    if (name.endsWith(".pdf")) {
      html = `<iframe src="/${name}" title="${name.split("/").pop()}"></iframe>`;
    } else {
      try {
        const res = await fetch("/api/doc?name=" + encodeURIComponent(name));
        const data = await res.json();
        html = renderMarkdown(data.content || data.error || "Document not found.");
      } catch {
        html = "<p>Failed to load document.</p>";
      }
    }
    if (name !== DOC_WANTED) return;
    const body = document.getElementById("doc-body");
    body.classList.toggle("is-pdf", name.endsWith(".pdf"));
    body.innerHTML = html;
    body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease" });
    if (CURRENT_TAB === "docs") window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openDoc(name) {
    document.querySelectorAll("#doc-seg .seg-btn").forEach(b => b.classList.toggle("active", b.dataset.doc === name));
    const seg = document.getElementById("doc-seg");
    showActive(seg, seg.querySelector(".active"));
    loadDoc(name);
  }

  /* ========================================================================
     DOM Event Wiring
     ======================================================================== */
  document.addEventListener("DOMContentLoaded", () => {
    // Tabs, wordmark & clickable tiles
    document.querySelectorAll("[data-tab]:not(body)").forEach(el => {
      el.addEventListener("click", e => { e.preventDefault(); switchTab(el.dataset.tab); });
    });
    document.querySelectorAll("[data-go]").forEach(el => {
      el.addEventListener("click", () => switchTab(el.dataset.go));
    });
    document.getElementById("sys-endpoints")?.addEventListener("click", e => {
      const btn = e.target.closest("[data-go-embed]");
      if (btn) switchTab(btn.dataset.goEmbed);
    });

    // Embedded Grafana & Node-RED workspace controls
    document.getElementById("btn-grafana-kiosk")?.addEventListener("click", toggleGrafanaKiosk);
    for (const key of Object.keys(EMBEDS)) {
      const cfg = EMBEDS[key];
      document.getElementById(cfg.reloadBtnId)?.addEventListener("click", () => reloadEmbed(key));
      document.getElementById(cfg.retryBtnId)?.addEventListener("click", async () => {
        await refresh();
        const pMap = Object.fromEntries((LAST_STATE?.probes || []).map(p => [p.id, p]));
        if (pMap[cfg.probeId]?.up) {
          syncEmbedWorkspace(key);
        }
      });
    }

    // Customize Popover
    const custPill = document.getElementById("cust-pill");
    const custPop = document.getElementById("cust-pop");
    custPill?.addEventListener("click", e => {
      e.stopPropagation();
      const hiddenNow = custPop.classList.toggle("hidden");
      custPill.setAttribute("aria-expanded", hiddenNow ? "false" : "true");
      if (!hiddenNow) renderCustomizePop();
    });
    document.addEventListener("click", e => {
      if (custPop && !custPop.classList.contains("hidden") && !custPop.contains(e.target) && e.target !== custPill) {
        custPop.classList.add("hidden");
        custPill?.setAttribute("aria-expanded", "false");
      }
    });
    custPop?.addEventListener("change", e => {
      const inp = e.target;
      if (!inp.dataset.prefGroup) return;
      changePrefs(() => { PREFS[inp.dataset.prefGroup][inp.dataset.prefKey] = inp.checked; });
    });
    document.getElementById("btn-cust-reset")?.addEventListener("click", () => {
      changePrefs(() => { PREFS = structuredClone(DEFAULT_PREFS); });
      renderCustomizePop();
    });

    // Export Modal trigger & close (single top-nav Export button)
    document.getElementById("btn-open-export")?.addEventListener("click", () => openExportModal());
    document.getElementById("btn-export-close")?.addEventListener("click", closeExportModal);
    document.getElementById("export-modal")?.addEventListener("click", e => {
      if (e.target === e.currentTarget) closeExportModal();
    });

    document.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      const modal = document.getElementById("export-modal");
      if (modal && !modal.classList.contains("hidden")) {
        closeExportModal();
      } else if (custPop && !custPop.classList.contains("hidden")) {
        custPop.classList.add("hidden");
        custPill.setAttribute("aria-expanded", "false");
        custPill.focus();
      }
    });

    // Export Modal tabs & options
    document.querySelectorAll(".modal-tab[data-export-tab]").forEach(btn => {
      btn.addEventListener("click", () => switchExportTab(btn.dataset.exportTab));
    });
    document.getElementById("csv-datasets")?.addEventListener("change", updateCsvDatasetCount);
    document.getElementById("btn-csv-all")?.addEventListener("click", () => {
      document.querySelectorAll('#csv-datasets input[type="checkbox"]').forEach(cb => { cb.checked = true; });
      updateCsvDatasetCount();
    });
    document.getElementById("btn-csv-clear")?.addEventListener("click", () => {
      document.querySelectorAll('#csv-datasets input[type="checkbox"]').forEach(cb => { cb.checked = false; });
      updateCsvDatasetCount();
    });
    document.querySelectorAll("[data-csv-opt]").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.csvOpt;
        const val = btn.dataset.val;
        EXPORT_CFG.csv[key] = key === "max_rows" && val !== "all" ? Number(val) : val;
        document.querySelectorAll(`[data-csv-opt="${key}"]`).forEach(b => b.classList.toggle("active", b === btn));
        updateCsvDatasetCount();
      });
    });
    document.querySelectorAll("[data-pdf-opt]").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.pdfOpt;
        const val = btn.dataset.val;
        EXPORT_CFG.pdf[key] = key === "max_log_rows" ? Number(val) : val;
        document.querySelectorAll(`[data-pdf-opt="${key}"]`).forEach(b => b.classList.toggle("active", b === btn));
      });
    });
    document.getElementById("pdf-sec-logs")?.addEventListener("change", e => {
      document.getElementById("pdf-logs-opts")?.classList.toggle("disabled", !e.target.checked);
    });
    document.getElementById("btn-download-csv")?.addEventListener("click", runCsvExport);
    document.getElementById("btn-preview-report")?.addEventListener("click", () => runReportExport("html"));
    document.getElementById("btn-download-pdf")?.addEventListener("click", () => runReportExport("pdf"));

    // Camera presets
    document.querySelectorAll(".s-pill[data-cam]").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".s-pill[data-cam]").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        window.Greenhouse3D?.setCamera?.(btn.dataset.cam);
      });
    });

    // 3D view: real world or wireframe construct
    const viewSwitch = document.querySelector(".view-switch");
    let fadeTimer = 0;
    const paintView = (view, opts) => {
      // Colours cross-fade only after a click, not at start or on a tab change
      clearTimeout(fadeTimer);
      document.body.classList.toggle("scene-fade", !opts?.instant);
      fadeTimer = setTimeout(() => document.body.classList.remove("scene-fade"), 1600);
      document.body.dataset.scene = view;
    };
    const setView = (view, opts) => {
      viewSwitch.dataset.view = view;
      viewSwitch.querySelectorAll("button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.view === view)));
      try { localStorage.setItem("gh_scene_view", view); } catch {}
      // The switch answers at once; the colours turn together with the scene, which may still be loading
      const started = window.Greenhouse3D?.setView?.(view, opts);
      if (started && !opts?.instant) started.then(ok => { if (ok) paintView(view, opts); });
      else paintView(view, opts);
    };
    viewSwitch?.addEventListener("click", e => {
      const btn = e.target.closest("button[data-view]");
      if (btn) setView(btn.dataset.view);
    });
    try {
      if (viewSwitch && localStorage.getItem("gh_scene_view") === "minimal") setView("minimal", { instant: true });
    } catch {}

    // Hero Start/Stop All
    document.getElementById("btn-start-all")?.addEventListener("click", () => sendControl("all", "start"));
    document.getElementById("btn-stop-all")?.addEventListener("click", () => sendControl("all", "stop"));

    // Host-only Defense Check controls
    document.getElementById("check-panel")?.addEventListener("click", e => {
      const btn = e.target.closest("[data-check-id]");
      if (btn && !btn.disabled) triggerCheck(btn.dataset.checkId);
    });

    // Sensors tactile switches
    document.getElementById("sw-esp32")?.addEventListener("change", e => sendMode(e.target.checked ? "esp32" : "virtual"));
    document.getElementById("sw-s01")?.addEventListener("change", e => sendControl("sensor01", e.target.checked ? "start" : "stop"));
    document.getElementById("sw-s02b")?.addEventListener("change", e => sendControl("sensor02b", e.target.checked ? "start" : "stop"));
    document.getElementById("sw-bridge")?.addEventListener("change", e => sendControl("bridge", e.target.checked ? "start" : "stop"));

    // Logs controls + manual scroll autoFollow tracking
    const logBox = document.getElementById("log");
    logBox?.addEventListener("scroll", () => {
      if (LOG_PROGRAMMATIC_SCROLL) return;
      if (logBox.clientHeight === 0 || logBox.scrollHeight === 0) return;
      const distFromBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight;
      if (distFromBottom > 32) {
        LOG_AUTO_FOLLOW = false;
        document.getElementById("jump")?.classList.remove("hidden");
      } else {
        LOG_AUTO_FOLLOW = true;
        if (!LOG_PAUSED) {
          document.getElementById("jump")?.classList.add("hidden");
        }
      }
    }, { passive: true });

    document.getElementById("log-seg")?.addEventListener("click", e => {
      const btn = e.target.closest("[data-stream]");
      if (!btn) return;
      PREFS.activeStream = btn.dataset.stream;
      LOG_AUTO_FOLLOW = true;
      LOG_PAUSED = false;
      const pb = document.getElementById("btn-log-pause");
      if (pb) pb.textContent = "Pause";
      document.getElementById("jump")?.classList.add("hidden");
      savePrefs();
      renderLogSeg();
      renderLogs({ forceScrollBottom: true, forceRender: true });
    });

    document.getElementById("log-q")?.addEventListener("input", e => {
      LOG_QUERY = e.target.value || "";
      renderLogs({ forceRender: true, forceScrollBottom: LOG_AUTO_FOLLOW && !LOG_PAUSED });
    });

    document.getElementById("btn-log-pause")?.addEventListener("click", e => {
      LOG_PAUSED = !LOG_PAUSED;
      e.currentTarget.textContent = LOG_PAUSED ? "Resume" : "Pause";
      if (!LOG_PAUSED) {
        LOG_AUTO_FOLLOW = true;
        renderLogs({ forceScrollBottom: true, forceRender: true });
      }
    });

    document.getElementById("btn-log-clear")?.addEventListener("click", async () => {
      await postCommand("/api/logs/clear", { stream: PREFS.activeStream });
      renderLogs({ forceRender: true }); // also while paused
    });

    document.getElementById("jump")?.addEventListener("click", () => {
      LOG_PAUSED = false;
      LOG_AUTO_FOLLOW = true;
      const pb = document.getElementById("btn-log-pause");
      if (pb) pb.textContent = "Pause";
      document.getElementById("jump")?.classList.add("hidden");
      renderLogs({ forceScrollBottom: true, forceRender: true });
      scrollLogsToBottom({ reenableFollow: true });
    });

    // Docs switcher
    document.getElementById("doc-seg")?.addEventListener("click", e => {
      const btn = e.target.closest("[data-doc]");
      if (!btn) return;
      openDoc(btn.dataset.doc);
    });
    document.getElementById("doc-body")?.addEventListener("click", e => {
      const link = e.target.closest("[data-doc]");
      if (!link) return;
      e.preventDefault();
      openDoc(link.dataset.doc);
    });

    if (!window.Greenhouse3D) {
      document.getElementById("three-canvas-wrap").insertAdjacentHTML("beforeend", '<div class="scene-off">3D view unavailable</div>');
    }

    applyPrefs();
    watchLayout();
    watchVisibility();
    loadChecks();
    poll();
    setInterval(poll, 1000);
  });
})();
