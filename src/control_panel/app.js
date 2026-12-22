/* Smart Greenhouse Control Panel — Live Pipeline, Embedded Workspaces & Export Controller */
(() => {
  const LIVE_WIDGETS = [
    { id: "scene3d", label: "3D Greenhouse Stage" },
    { id: "probes", label: "Live Metric Strip" },
    { id: "tiles", label: "Summary Tiles" },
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

  const EMBEDS = {
    grafana: {
      probeId: "grafana_3000",
      shellId: "shell-grafana",
      iframeId: "iframe-grafana",
      statusId: "embed-grafana-status",
      offlineId: "embed-grafana-offline",
      fsBtnId: "btn-grafana-fs",
      reloadBtnId: "btn-grafana-reload",
      retryBtnId: "btn-grafana-retry",
      url: "http://127.0.0.1:3000/",
    },
    nodered: {
      probeId: "nodered_1880",
      shellId: "shell-nodered",
      iframeId: "iframe-nodered",
      statusId: "embed-nodered-status",
      offlineId: "embed-nodered-offline",
      fsBtnId: "btn-nodered-fs",
      reloadBtnId: "btn-nodered-reload",
      retryBtnId: "btn-nodered-retry",
      url: "http://127.0.0.1:1880/",
    },
  };

  const DOC_ALIASES = {
    "docs/RTM.md": "docs/LAB2_RTM.md",
  };

  const DEFAULT_PREFS = {
    theme: "dark",
    widgets: { scene3d: true, probes: true, tiles: true },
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
  let LAST_TS = { sensor01: null, sensor02b: null };
  let LAST_BRIDGE_FWD = null;

  /* Log viewer state */
  let LOG_AUTO_FOLLOW = true;
  let LOG_PAUSED = false;
  let LOG_QUERY = "";
  let LOG_PROGRAMMATIC_SCROLL = false;
  let LAST_LOG_RENDER_KEY = "";

  /* Scene / tab / embed state */
  let SCENE_INIT = false;
  let CURRENT_TAB = "live";
  let DOC_LOADED = false;
  const EMBED_LOADED = { grafana: false, nodered: false };
  const EMBED_FORCE_LOAD = { grafana: false, nodered: false };

  /* Export modal state */
  const EXPORT_CFG = {
    tab: "csv",
    csv: {
      timestamp_format: "iso_utc",
      packaging: "single_csv",
      max_rows: 500,
    },
    pdf: {
      theme: "light",
      paper: "A4",
      max_log_rows: 50,
    },
  };

  function loadPrefs() {
    try {
      const raw = localStorage.getItem("gh_netbug_prefs_v1");
      if (!raw) return structuredClone(DEFAULT_PREFS);
      const p = JSON.parse(raw);
      return {
        theme: p.theme === "light" ? "light" : "dark",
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

  function setStatusBadge(el, tone, text) {
    if (!el) return;
    el.className = `status-badge${tone ? " " + tone : ""}`;
    el.innerHTML = `<span class="badge-dot"></span>${esc(text)}`;
  }

  /* ========================================================================
     Tab Switching & Embedded Workspaces (Grafana / Node-RED)
     ======================================================================== */
  function syncEmbedWorkspace(key) {
    const cfg = EMBEDS[key];
    if (!cfg) return;
    const pMap = Object.fromEntries((LAST_STATE?.probes || []).map(p => [p.id, p]));
    const probe = pMap[cfg.probeId];
    const statusEl = document.getElementById(cfg.statusId);
    const iframe = document.getElementById(cfg.iframeId);
    const offline = document.getElementById(cfg.offlineId);

    if (!probe) {
      setStatusBadge(statusEl, "", "Checking…");
      return;
    }

    const isUp = Boolean(probe.up);
    if (isUp) {
      setStatusBadge(statusEl, "ok", `Online · ${probe.latency_ms ?? 0}ms`);
    } else {
      setStatusBadge(statusEl, "down", "Tunnel offline");
    }

    const isActiveTab = CURRENT_TAB === key;
    if (isUp || EMBED_FORCE_LOAD[key]) {
      offline?.classList.add("hidden");
      iframe?.classList.remove("hidden");
      if (isActiveTab && !EMBED_LOADED[key] && iframe) {
        iframe.src = iframe.dataset.src || cfg.url;
        EMBED_LOADED[key] = true;
      }
    } else {
      offline?.classList.remove("hidden");
      iframe?.classList.add("hidden");
    }
  }

  function reloadEmbed(key) {
    const cfg = EMBEDS[key];
    if (!cfg) return;
    const iframe = document.getElementById(cfg.iframeId);
    if (!iframe) return;
    const targetUrl = iframe.dataset.src || cfg.url;
    EMBED_LOADED[key] = true;
    iframe.src = "about:blank";
    requestAnimationFrame(() => {
      iframe.src = targetUrl;
    });
  }

  function updateFullscreenButtons() {
    for (const key of Object.keys(EMBEDS)) {
      const cfg = EMBEDS[key];
      const shell = document.getElementById(cfg.shellId);
      const btn = document.getElementById(cfg.fsBtnId);
      if (!shell || !btn) continue;
      const isFs = document.fullscreenElement === shell || shell.classList.contains("is-fullscreen");
      btn.textContent = isFs ? "Exit Fullscreen" : "Fullscreen";
      btn.classList.toggle("active", isFs);
    }
  }

  async function toggleEmbedFullscreen(key) {
    const cfg = EMBEDS[key];
    const shell = document.getElementById(cfg.shellId);
    if (!shell) return;
    const isNativeFs = document.fullscreenElement === shell;
    const isCssFs = shell.classList.contains("is-fullscreen");

    if (isNativeFs) {
      try { await document.exitFullscreen(); } catch {}
      shell.classList.remove("is-fullscreen");
      updateFullscreenButtons();
      return;
    }
    if (isCssFs) {
      shell.classList.remove("is-fullscreen");
      updateFullscreenButtons();
      return;
    }

    if (typeof shell.requestFullscreen === "function") {
      try {
        await shell.requestFullscreen();
        updateFullscreenButtons();
        return;
      } catch {
        // Fallback to CSS fixed fullscreen
      }
    }
    shell.classList.add("is-fullscreen");
    updateFullscreenButtons();
  }

  function switchTab(tab) {
    CURRENT_TAB = tab;
    const shell = document.getElementById("app-shell");
    shell?.classList.toggle("wide-view", tab === "grafana" || tab === "nodered");

    document.querySelectorAll(".tab[data-tab]").forEach(btn => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".view").forEach(v => {
      v.classList.toggle("active", v.id === `view-${tab}`);
    });

    if (tab === "live") {
      requestAnimationFrame(() => window.Greenhouse3D?.resize?.());
    }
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
  }

  /* ========================================================================
     Customize Popover & Theme
     ======================================================================== */
  function applyTheme() {
    const theme = PREFS.theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", theme);
    document.querySelectorAll("[data-theme-opt]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.themeOpt === theme);
    });
  }

  function renderCustomizePop() {
    applyTheme();
    const wEl = document.getElementById("cust-widgets");
    const sEl = document.getElementById("cust-streams");
    if (wEl) {
      wEl.innerHTML = LIVE_WIDGETS.map(w => `
        <div class="pop-row">
          <span>${esc(w.label)}</span>
          <label class="sw">
            <input type="checkbox" data-pref-group="widgets" data-pref-key="${w.id}" ${PREFS.widgets[w.id] ? "checked" : ""} />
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
            <input type="checkbox" data-pref-group="streams" data-pref-key="${s.id}" ${PREFS.streams[s.id] ? "checked" : ""} />
            <span class="sw-track"></span>
          </label>
        </div>
      `).join("");
    }
  }

  function applyPrefs() {
    applyTheme();
    for (const w of LIVE_WIDGETS) {
      const el = document.querySelector(`[data-widget="${w.id}"]`);
      if (el) el.classList.toggle("hidden", !PREFS.widgets[w.id]);
    }
    renderLogSeg();
    renderLogs();
    if (CURRENT_TAB === "live") {
      requestAnimationFrame(() => window.Greenhouse3D?.resize?.());
    }
  }

  /* ========================================================================
     Logs Auto-Scroll & Jump-to-Latest State Machine
     ======================================================================== */
  function formatLogLine(line) {
    let s = esc(line);
    s = s.replace(/^(\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[^\s]*)/, '<span class="log-ts">$1</span>');
    let cls = "log-line";
    if (/error|fail|denied|reject|refused|critical|alert/i.test(line)) cls += " log-err";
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
    seg.innerHTML = enabled.map(s => {
      const cnt = (LAST_STREAMS[s.id] || []).length;
      const active = PREFS.activeStream === s.id ? " active" : "";
      return `<button class="seg-btn${active}" type="button" role="tab" data-stream="${s.id}">${esc(s.label)}<span class="seg-cnt">${cnt}</span></button>`;
    }).join("");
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
    const lines = q ? raw.filter(l => l.toLowerCase().includes(q)) : raw;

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
    const sensor01Running = isEsp32 ? esp32Fresh : Boolean(procs.sensor01?.running);
    const sensor02bRunning = Boolean(procs.sensor02b?.running);
    const bridgeRunning = Boolean(procs.bridge?.running);
    const activeSensors = (sensor01Running ? 1 : 0) + (sensor02bRunning ? 1 : 0);

    let pipelineStatus = "streaming";
    let tone = "ok";
    let badgeText = "Pipeline active";
    let headline = "Telemetry streaming.";
    let sub = "All systems nominal — mTLS 8883 → Bridge → Mobius 8443 active.";

    if (!brokerUp) {
      pipelineStatus = "broker_down";
      tone = "down";
      badgeText = "Broker offline";
      headline = "Broker offline.";
      sub = mosqSvc === "stopped"
        ? "Mosquitto Windows service is stopped — mTLS :8883 ingestion halted."
        : "Mosquitto mTLS :8883 unreachable — MQTT ingestion halted.";
    } else if (!vmOnline || !nginxUp) {
      pipelineStatus = "degraded";
      tone = "down";
      badgeText = "Platform degraded";
      headline = "Platform degraded.";
      sub = !vmOnline
        ? "Ubuntu Server VM (192.168.56.10) unreachable — Mobius CSE & monitoring offline."
        : "Nginx mTLS :8443 / Mobius CSE unreachable — upstream ingestion degraded.";
    } else if (activeSensors === 0) {
      pipelineStatus = "sensors_offline";
      tone = "down";
      badgeText = "Sensors offline";
      headline = "Sensors offline.";
      if (isEsp32) {
        sub = bridgeRunning
          ? "No active sensor telemetry — start sensor02b in Sensors tab or connect ESP32 Zone A (bridge idle)."
          : "No active sensor telemetry — start sensors & bridge in Sensors tab (awaiting ESP32 Zone A).";
      } else {
        sub = bridgeRunning
          ? "No active sensor telemetry — start sensors in Sensors tab (bridge idle)."
          : "No active sensor telemetry — start sensors in Sensors tab.";
      }
    } else if (activeSensors === 2 && !bridgeRunning) {
      pipelineStatus = "bridge_paused";
      tone = "lag";
      badgeText = "Bridge paused";
      headline = "Bridge paused.";
      sub = "MQTT local only — Mobius forwarding halted (bridge stopped).";
    } else if (activeSensors === 1) {
      pipelineStatus = "partial";
      tone = "lag";
      badgeText = bridgeRunning ? "Partial telemetry" : "Partial · Bridge paused";
      headline = "Partial telemetry.";
      const zoneNote = sensor01Running
        ? `${isEsp32 ? "Zone A (ESP32)" : "Zone A (sensor01)"} active · Zone B (sensor02b) offline`
        : `Zone B (sensor02b) active · ${isEsp32 ? "Zone A (ESP32) awaiting telemetry" : "Zone A (sensor01) offline"}`;
      sub = bridgeRunning
        ? `${zoneNote} — mTLS 8883 → Mobius 8443 active.`
        : `${zoneNote} — bridge paused (Mobius forwarding halted).`;
    } else {
      pipelineStatus = "streaming";
      tone = "ok";
      badgeText = isEsp32 ? "Streaming · ESP32" : "Pipeline active";
      headline = "Telemetry streaming.";
      sub = "All systems nominal — mTLS 8883 → Bridge → Mobius 8443 active.";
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
      pMap,
      pipelineStatus,
      tone,
      badgeText,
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
  async function poll() {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      LAST_STATE = d;

      const ver = document.getElementById("m-ver");
      if (ver) ver.textContent = `${d.git?.branch || "main"} · ${d.git?.head || "-------"}`;

      const procs = d.processes || {};
      const vm = d.vm_stats || {};
      const host = d.host_stats || {};
      const br = d.bridge || { forwarded: 0, rejected: 0 };
      const st = computePipelineState(d);

      // Pipeline status badge, headline & sub
      const pBadge = document.getElementById("pipeline-badge");
      const pDot = document.getElementById("pipeline-dot");
      const pTag = document.getElementById("pipeline-tag");
      if (pBadge) pBadge.className = `pipeline-badge ${st.tone}`;
      if (pDot) pDot.className = `dot ${st.tone}`;
      if (pTag) pTag.textContent = st.badgeText;

      const hl = document.getElementById("headline");
      const sub = document.getElementById("sub");
      if (hl) hl.textContent = st.headline;
      if (sub) sub.textContent = st.sub;

      // Hero per-sensor metric cards (strictly accurate live vs offline/paused)
      const heroSpecs = [
        { short: "s01", key: "sensor01", active: st.sensor01Running, isHw: st.isEsp32 },
        { short: "s02b", key: "sensor02b", active: st.sensor02bRunning, isHw: false },
      ];
      for (const spec of heroSpecs) {
        const t = d.telemetry?.[spec.key];
        const card = document.getElementById(`hero-${spec.short}`);
        const tempEl = document.getElementById(`hero-${spec.short}-temp`);
        const humEl = document.getElementById(`hero-${spec.short}-hum`);
        const badgeEl = document.getElementById(`hero-${spec.short}-sub`);

        if (card) card.classList.toggle("is-offline", !spec.active);

        if (tempEl) {
          tempEl.textContent = t && t.temperature != null ? `${Number(t.temperature).toFixed(1)}°C` : "--.-°C";
        }
        if (humEl) {
          humEl.innerHTML = t && t.hum != null
            ? `${Number(t.hum).toFixed(1)}% <span class="bm-unit">RH</span>`
            : `--.-% <span class="bm-unit">RH</span>`;
        }
        if (badgeEl) {
          if (spec.isHw) {
            if (spec.active) setStatusBadge(badgeEl, "ok", "ESP32 live");
            else setStatusBadge(badgeEl, "lag", "ESP32 awaiting");
          } else if (spec.active) {
            setStatusBadge(badgeEl, "ok", "live");
          } else {
            setStatusBadge(badgeEl, "down", "offline");
          }
        }

        if (spec.active && st.brokerUp && t && t.ts && t.ts !== LAST_TS[spec.key]) {
          LAST_TS[spec.key] = t.ts;
          window.Greenhouse3D?.pulsePacket?.(spec.key);
        }
      }

      // Pulse bridge uplink when forwarded count advances while bridge + platform are healthy
      if (typeof br.forwarded === "number") {
        if (
          LAST_BRIDGE_FWD != null &&
          br.forwarded > LAST_BRIDGE_FWD &&
          st.bridgeRunning &&
          st.brokerUp &&
          st.vmOnline &&
          st.nginxUp
        ) {
          window.Greenhouse3D?.pulsePacket?.("bridge");
        }
        LAST_BRIDGE_FWD = br.forwarded;
      }

      // 6-col unboxed probe strip
      const mosqP = st.pMap.mosquitto_8883;
      const ngP = st.pMap.nginx_8443;
      setProbe("r-mosq", st.brokerUp ? `${mosqP.latency_ms}ms` : "DOWN", st.brokerUp ? "mTLS active" : "offline", st.brokerUp ? "ok" : "down");
      setProbe("r-nginx", ngP?.up ? `${ngP.latency_ms}ms` : "DOWN", ngP?.up ? "Mobius CSE" : "offline", ngP?.up ? "ok" : "down");
      setProbe("r-vmcpu", vm.online ? `${Math.round(vm.cpu_pct || 0)}%` : "--%", vm.online ? `load ${(vm.load_avg || "0").split(" ")[0]}` : "offline", vm.online ? "ok" : "down");
      const vmRamPct = vm.ram_pct ?? (vm.ram_total_mb ? Math.round((vm.ram_used_mb || 0) * 100 / vm.ram_total_mb) : 0);
      setProbe("r-vmram", vm.online ? `${Math.round(vmRamPct)}%` : "--%", vm.online ? `${vm.ram_used_mb || 0} MB` : "3072 MB", !vm.online ? "down" : (vmRamPct >= 85 ? "lag" : "ok"));
      setProbe("r-hram", `${Math.round(host.ram_pct || 0)}%`, `${host.ram_used_gb || 0}/${host.ram_total_gb || 0} GB`, (host.ram_pct || 0) >= 88 ? "lag" : "");
      const dkList = vm.docker || [];
      const dkUp = dkList.filter(c => {
        const s = typeof c === "string" ? (c.split("|")[1] || "") : (c.status || "");
        return /^up\b/i.test(s) || /running/i.test(s);
      }).length;
      setProbe("r-docker", vm.online ? `${dkUp}/3` : "0/3", "containers", !vm.online ? "down" : (dkUp >= 3 ? "ok" : "lag"));

      // 2x2 Summary Tiles (accurate counts & health tones)
      const setDot = (id, tone) => {
        const el = document.getElementById(id);
        if (el) el.className = `dot ${tone}`;
      };

      const tSensV = document.getElementById("tile-sensors-val");
      const tSensS = document.getElementById("tile-sensors-sub");
      const bridgeLabel = st.bridgeRunning ? (st.activeSensors === 0 ? "idle" : "on") : "paused";
      if (tSensV) tSensV.textContent = `${st.activeSensors}/2 sensors · Bridge ${bridgeLabel}`;
      if (tSensS) {
        const modeTxt = st.isEsp32 ? "ESP32 mode" : "Virtual mode";
        const extra = !st.bridgeRunning && st.activeSensors > 0 ? " · forwarding halted" : "";
        tSensS.textContent = `${modeTxt} · ${br.forwarded} fwd / ${br.rejected} rej${extra}`;
      }
      const sensTone = (st.activeSensors === 2 && st.bridgeRunning) ? "ok" : (st.activeSensors === 0 ? "down" : "lag");
      setDot("tile-sensors-dot", sensTone);

      const svcEntries = Object.entries(vm.services || {});
      const svcTotal = svcEntries.length || 7;
      const svcUp = svcEntries.filter(([, v]) => v === "active").length;
      const tVmV = document.getElementById("tile-vm-val");
      const tVmS = document.getElementById("tile-vm-sub");
      if (tVmV) tVmV.textContent = vm.online ? `${svcUp} / ${svcTotal} services active` : "VM offline";
      if (tVmS) tVmS.textContent = vm.online ? `192.168.56.10 · up ${vm.uptime} · ${dkUp}/3 containers` : "192.168.56.10 unreachable";
      setDot("tile-vm-dot", !vm.online ? "down" : (svcUp === svcTotal && dkUp >= 3 ? "ok" : "lag"));

      const p1883Open = Boolean(st.pMap.mosquitto_1883?.up);
      const grafUp = Boolean(st.pMap.grafana_3000?.up);
      const nrUp = Boolean(st.pMap.nodered_1880?.up);
      const tSecV = document.getElementById("tile-sec-val");
      const tSecS = document.getElementById("tile-sec-sub");
      if (tSecV) {
        if (p1883Open) tSecV.textContent = "Plaintext 1883 OPEN (!)";
        else if (!st.brokerUp || !st.nginxUp) tSecV.textContent = "mTLS endpoint degraded";
        else if (!grafUp || !nrUp) tSecV.textContent = "mTLS active · Tunnel down";
        else tSecV.textContent = "mTLS + UFW + Fail2ban";
      }
      if (tSecS) {
        tSecS.textContent = `Plaintext 1883 ${p1883Open ? "OPEN (!)" : "closed"} · Grafana ${grafUp ? "up" : "down"} · Node-RED ${nrUp ? "up" : "down"}`;
      }
      const secTone = (p1883Open || !st.brokerUp || !st.nginxUp) ? "down" : ((!grafUp || !nrUp) ? "lag" : "ok");
      setDot("tile-sec-dot", secTone);

      const totalLogs = Object.values(d.log_streams || {}).reduce((a, b) => a + (b?.length || 0), 0);
      const tLogsV = document.getElementById("tile-logs-val");
      const tLogsS = document.getElementById("tile-logs-sub");
      if (tLogsV) tLogsV.textContent = `${totalLogs} buffered lines`;
      if (tLogsS) {
        const histCnt = d.telemetry_history_count;
        tLogsS.textContent = typeof histCnt === "number"
          ? `${histCnt} telemetry readings · 7 live log streams`
          : "Mosquitto, Nginx, Docker, Ubuntu auth";
      }
      setDot("tile-logs-dot", totalLogs > 0 ? "ok" : "lag");

      // Sensors View (.sw switches + live/offline/paused badges + dimmed styling)
      const swEsp = document.getElementById("sw-esp32");
      if (swEsp && swEsp.checked !== st.isEsp32) swEsp.checked = st.isEsp32;
      document.getElementById("esp32-banner")?.classList.toggle("hidden", !st.isEsp32);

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
        const pid = document.getElementById(`pid-${item.short}`);
        const subEl = document.getElementById(`sub-${item.short}`);
        const sw = document.getElementById(`sw-${item.short}`);
        const val = document.getElementById(`val-${item.short}`);

        if (rowEl) rowEl.classList.toggle("is-offline", !item.active);

        if (item.key === "bridge") {
          const brTone = !st.bridgeRunning ? "lag" : (st.activeSensors === 0 ? "lag" : (st.brokerUp && st.nginxUp ? "ok" : "down"));
          const brText = !st.bridgeRunning ? "paused" : (st.activeSensors === 0 ? "idle" : "live");
          if (dot) dot.className = `dot ${brTone}`;
          setStatusBadge(badge, brTone, brText);
          if (pid) pid.textContent = procRunning ? `PID ${procs[item.key].pid}` : "";
          if (subEl) {
            subEl.textContent = st.bridgeRunning
              ? "mTLS 8883 → HTTPS mTLS 8443 forwarder active"
              : "Bridge paused — Mobius HTTPS forwarding halted";
          }
          if (val) val.textContent = `${br.forwarded} fwd · ${br.rejected} rej`;
        } else {
          let tone = item.active ? "ok" : "down";
          let label = item.active ? "live" : "offline";
          if (item.hwLocked) {
            tone = item.active ? "ok" : "lag";
            label = item.active ? "ESP32 live" : "ESP32 awaiting";
          }
          if (dot) dot.className = `dot ${tone}`;
          setStatusBadge(badge, tone, label);
          if (pid) pid.textContent = procRunning ? `PID ${procs[item.key].pid}` : (item.hwLocked ? "HARDWARE" : "");
          if (val) {
            const t = d.telemetry?.[item.key];
            val.textContent = t && t.temperature != null
              ? `${Number(t.temperature).toFixed(1)}°C · ${Number(t.hum).toFixed(1)}%`
              : "--.-°C · --.-%";
          }
        }

        if (sw) {
          sw.disabled = item.hwLocked;
          if (sw.checked !== procRunning) sw.checked = procRunning;
        }
      }

      // System View
      const setTxt = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
      setTxt("sys-vm-uptime", vm.online ? `uptime ${vm.uptime}` : "vm offline");
      setTxt("sys-vm-cpu", vm.online ? `${Math.round(vm.cpu_pct || 0)}%` : "--%");
      setTxt("sys-vm-load", vm.online ? `load ${vm.load_avg || "--"}` : "offline");
      setTxt("sys-vm-ram", vm.online ? `${Math.round(vmRamPct)}%` : "--%");
      setTxt("sys-vm-ram-sub", vm.online ? `${vm.ram_used_mb || 0} / ${vm.ram_total_mb || 3072} MB` : "-- / 3072 MB");
      setTxt("sys-vm-disk", vm.online ? `${Math.round(vm.disk_pct || 0)}%` : "--%");
      setTxt("sys-vm-disk-sub", vm.online ? `${vm.disk_used_gb ?? "--"} / ${vm.disk_total_gb ?? "--"} GB` : "-- / -- GB");

      const sysSvcs = document.getElementById("sys-vm-services");
      if (sysSvcs) {
        sysSvcs.innerHTML = svcEntries.map(([name, stVal]) => `
          <div class="sys-row">
            <div class="sys-row-l"><span class="dot ${stVal === "active" ? "ok" : "down"}"></span><span class="sys-row-k">${esc(name)}</span></div>
            <div class="sys-row-r ${stVal === "active" ? "ok" : "down"}">${esc(stVal)}</div>
          </div>
        `).join("") || '<div class="sys-row"><div class="sys-row-s">VM services unavailable</div></div>';
      }

      const sysDk = document.getElementById("sys-vm-docker");
      if (sysDk) {
        sysDk.innerHTML = dkList.map(c => {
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
        }).join("") || '<div class="sys-row"><div class="sys-row-s">No containers reported</div></div>';
      }

      setTxt("sys-host-mosq", `mosquitto: ${host.mosquitto_service || "unknown"}`);
      setTxt("sys-host-cpu", `${Math.round(host.cpu_pct || 0)}%`);
      setTxt("sys-host-cores", `${host.cpu_cores || "--"} logical cores`);
      setTxt("sys-host-ram", `${Math.round(host.ram_pct || 0)}%`);
      setTxt("sys-host-ram-sub", `${host.ram_used_gb || 0} / ${host.ram_total_gb || 0} GB`);

      const sysEp = document.getElementById("sys-endpoints");
      if (sysEp) {
        sysEp.innerHTML = (d.probes || []).map(p => {
          let dotCls = p.up ? "ok" : "down";
          let rCls = p.up ? "ok" : "down";
          let label = p.up ? `UP · ${p.latency_ms}ms` : "DOWN";
          if (p.expect_closed) {
            dotCls = p.up ? "down" : "ok";
            rCls = p.up ? "down" : "ok";
            label = p.up ? "OPEN (!)" : "CLOSED";
          }
          const embedTab = p.id === "grafana_3000" ? "grafana" : (p.id === "nodered_1880" ? "nodered" : null);
          const embedBtn = embedTab ? `<button class="s-pill" type="button" data-go-embed="${embedTab}">Embed</button>` : "";
          const openLink = p.url ? `<a class="s-pill" href="${esc(p.url)}" target="_blank" rel="noopener">Open &#8599;</a>` : "";
          return `<div class="sys-row">
            <div class="sys-row-l">
              <span class="dot ${dotCls}"></span>
              <div class="sys-row-text"><div class="sys-row-k">${esc(p.label)}</div><div class="sys-row-s">${esc(p.host)}:${esc(p.port)}</div></div>
            </div>
            <div class="sys-row-r ${rCls}">
              <span>${label}</span>${embedBtn}${openLink}
            </div>
          </div>`;
        }).join("");
      }

      // Sync embedded Grafana & Node-RED workspace probes
      syncEmbedWorkspace("grafana");
      syncEmbedWorkspace("nodered");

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
        }
      }
      window.Greenhouse3D?.update?.({
        sensor01Running: st.sensor01Running,
        sensor02bRunning: st.sensor02bRunning,
        bridgeRunning: st.bridgeRunning,
        brokerUp: st.brokerUp,
        vmOnline: st.vmOnline,
        nginxUp: st.nginxUp,
        mode: d.mode || "virtual",
        telemetry: d.telemetry || {},
        pipelineStatus: st.pipelineStatus,
        bridge: br,
        processes: procs,
        probes: d.probes || [],
        vm_stats: vm,
      });
    } catch {
      const pBadge = document.getElementById("pipeline-badge");
      const pDot = document.getElementById("pipeline-dot");
      const pTag = document.getElementById("pipeline-tag");
      if (pBadge) pBadge.className = "pipeline-badge down";
      if (pDot) pDot.className = "dot down";
      if (pTag) pTag.textContent = "Panel offline";
      const hl = document.getElementById("headline");
      const sub = document.getElementById("sub");
      if (hl) hl.textContent = "Panel offline.";
      if (sub) sub.textContent = "Cannot reach local Control Panel backend at /api/state.";
    }
  }

  /* ========================================================================
     Export Modal Dialog (CSV Export + PDF Report)
     ======================================================================== */
  function updateCsvDatasetCount() {
    const boxes = document.querySelectorAll('#csv-datasets input[type="checkbox"]');
    const checked = Array.from(boxes).filter(b => b.checked).length;
    const countEl = document.getElementById("csv-ds-count");
    if (countEl) countEl.textContent = `${checked} / ${boxes.length} selected`;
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

    const streams = d.log_streams || {};
    const totalLogs = Object.values(streams).reduce((a, b) => a + (b?.length || 0), 0);
    const histCnt = d.telemetry_history_count ?? 0;
    const meta = document.getElementById("export-modal-meta");
    if (meta) {
      meta.textContent = `Live snapshot · ${histCnt} telemetry readings · ${totalLogs} buffered log lines`;
    }

    const dsCounts = {
      telemetry: histCnt,
      mosquitto: (streams.mosquitto || []).length,
      nginx_onem2m: (streams.nginx_onem2m || []).length,
      ubuntu_auth: (streams.ubuntu_auth || []).length,
      docker_monitoring: (streams.docker_monitoring || []).length,
      bridge: (streams.bridge || []).length,
      sensors_proc: (streams.sensor01 || []).length + (streams.sensor02b || []).length,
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
    modal.classList.remove("hidden");
    setExpStatus("export-csv-status", "", "");
    setExpStatus("export-pdf-status", "", "");
    updateCsvDatasetCount();
    updateExportModalLiveMeta();
  }

  function closeExportModal() {
    document.getElementById("export-modal")?.classList.add("hidden");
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
      setExpStatus("export-csv-status", "err", "Select at least one dataset to export.");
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
    setExpStatus("export-csv-status", "", "Generating export…");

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
      setExpStatus("export-csv-status", "ok", `Downloaded ${filename} (${formatBytes(blob.size)})`);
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
      theme: EXPORT_CFG.pdf.theme,
      paper: EXPORT_CFG.pdf.paper,
      sections,
      log_streams: logStreams,
      max_log_rows: Number(EXPORT_CFG.pdf.max_log_rows) || 50,
    };
  }

  async function runReportExport(format) {
    const payload = buildReportPayload(format);
    const anySection = Object.values(payload.sections).some(Boolean);
    if (!anySection) {
      setExpStatus("export-pdf-status", "err", "Select at least one report section.");
      return;
    }

    const isPdf = format === "pdf";
    const btn = document.getElementById(isPdf ? "btn-download-pdf" : "btn-preview-report");
    const otherBtn = document.getElementById(isPdf ? "btn-preview-report" : "btn-download-pdf");
    const idleText = isPdf ? "Download PDF" : "Preview Report";
    const busyText = isPdf ? "Rendering PDF…" : "Building Preview…";

    setBtnLoading(btn, true, busyText, idleText);
    if (otherBtn) otherBtn.disabled = true;
    setExpStatus("export-pdf-status", "", isPdf ? "Rendering styled PDF report…" : "Generating HTML preview…");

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
        setExpStatus("export-pdf-status", "ok", `Downloaded ${filename} (${formatBytes(blob.size)})`);
      } else {
        const htmlText = await res.text();
        const blob = new Blob([htmlText], { type: "text/html; charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const win = window.open(url, "_blank", "noopener");
        if (win) {
          setExpStatus("export-pdf-status", "ok", "Preview opened in new tab.");
        } else {
          setExpStatus(
            "export-pdf-status",
            "ok",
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
  async function sendControl(target, action) {
    await fetch("/api/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target, action }),
    });
    await poll();
  }

  async function sendMode(mode) {
    await fetch("/api/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
    });
    await poll();
  }

  function renderInline(text) {
    let s = esc(text);
    const spans = [];
    s = s.replace(/`([^`]+)`/g, (_, code) => { spans.push(`<code>${code}</code>`); return `\x00C${spans.length - 1}\x00`; });
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|[^)\s]+)\)/g, (_, label, href) => {
      const safe = /^https?:\/\//i.test(href) ? href : "#";
      return `<a href="${safe}"${safe !== "#" ? ' target="_blank" rel="noopener"' : ""}>${label}</a>`;
    });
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
      if (/^\s*```/.test(line)) {
        const buf = []; i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(esc(lines[i])); i++; }
        i++; out.push(`<pre><code>${buf.join("\n")}</code></pre>`); continue;
      }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push("<hr />"); i++; continue; }
      const hm = line.match(/^(#{1,4})\s+(.*)$/);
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
        out.push(`<ol>${items.join("")}</ol>`); continue;
      }
      const p = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,4}\s|>\s?|[-*+]\s|\d+\.\s|-{3,}\s*$)/.test(lines[i]) && !(lines[i].includes("|") && i + 1 < lines.length && isSep(lines[i + 1]))) {
        p.push(renderInline(lines[i].trim())); i++;
      }
      out.push(`<p>${p.join(" ")}</p>`);
    }
    return out.join("\n");
  }

  async function loadDoc(rawName) {
    const name = DOC_ALIASES[rawName] || rawName;
    const body = document.getElementById("doc-body");
    if (body) body.innerHTML = "<p>Loading…</p>";
    try {
      const res = await fetch("/api/doc?name=" + encodeURIComponent(name));
      const data = await res.json();
      if (body) body.innerHTML = renderMarkdown(data.content || data.error || "Document not found.");
    } catch {
      if (body) body.innerHTML = "<p>Failed to load document.</p>";
    }
  }

  /* ========================================================================
     DOM Event Wiring
     ======================================================================== */
  document.addEventListener("DOMContentLoaded", () => {
    // Tabs, wordmark & clickable tiles
    document.querySelectorAll("[data-tab]").forEach(el => {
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
    for (const key of Object.keys(EMBEDS)) {
      const cfg = EMBEDS[key];
      document.getElementById(cfg.reloadBtnId)?.addEventListener("click", () => reloadEmbed(key));
      document.getElementById(cfg.fsBtnId)?.addEventListener("click", () => toggleEmbedFullscreen(key));
      document.getElementById(cfg.retryBtnId)?.addEventListener("click", async () => {
        await poll();
        const pMap = Object.fromEntries((LAST_STATE?.probes || []).map(p => [p.id, p]));
        if (pMap[cfg.probeId]?.up) {
          EMBED_FORCE_LOAD[key] = false;
          syncEmbedWorkspace(key);
        }
      });
    }
    document.addEventListener("fullscreenchange", updateFullscreenButtons);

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
    document.getElementById("cust-theme")?.addEventListener("click", e => {
      const btn = e.target.closest("[data-theme-opt]");
      if (!btn) return;
      PREFS.theme = btn.dataset.themeOpt === "light" ? "light" : "dark";
      savePrefs();
      applyTheme();
    });
    custPop?.addEventListener("change", e => {
      const inp = e.target;
      if (!inp.dataset.prefGroup) return;
      PREFS[inp.dataset.prefGroup][inp.dataset.prefKey] = inp.checked;
      savePrefs();
      applyPrefs();
    });
    document.getElementById("btn-cust-reset")?.addEventListener("click", () => {
      PREFS = structuredClone(DEFAULT_PREFS);
      savePrefs();
      renderCustomizePop();
      applyPrefs();
    });

    // Export Modal triggers & close
    document.getElementById("btn-open-export")?.addEventListener("click", () => openExportModal());
    document.getElementById("btn-logs-export")?.addEventListener("click", () => openExportModal("csv"));
    document.getElementById("btn-export-close")?.addEventListener("click", closeExportModal);
    document.getElementById("export-modal")?.addEventListener("click", e => {
      if (e.target === e.currentTarget) closeExportModal();
    });

    document.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      const modal = document.getElementById("export-modal");
      if (modal && !modal.classList.contains("hidden")) {
        closeExportModal();
        return;
      }
      for (const cfg of Object.values(EMBEDS)) {
        const shell = document.getElementById(cfg.shellId);
        if (shell?.classList.contains("is-fullscreen")) {
          shell.classList.remove("is-fullscreen");
          updateFullscreenButtons();
        }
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

    // Hero Start/Stop All
    document.getElementById("btn-start-all")?.addEventListener("click", () => sendControl("all", "start"));
    document.getElementById("btn-stop-all")?.addEventListener("click", () => sendControl("all", "stop"));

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
      await fetch("/api/logs/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stream: PREFS.activeStream }),
      });
      LAST_LOG_RENDER_KEY = "";
      await poll();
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
      document.querySelectorAll("#doc-seg .seg-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      loadDoc(btn.dataset.doc);
    });

    applyPrefs();
    poll();
    setInterval(poll, 1000);
  });
})();
