/* Smart Greenhouse Control Panel — Frontend Controller (1s live polling) */
(() => {
  const WIDGETS = [
    { id: "scene3d", el: "widget-scene3d", label: "3D Greenhouse Digital Twin" },
    { id: "controls", el: "widget-controls", label: "Sensors & Bridge Controls" },
    { id: "vm", el: "widget-vm", label: "Ubuntu VM Gauges, Services & Docker" },
    { id: "host", el: "widget-host", label: "Windows Host & Infrastructure Endpoints" },
    { id: "logs", el: "sec-logs", label: "Live Log Console" },
    { id: "docs", el: "widget-docs", label: "Project Documentation Bar" },
  ];

  const STREAMS = [
    { id: "mosquitto", label: "mosquitto" },
    { id: "nginx_onem2m", label: "nginx_onem2m" },
    { id: "docker_monitoring", label: "docker_monitoring" },
    { id: "ubuntu_auth", label: "ubuntu_auth" },
    { id: "sensor01", label: "sensor01" },
    { id: "sensor02b", label: "sensor02b" },
    { id: "bridge", label: "bridge" },
  ];

  const DEFAULT_PREFS = {
    widgets: { scene3d: true, controls: true, vm: true, host: true, logs: true, docs: true },
    streams: { mosquitto: true, nginx_onem2m: true, docker_monitoring: true, ubuntu_auth: true, sensor01: true, sensor02b: true, bridge: true },
    activeStream: "mosquitto",
  };

  let PREFS = loadPrefs();
  let LAST_STREAMS = {};
  let LAST_TS = { sensor01: null, sensor02b: null };
  let LOG_PAUSED = false;
  let LOG_QUERY = "";
  let SCENE_INIT = false;

  function loadPrefs() {
    try {
      const raw = localStorage.getItem("gh_panel_prefs_v3");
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
    try { localStorage.setItem("gh_panel_prefs_v3", JSON.stringify(PREFS)); } catch {}
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /* SVG Circular Radial Ring Gauge */
  function renderGauge(elId, pct, label, sublabel, tone = "primary") {
    const el = document.getElementById(elId);
    if (!el) return;
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const r = 34;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - clamped / 100);
    const strokeVar = tone === "secondary" ? "var(--md-secondary)"
      : tone === "tertiary" ? "var(--md-tertiary)"
      : clamped >= 85 ? "var(--md-error)" : "var(--md-primary)";

    el.innerHTML = `
      <svg class="gauge-svg" viewBox="0 0 88 88" aria-label="${esc(label)} ${clamped}%">
        <circle class="gauge-bg" cx="44" cy="44" r="${r}" />
        <circle class="gauge-fg" cx="44" cy="44" r="${r}"
          style="stroke:${strokeVar};stroke-dasharray:${circ.toFixed(1)};stroke-dashoffset:${offset.toFixed(1)}" />
        <text class="gauge-val mono" x="44" y="48" text-anchor="middle">${Math.round(clamped)}%</text>
      </svg>
      <div class="gauge-label">${esc(label)}</div>
      <div class="gauge-sub mono">${esc(sublabel)}</div>
    `;
  }

  /* Colorize a single log line */
  function formatLogLine(line) {
    let s = esc(line);
    s = s.replace(/^(\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[^\s]*)/, '<span class="log-ts">$1</span>');
    if (/error|fail|denied|reject|refused|critical|alert/i.test(line)) {
      return `<div class="log-line log-err">${s}</div>`;
    }
    if (/warn|timeout|disconnect|retry/i.test(line)) {
      return `<div class="log-line log-warn">${s}</div>`;
    }
    if (/forwarded|connected|active|started|2001|200 OK/i.test(line)) {
      return `<div class="log-line log-ok">${s}</div>`;
    }
    return `<div class="log-line">${s}</div>`;
  }

  function renderLogChips() {
    const enabled = STREAMS.filter(s => PREFS.streams[s.id]);
    if (enabled.length && !PREFS.streams[PREFS.activeStream]) {
      PREFS.activeStream = enabled[0].id;
    }
    const container = document.getElementById("log-chips");
    if (!container) return;
    container.innerHTML = enabled.map(s => {
      const cnt = (LAST_STREAMS[s.id] || []).length;
      const active = PREFS.activeStream === s.id ? "active" : "";
      return `<button class="m3-chip log-chip ${active}" data-stream="${s.id}">
        <span class="mono">${esc(s.label)}</span>
        <span class="chip-count mono">${cnt}</span>
      </button>`;
    }).join("");
  }

  function renderLogTerminal() {
    const term = document.getElementById("log-terminal");
    if (!term) return;
    const rawLines = LAST_STREAMS[PREFS.activeStream] || [];
    const q = LOG_QUERY.trim().toLowerCase();
    const filtered = q ? rawLines.filter(l => l.toLowerCase().includes(q)) : rawLines;
    if (!filtered.length) {
      term.innerHTML = `<div class="log-line" style="color:var(--md-on-surface-variant)">No matching log lines in ${esc(PREFS.activeStream)}.</div>`;
      return;
    }
    term.innerHTML = filtered.map(formatLogLine).join("");
    if (!LOG_PAUSED) {
      term.scrollTop = term.scrollHeight;
    }
  }

  function applyPrefs() {
    for (const w of WIDGETS) {
      const el = document.getElementById(w.el);
      if (el) el.classList.toggle("hidden", !PREFS.widgets[w.id]);
    }
    renderLogChips();
    renderLogTerminal();
  }

  /* Process Row Updater */
  function updateProcess(name, info, isEsp32) {
    const running = Boolean(info && info.running);
    const dot = document.getElementById(`dot-${name}`);
    const badge = document.getElementById(`badge-${name}`);
    const pid = document.getElementById(`pid-${name}`);
    const btnStart = document.getElementById(`btn-start-${name}`);
    const btnStop = document.getElementById(`btn-stop-${name}`);
    if (!dot || !badge) return;

    if (name === "sensor01" && isEsp32) {
      dot.className = "status-dot warn";
      badge.className = "m3-chip chip-warn";
      badge.textContent = "HARDWARE";
      pid.textContent = "-";
      btnStart.disabled = true;
      btnStop.disabled = true;
      return;
    }

    dot.className = `status-dot ${running ? "up" : "down"}`;
    badge.className = `m3-chip ${running ? "chip-ok" : "chip-err"}`;
    badge.textContent = running ? "ACTIVE" : "STOPPED";
    pid.textContent = running ? String(info.pid) : "-";
    btnStart.disabled = running;
    btnStop.disabled = !running;
  }

  /* Main 1-second Poll */
  async function poll() {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const d = await res.json();

      const connDot = document.getElementById("conn-dot");
      if (connDot) connDot.className = "status-dot up";

      const gitEl = document.getElementById("git-badge");
      if (gitEl) gitEl.textContent = `git: ${d.git?.head || "unknown"}`;

      const isEsp32 = d.mode === "esp32";
      document.getElementById("mode-virtual")?.classList.toggle("active", !isEsp32);
      document.getElementById("mode-esp32")?.classList.toggle("active", isEsp32);
      document.getElementById("esp32-banner")?.classList.toggle("hidden", !isEsp32);

      updateProcess("sensor01", d.processes?.sensor01, isEsp32);
      updateProcess("sensor02b", d.processes?.sensor02b, false);
      updateProcess("bridge", d.processes?.bridge, false);

      // Telemetry + 3D packet pulse trigger
      for (const s of ["sensor01", "sensor02b"]) {
        const t = d.telemetry?.[s];
        const text = t ? `${Number(t.temperature).toFixed(1)} C / ${Number(t.hum).toFixed(1)} %` : "--.- C / --.- %";
        const valEl = document.getElementById(`val-${s}`);
        const hudEl = document.getElementById(`hud-${s}`);
        if (valEl) valEl.textContent = text;
        if (hudEl) hudEl.textContent = text;
        if (t && t.ts && t.ts !== LAST_TS[s]) {
          LAST_TS[s] = t.ts;
          window.Greenhouse3D?.pulsePacket?.(s);
        }
      }

      const br = d.bridge || { forwarded: 0, rejected: 0 };
      const brEl = document.getElementById("val-bridge");
      if (brEl) brEl.textContent = `${br.forwarded} fwd / ${br.rejected} rej`;
      const hudBr = document.getElementById("hud-bridge");
      if (hudBr) hudBr.textContent = `${br.forwarded} fwd`;

      // Ubuntu VM Gauges + 7 Services + 3 Docker Containers
      const vm = d.vm_stats || {};
      const upEl = document.getElementById("vm-uptime");
      if (upEl) upEl.textContent = vm.online ? `UP ${vm.uptime}` : "VM OFFLINE";

      const vmRamPct = vm.ram_pct ?? (vm.ram_total_mb ? Math.round((vm.ram_used_mb || 0) * 100 / vm.ram_total_mb) : 0);
      renderGauge("gauge-vm-cpu", vm.online ? vm.cpu_pct : 0, "VM CPU", vm.online ? `load ${(vm.load_avg || "0").split(" ")[0]}` : "offline", "primary");
      renderGauge("gauge-vm-ram", vm.online ? vmRamPct : 0, "VM RAM", vm.online ? `${vm.ram_used_mb || 0} / ${vm.ram_total_mb || 3072} MB` : "--", "secondary");
      renderGauge("gauge-vm-disk", vm.online ? vm.disk_pct : 0, "VM Disk", vm.online ? `${vm.disk_used_gb ?? "--"} / ${vm.disk_total_gb ?? "--"} GB` : "--", "tertiary");

      const svcsEl = document.getElementById("vm-services");
      if (svcsEl) {
        const entries = Object.entries(vm.services || {});
        svcsEl.innerHTML = entries.length
          ? entries.map(([name, st]) => `<span class="m3-chip ${st === "active" ? "chip-ok" : "chip-err"} mono">${esc(name)}: ${esc(st)}</span>`).join("")
          : '<span class="m3-chip chip-tonal">Waiting for VM services...</span>';
      }

      const dkEl = document.getElementById("vm-docker");
      if (dkEl) {
        const containers = vm.docker || [];
        dkEl.innerHTML = containers.length
          ? containers.map(c => {
              const name = typeof c === "string" ? c.split("|")[0] : (c.name || "container");
              const status = typeof c === "string" ? (c.split("|")[1] || "running") : (c.status || "running");
              const image = typeof c === "string" ? "" : (c.image || "");
              return `<div class="docker-card">
                <div class="docker-head"><span class="status-dot up"></span><span class="mono">${esc(name)}</span></div>
                <div class="docker-status">${esc(status)}</div>
                ${image ? `<div class="docker-img mono">${esc(image)}</div>` : ""}
              </div>`;
            }).join("")
          : '<span class="m3-chip chip-tonal">No containers reported</span>';
      }

      // Windows Host Gauges + Endpoints
      const host = d.host_stats || {};
      renderGauge("gauge-host-cpu", host.cpu_pct || 0, "Host CPU", `${host.cpu_cores || "--"} cores`, "primary");
      renderGauge("gauge-host-ram", host.ram_pct || 0, "Host RAM", `${host.ram_used_gb || 0} / ${host.ram_total_gb || 0} GB`, "secondary");

      const mosqEl = document.getElementById("host-mosq-badge");
      if (mosqEl) {
        const running = host.mosquitto_service === "running";
        mosqEl.textContent = `Mosquitto: ${host.mosquitto_service || "unknown"}`;
        mosqEl.className = `m3-chip mono ${running ? "chip-ok" : "chip-warn"}`;
      }

      const epEl = document.getElementById("endpoints-list");
      if (epEl) {
        epEl.innerHTML = (d.probes || []).map(p => {
          let dotCls = p.up ? "up" : "down";
          let chipCls = p.up ? "chip-ok" : "chip-err";
          let statusText = p.up ? `UP ${p.latency_ms}ms` : "DOWN";
          if (p.expect_closed) {
            dotCls = p.up ? "down" : "up";
            chipCls = p.up ? "chip-err" : "chip-ok";
            statusText = p.up ? "OPEN (!)" : "CLOSED";
          }
          const openBtn = p.url ? `<a class="m3-btn m3-btn-tonal" href="${esc(p.url)}" target="_blank" rel="noopener">Open</a>` : "";
          return `<div class="endpoint-row">
            <div class="endpoint-info">
              <span class="status-dot ${dotCls}"></span>
              <div>
                <div class="endpoint-name">${esc(p.label)}</div>
                <div class="endpoint-addr mono">${esc(p.host)}:${esc(p.port)}</div>
              </div>
            </div>
            <div class="endpoint-right">
              ${openBtn}
              <span class="m3-chip ${chipCls} mono">${statusText}</span>
            </div>
          </div>`;
        }).join("");
      }

      // Live Logs
      LAST_STREAMS = d.log_streams || {};
      renderLogChips();
      renderLogTerminal();

      // Update 3D Digital Twin
      if (!SCENE_INIT && window.Greenhouse3D?.init) {
        const wrap = document.getElementById("three-canvas-wrap");
        if (wrap) {
          window.Greenhouse3D.init(wrap);
          SCENE_INIT = true;
        }
      }
      window.Greenhouse3D?.update?.(d);
    } catch {
      const connDot = document.getElementById("conn-dot");
      if (connDot) connDot.className = "status-dot down";
    }
  }

  /* API Actions */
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

  /* GFM Markdown Renderer for Side Sheet */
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

  /* Modals: Side Sheet + Customize Dialog */
  function closeModals() {
    document.getElementById("scrim")?.classList.remove("open");
    document.getElementById("doc-sheet")?.classList.remove("open");
    document.getElementById("customize-dialog")?.classList.remove("open");
  }

  async function openDoc(name) {
    document.getElementById("sheet-title").textContent = name;
    document.getElementById("sheet-body").innerHTML = "<p>Loading...</p>";
    document.getElementById("scrim").classList.add("open");
    document.getElementById("doc-sheet").classList.add("open");
    try {
      const res = await fetch("/api/doc?name=" + encodeURIComponent(name));
      const data = await res.json();
      document.getElementById("sheet-body").innerHTML = renderMarkdown(data.content || data.error || "Document not found.");
    } catch {
      document.getElementById("sheet-body").innerHTML = "<p>Failed to load document.</p>";
    }
  }

  function openCustomize() {
    document.getElementById("pref-widgets").innerHTML = WIDGETS.map(w => `
      <label class="switch-row">
        <span>${esc(w.label)}</span>
        <span class="m3-switch">
          <input type="checkbox" data-pref-group="widgets" data-pref-key="${w.id}" ${PREFS.widgets[w.id] ? "checked" : ""} />
          <span class="m3-slider"></span>
        </span>
      </label>
    `).join("");
    document.getElementById("pref-streams").innerHTML = STREAMS.map(s => `
      <label class="switch-row">
        <span class="mono">${esc(s.label)}</span>
        <span class="m3-switch">
          <input type="checkbox" data-pref-group="streams" data-pref-key="${s.id}" ${PREFS.streams[s.id] ? "checked" : ""} />
          <span class="m3-slider"></span>
        </span>
      </label>
    `).join("");
    document.getElementById("scrim").classList.add("open");
    document.getElementById("customize-dialog").classList.add("open");
  }

  /* Wire Event Listeners */
  document.addEventListener("DOMContentLoaded", () => {
    // Nav Rail
    document.querySelectorAll(".nav-item[data-scroll]").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".nav-item").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById(btn.dataset.scroll)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    document.getElementById("nav-docs")?.addEventListener("click", () => openDoc("docs/PROPOSAL_SMART_GREENHOUSE.md"));
    document.getElementById("nav-customize")?.addEventListener("click", openCustomize);
    document.getElementById("btn-customize")?.addEventListener("click", openCustomize);

    // Camera presets
    document.querySelectorAll(".cam-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".cam-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        window.Greenhouse3D?.setCamera?.(btn.dataset.cam);
      });
    });

    // Mode segmented
    document.getElementById("mode-virtual")?.addEventListener("click", () => sendMode("virtual"));
    document.getElementById("mode-esp32")?.addEventListener("click", () => sendMode("esp32"));

    // Process controls
    document.getElementById("btn-start-all")?.addEventListener("click", () => sendControl("all", "start"));
    document.getElementById("btn-stop-all")?.addEventListener("click", () => sendControl("all", "stop"));
    for (const t of ["sensor01", "sensor02b", "bridge"]) {
      document.getElementById(`btn-start-${t}`)?.addEventListener("click", () => sendControl(t, "start"));
      document.getElementById(`btn-stop-${t}`)?.addEventListener("click", () => sendControl(t, "stop"));
    }

    // Logs toolbar & chips
    document.getElementById("log-search")?.addEventListener("input", e => {
      LOG_QUERY = e.target.value || "";
      renderLogTerminal();
    });
    document.getElementById("btn-log-pause")?.addEventListener("click", e => {
      LOG_PAUSED = !LOG_PAUSED;
      e.currentTarget.innerHTML = LOG_PAUSED
        ? '<span class="ms">play_arrow</span><span>Resume</span>'
        : '<span class="ms">pause</span><span>Pause</span>';
    });
    document.getElementById("btn-log-clear")?.addEventListener("click", async () => {
      await fetch("/api/logs/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stream: PREFS.activeStream }),
      });
      await poll();
    });
    document.getElementById("log-chips")?.addEventListener("click", e => {
      const chip = e.target.closest(".log-chip");
      if (!chip) return;
      PREFS.activeStream = chip.dataset.stream;
      savePrefs();
      renderLogChips();
      renderLogTerminal();
    });

    // Docs buttons
    document.querySelectorAll("[data-doc]").forEach(btn => {
      btn.addEventListener("click", () => openDoc(btn.dataset.doc));
    });

    // Modals & Customize toggles
    document.getElementById("scrim")?.addEventListener("click", closeModals);
    document.getElementById("btn-close-sheet")?.addEventListener("click", closeModals);
    document.getElementById("btn-close-dialog")?.addEventListener("click", closeModals);
    document.getElementById("btn-done-dialog")?.addEventListener("click", closeModals);
    document.getElementById("btn-reset-prefs")?.addEventListener("click", () => {
      PREFS = structuredClone(DEFAULT_PREFS);
      savePrefs();
      applyPrefs();
      openCustomize();
    });
    document.getElementById("customize-dialog")?.addEventListener("change", e => {
      const inp = e.target;
      if (!inp.dataset.prefGroup) return;
      PREFS[inp.dataset.prefGroup][inp.dataset.prefKey] = inp.checked;
      savePrefs();
      applyPrefs();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeModals(); });

    applyPrefs();
    poll();
    setInterval(poll, 1000);
  });
})();
