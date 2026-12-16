/* Smart Greenhouse Control Panel — netbug-style Controller (1s live polling) */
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

  const DOC_ALIASES = {
    "docs/RTM.md": "docs/LAB2_RTM.md",
  };

  const DEFAULT_PREFS = {
    widgets: { scene3d: true, probes: true, tiles: true },
    streams: { mosquitto: true, nginx_onem2m: true, docker_monitoring: true, ubuntu_auth: true, sensor01: true, sensor02b: true, bridge: true },
    activeStream: "mosquitto",
  };

  let PREFS = loadPrefs();
  let LAST_STREAMS = {};
  let LAST_TS = { sensor01: null, sensor02b: null };
  let LOG_PAUSED = false;
  let LOG_QUERY = "";
  let SCENE_INIT = false;
  let CURRENT_TAB = "live";
  let DOC_LOADED = false;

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

  /* Tab Switching */
  function switchTab(tab) {
    CURRENT_TAB = tab;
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
    if (tab === "docs" && !DOC_LOADED) {
      DOC_LOADED = true;
      loadDoc("docs/PROPOSAL_SMART_GREENHOUSE.md");
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  /* Customize Popover */
  function renderCustomizePop() {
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

  /* Logs */
  function formatLogLine(line) {
    let s = esc(line);
    s = s.replace(/^(\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[^\s]*)/, '<span class="log-ts">$1</span>');
    let cls = "log-line";
    if (/error|fail|denied|reject|refused|critical|alert/i.test(line)) cls += " log-err";
    else if (/warn|timeout|disconnect|retry/i.test(line)) cls += " log-warn";
    else if (/forwarded|connected|active|started|2001|200 OK/i.test(line)) cls += " log-ok";
    return `<div class="${cls}">${s}</div>`;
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
      return `<button class="seg-btn${active}" type="button" role="tab" data-stream="${s.id}">${esc(s.label)} <span style="opacity:.55">${cnt}</span></button>`;
    }).join("");
  }

  function renderLogs() {
    const box = document.getElementById("log");
    const empty = document.getElementById("log-empty");
    const jump = document.getElementById("jump");
    if (!box) return;
    const raw = LAST_STREAMS[PREFS.activeStream] || [];
    const q = LOG_QUERY.trim().toLowerCase();
    const lines = q ? raw.filter(l => l.toLowerCase().includes(q)) : raw;

    if (!lines.length) {
      box.innerHTML = "";
      empty?.classList.remove("hidden");
      jump?.classList.add("hidden");
      return;
    }
    empty?.classList.add("hidden");
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
    box.innerHTML = lines.map(formatLogLine).join("");
    if (!LOG_PAUSED && nearBottom) {
      box.scrollTop = box.scrollHeight;
      jump?.classList.add("hidden");
    } else if (LOG_PAUSED || !nearBottom) {
      jump?.classList.remove("hidden");
    }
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

  /* Main 1-second Poll */
  async function poll() {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const d = await res.json();

      const ver = document.getElementById("m-ver");
      if (ver) ver.textContent = `${d.git?.branch || "main"} · ${d.git?.head || "-------"}`;

      const isEsp32 = d.mode === "esp32";
      const procs = d.processes || {};
      const runCount = ["sensor01", "sensor02b", "bridge"].filter(k => procs[k]?.running).length;
      const vm = d.vm_stats || {};
      const host = d.host_stats || {};
      const br = d.bridge || { forwarded: 0, rejected: 0 };

      // Hero headline & sub
      const hl = document.getElementById("headline");
      const sub = document.getElementById("sub");
      if (hl) {
        if (!vm.online) hl.textContent = "VM unreachable.";
        else if (runCount > 0) hl.textContent = "Telemetry streaming.";
        else hl.textContent = "All systems nominal.";
      }
      if (sub) {
        sub.textContent = `mTLS 8883 → HTTPS mTLS 8443 · ${vm.online ? `VM up ${vm.uptime}` : "VM offline"} · ${isEsp32 ? "ESP32 hardware mode" : "Virtual mode"}`;
      }

      // Hero big metrics (equal-weight Temperature °C + Humidity % RH)
      for (const [short, key] of [["s01", "sensor01"], ["s02b", "sensor02b"]]) {
        const t = d.telemetry?.[key];
        const running = Boolean(procs[key]?.running);
        const tempEl = document.getElementById(`hero-${short}-temp`);
        const humEl = document.getElementById(`hero-${short}-hum`);
        const subEl = document.getElementById(`hero-${short}-sub`);
        if (tempEl) tempEl.textContent = t ? `${Number(t.temperature).toFixed(1)}°C` : "--.-°C";
        if (humEl) humEl.innerHTML = t ? `${Number(t.hum).toFixed(1)}% <span class="bm-unit">RH</span>` : `--.-% <span class="bm-unit">RH</span>`;
        if (subEl) {
          const st = (key === "sensor01" && isEsp32) ? "hardware" : (running ? "live" : "stopped");
          subEl.textContent = st;
        }
        if (t && t.ts && t.ts !== LAST_TS[key]) {
          LAST_TS[key] = t.ts;
          window.Greenhouse3D?.pulsePacket?.(key);
        }
      }

      // 6-col unboxed probe strip
      const pMap = Object.fromEntries((d.probes || []).map(p => [p.id, p]));
      const mosqP = pMap.mosquitto_8883;
      const ngP = pMap.nginx_8443;
      setProbe("r-mosq", mosqP?.up ? `${mosqP.latency_ms}ms` : "DOWN", mosqP?.up ? "mTLS active" : "offline", mosqP?.up ? "ok" : "down");
      setProbe("r-nginx", ngP?.up ? `${ngP.latency_ms}ms` : "DOWN", ngP?.up ? "Mobius CSE" : "offline", ngP?.up ? "ok" : "down");
      setProbe("r-vmcpu", vm.online ? `${Math.round(vm.cpu_pct || 0)}%` : "--%", vm.online ? `load ${(vm.load_avg || "0").split(" ")[0]}` : "offline", vm.online ? "ok" : "down");
      const vmRamPct = vm.ram_pct ?? (vm.ram_total_mb ? Math.round((vm.ram_used_mb || 0) * 100 / vm.ram_total_mb) : 0);
      setProbe("r-vmram", vm.online ? `${Math.round(vmRamPct)}%` : "--%", vm.online ? `${vm.ram_used_mb || 0} MB` : "3072 MB", vmRamPct >= 85 ? "lag" : "ok");
      setProbe("r-hram", `${Math.round(host.ram_pct || 0)}%`, `${host.ram_used_gb || 0}/${host.ram_total_gb || 0} GB`, (host.ram_pct || 0) >= 88 ? "lag" : "");
      const dkCount = (vm.docker || []).length;
      setProbe("r-docker", `${dkCount}/3`, "containers", dkCount >= 3 ? "ok" : "lag");

      // 2x2 Summary Tiles
      const tSensV = document.getElementById("tile-sensors-val");
      const tSensS = document.getElementById("tile-sensors-sub");
      if (tSensV) tSensV.textContent = `${runCount} / 3 running`;
      if (tSensS) tSensS.textContent = `${isEsp32 ? "ESP32 mode" : "Virtual mode"} · ${br.forwarded} fwd / ${br.rejected} rej`;

      const svcEntries = Object.entries(vm.services || {});
      const svcUp = svcEntries.filter(([, v]) => v === "active").length;
      const tVmV = document.getElementById("tile-vm-val");
      const tVmS = document.getElementById("tile-vm-sub");
      if (tVmV) tVmV.textContent = vm.online ? `${svcUp} / ${svcEntries.length || 7} services active` : "VM offline";
      if (tVmS) tVmS.textContent = vm.online ? `192.168.56.10 · up ${vm.uptime} · ${dkCount} containers` : "192.168.56.10 unreachable";

      const p1883 = pMap.mosquitto_1883;
      const tSecS = document.getElementById("tile-sec-sub");
      if (tSecS) tSecS.textContent = `Plaintext 1883 ${p1883?.up ? "OPEN (!)" : "closed"} · Grafana ${pMap.grafana_3000?.up ? "up" : "down"} · Node-RED ${pMap.nodered_1880?.up ? "up" : "down"}`;

      const totalLogs = Object.values(d.log_streams || {}).reduce((a, b) => a + (b?.length || 0), 0);
      const tLogsV = document.getElementById("tile-logs-val");
      if (tLogsV) tLogsV.textContent = `${totalLogs} buffered lines`;

      // Sensors View (.sw switches)
      const swEsp = document.getElementById("sw-esp32");
      if (swEsp && swEsp.checked !== isEsp32) swEsp.checked = isEsp32;
      document.getElementById("esp32-banner")?.classList.toggle("hidden", !isEsp32);

      const sRows = [
        ["sensor01", "s01", isEsp32],
        ["sensor02b", "s02b", false],
        ["bridge", "bridge", false],
      ];
      for (const [key, short, hwLocked] of sRows) {
        const running = Boolean(procs[key]?.running);
        const dot = document.getElementById(`dot-${short}`);
        const pid = document.getElementById(`pid-${short}`);
        const sw = document.getElementById(`sw-${short}`);
        const val = document.getElementById(`val-${short}`);
        if (dot) dot.className = `dot ${hwLocked ? "lag" : (running ? "ok" : "down")}`;
        if (pid) pid.textContent = running ? `PID ${procs[key].pid}` : (hwLocked ? "HARDWARE" : "");
        if (sw) {
          sw.disabled = hwLocked;
          if (sw.checked !== running) sw.checked = running;
        }
        if (val) {
          if (key === "bridge") {
            val.textContent = `${br.forwarded} fwd · ${br.rejected} rej`;
          } else {
            const t = d.telemetry?.[key];
            val.textContent = t ? `${Number(t.temperature).toFixed(1)}°C · ${Number(t.hum).toFixed(1)}%` : "--.-°C · --.-%";
          }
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
        sysSvcs.innerHTML = svcEntries.map(([name, st]) => `
          <div class="sys-row">
            <div class="sys-row-l"><span class="dot ${st === "active" ? "ok" : "down"}"></span><span class="sys-row-k">${esc(name)}</span></div>
            <div class="sys-row-r ${st === "active" ? "ok" : "down"}">${esc(st)}</div>
          </div>
        `).join("");
      }

      const sysDk = document.getElementById("sys-vm-docker");
      if (sysDk) {
        sysDk.innerHTML = (vm.docker || []).map(c => {
          const name = typeof c === "string" ? c.split("|")[0] : (c.name || "container");
          const status = typeof c === "string" ? (c.split("|")[1] || "running") : (c.status || "running");
          const image = typeof c === "string" ? "" : (c.image || "");
          return `<div class="sys-row">
            <div class="sys-row-l">
              <span class="dot ok"></span>
              <div><div class="sys-row-k">${esc(name)}</div>${image ? `<div class="sys-row-s">${esc(image)}</div>` : ""}</div>
            </div>
            <div class="sys-row-r ok">${esc(status)}</div>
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
          const openLink = p.url ? `<a class="quick-pill" href="${esc(p.url)}" target="_blank" rel="noopener">Open &#8599;</a>` : "";
          return `<div class="sys-row">
            <div class="sys-row-l">
              <span class="dot ${dotCls}"></span>
              <div><div class="sys-row-k">${esc(p.label)}</div><div class="sys-row-s">${esc(p.host)}:${esc(p.port)}</div></div>
            </div>
            <div class="sys-row-r ${rCls}" style="display:flex;align-items:center;gap:10px">
              <span>${label}</span>${openLink}
            </div>
          </div>`;
        }).join("");
      }

      // Logs
      LAST_STREAMS = d.log_streams || {};
      renderLogSeg();
      renderLogs();

      // 3D Greenhouse
      if (!SCENE_INIT && window.Greenhouse3D?.init) {
        const wrap = document.getElementById("three-canvas-wrap");
        if (wrap) {
          window.Greenhouse3D.init(wrap);
          SCENE_INIT = true;
        }
      }
      window.Greenhouse3D?.update?.(d);
    } catch {
      const hl = document.getElementById("headline");
      if (hl) hl.textContent = "Panel offline.";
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

  /* GFM Markdown Renderer for #doc-body */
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

  /* Wire Everything */
  document.addEventListener("DOMContentLoaded", () => {
    // Tabs & wordmark & clickable tiles
    document.querySelectorAll("[data-tab]").forEach(el => {
      el.addEventListener("click", e => { e.preventDefault(); switchTab(el.dataset.tab); });
    });
    document.querySelectorAll("[data-go]").forEach(el => {
      el.addEventListener("click", () => switchTab(el.dataset.go));
    });

    // Customize Popover
    const custPill = document.getElementById("cust-pill");
    const custPop = document.getElementById("cust-pop");
    custPill?.addEventListener("click", e => {
      e.stopPropagation();
      const open = custPop.classList.toggle("hidden");
      custPill.setAttribute("aria-expanded", open ? "false" : "true");
      if (!open) renderCustomizePop();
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

    // Logs controls
    document.getElementById("log-seg")?.addEventListener("click", e => {
      const btn = e.target.closest("[data-stream]");
      if (!btn) return;
      PREFS.activeStream = btn.dataset.stream;
      savePrefs();
      renderLogSeg();
      renderLogs();
    });
    document.getElementById("log-q")?.addEventListener("input", e => {
      LOG_QUERY = e.target.value || "";
      renderLogs();
    });
    document.getElementById("btn-log-pause")?.addEventListener("click", e => {
      LOG_PAUSED = !LOG_PAUSED;
      e.currentTarget.textContent = LOG_PAUSED ? "Resume" : "Pause";
    });
    document.getElementById("btn-log-clear")?.addEventListener("click", async () => {
      await fetch("/api/logs/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stream: PREFS.activeStream }),
      });
      await poll();
    });
    document.getElementById("jump")?.addEventListener("click", () => {
      const box = document.getElementById("log");
      if (box) box.scrollTop = box.scrollHeight;
      LOG_PAUSED = false;
      const pb = document.getElementById("btn-log-pause");
      if (pb) pb.textContent = "Pause";
      document.getElementById("jump")?.classList.add("hidden");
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
