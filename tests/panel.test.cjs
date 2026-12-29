const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const app = fs.readFileSync(path.join(__dirname, '../src/control_panel/app.js'), 'utf8').replace(/\r\n/g, '\n');
// One declaration of app.js, up to its closing line
function source(start, end = '\n  }\n') {
  const from = app.indexOf(`\n  ${start}`);
  assert(from >= 0, start);
  return app.slice(from, app.indexOf(end, from) + end.length);
}
let now = 1766640000000;
const DateMock = class extends Date { static now() { return now; } };
const page = vm.createContext({
  Date: DateMock,
  DOCS: new Set(['docs/LAB2_RTM.md', 'docs/LAB6_THREAT_MODEL.md']),
});
vm.runInContext([
  source('const REPO_FILES', ';\n'), source('const FIRST_SEEN', ';\n'), source('let PATH_SINCE', ';\n'),
  ...['esc', 'setHw', 'parseTimestampMs', 'isFreshTelemetry', 'isSensorLive', 'isUndelivered', 'computePipelineState',
    'readableLine', 'formatLogLine', 'renderLink', 'renderInline', 'renderMarkdown'].map(name => source(`function ${name}(`)),
].join('\n'), page);
// A text that never ends the loop fails here instead of hanging
const md = text => { page.text = text; return vm.runInContext('renderMarkdown(text)', page, { timeout: 2000 }); };

// 1. Pipeline state
const BRIDGE = { forwarded: 5, rejected: 0, failed: 0, last_device: 'sensor01' };
function lab({ last = 0, started = 3600, ...over } = {}) {
  const ago = s => (s == null ? null : now / 1000 - s);
  const run = { running: true, pid: 1 };
  return {
    mode: 'virtual',
    processes: { sensor01: run, sensor02b: run, bridge: run },
    last_seen_ts: { sensor01: ago(1), sensor02b: ago(1) },
    bridge: { ...BRIDGE, last_ts: ago(last), started_ts: ago(started) },
    probes: [{ id: 'mosquitto_8883', up: true, latency_ms: null }, { id: 'nginx_8443', up: true, latency_ms: 3 }],
    vm_stats: { online: true },
    host_stats: { mosquitto_service: 'running' },
    ...over,
  };
}
function fresh() { vm.runInContext('PATH_SINCE = null; for (const k in FIRST_SEEN) delete FIRST_SEEN[k];', page); }
const status = d => page.computePipelineState(d).pipelineStatus;

fresh();
assert.strictEqual(status(lab()), 'streaming');
assert.strictEqual(status(lab({ last: 19 })), 'streaming');
const cut = page.computePipelineState(lab({ last: 21 }));
assert.deepStrictEqual([cut.pipelineStatus, cut.tone, cut.headline, cut.sub, cut.undelivered],
  ['undelivered', 'down', 'Readings not delivered.', 'Mobius unreachable', true]);
// A bridge has 30 s for its first delivery
assert.strictEqual(status(lab({ last: 500, started: 29 })), 'streaming');
assert.strictEqual(status(lab({ last: null, started: 29 })), 'streaming');
assert.strictEqual(status(lab({ last: null, started: 31 })), 'undelivered');
// A server without these times raises nothing
assert.strictEqual(status(lab({ last: null, started: null })), 'streaming');
// The ESP32 stopped 21 s ago and counts as live for 30 s: that is no fault of Mobius
assert.strictEqual(status(lab({ last: 21, mode: 'esp32', last_seen_ts: { sensor01: now / 1000 - 21, sensor02b: null }, telemetry: { sensor01: { temperature: 25, hum: 50, ts: now / 1000 - 21 } }, processes: { sensor01: { running: false, pid: null }, sensor02b: { running: false, pid: null }, bridge: { running: true, pid: 1 } } })), 'partial');
// One live sensor is enough; an earlier fault keeps its own name
const off = { running: false, pid: null }, on = { running: true, pid: 1 };
assert.strictEqual(status(lab({ last: 60, processes: { sensor01: on, sensor02b: off, bridge: on } })), 'undelivered');
assert.strictEqual(status(lab({ last: 60, processes: { sensor01: on, sensor02b: on, bridge: off } })), 'bridge_paused');
assert.strictEqual(status(lab({ last: 60, processes: { sensor01: off, sensor02b: off, bridge: on } })), 'sensors_offline');
assert.strictEqual(status(lab({ last: 60, vm_stats: { online: false } })), 'degraded');
// After an outage the 20 s start again, so the way back is not reported as a fault
assert.strictEqual(status(lab({ last: 60 })), 'streaming');
now += 21000;
assert.strictEqual(status(lab({ last: 81 })), 'undelivered');

// A label gets the bold word, is escaped and is written only when it changed
let writes = 0, html = '';
const label = { get innerHTML() { return html; }, set innerHTML(v) { writes += 1; html = v; } };
page.setHw(label, 'ESP32 live <x>');
page.setHw(label, 'ESP32 live <x>');
assert.deepStrictEqual([html, writes], ['<b class="hw">ESP32</b> live &lt;x&gt;', 1]);

// 2. Markdown
assert.strictEqual(md('a\n\n<!-- live-checkpoint -->\nChecked.\n<!-- /live-checkpoint -->'), '<p>a</p>\n<p>Checked. </p>');
assert.strictEqual(md('<!-- one\ntwo -->\nText'), '<p>Text</p>');
assert(md('```\n<!-- code -->\n```').includes('&lt;!-- code --&gt;'));
assert(md('Never closed <!-- x').includes('Never closed'));
assert(md('<!-- never closed\ntext').includes('text'));
assert.strictEqual(md('1. a\n   - sub\n2. b').replace(/\n/g, ''), '<ol><li>a</li></ol><ul><li>sub</li></ul><ol start="2"><li>b</li></ol>');
assert.strictEqual(md('  ## Indented'), '<h2>Indented</h2>');
for (const text of ['  # x', '##### five', '- ', '#', '|', '1.', '> ', '  ---', '<!--']) md(text);
const link = href => md(`[x](${href})`);
assert.strictEqual(link('LAB2_RTM.md'), '<p><a href="#docs" data-doc="docs/LAB2_RTM.md">x</a></p>');
assert.strictEqual(link('../docs/LAB2_RTM.md#sr-01'), link('./LAB2_RTM.md'));
assert(link('../threatmodel/greenhouse-dfd.png').includes('/blob/main/threatmodel/greenhouse-dfd.png" target="_blank"'));
assert(link('LAB7_ANSWERS.md').includes('/blob/main/docs/LAB7_ANSWERS.md"'));
assert(link('https://example.org/a').includes('href="https://example.org/a" target="_blank"'));
for (const href of ['#part', 'javascript:void', '../.local/pki/ca.key', '/etc/passwd']) assert.strictEqual(link(href), '<p>x</p>');

// 3. Log lines
const cls = line => page.formatLogLine(line).match(/class="log-line ?([^"]*)"/)[1];
assert.match(page.readableLine('1766640005: New client'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:05: New client$/);
assert.strictEqual(page.readableLine('12:00:00 [bridge] 1766640005: x'), '12:00:00 [bridge] 1766640005: x');
assert.strictEqual(cls('12:00:00 [fail2ban] service active'), 'log-ok');
assert.strictEqual(cls('fail2ban: Failed password'), 'log-err');

// 4. The 3D view keeps the board's name when the panel goes offline, which sends no mode
const scene = fs.readFileSync(path.join(__dirname, '../src/control_panel/scene3d.js'), 'utf8').replace(/\r\n/g, '\n');
const from = scene.indexOf('\n  update(state) {\n');
const view = vm.runInNewContext(`({ ${scene.slice(from, scene.indexOf('\n  }\n', from) + 4)} })`, { parseFiniteNum: () => null, isTelemetryRecent: () => false });
view.state = { sensor01: {}, sensor02b: {}, bridge: {} };
view.update({ mode: 'esp32' });
view.update({ pipelineStatus: 'panel_offline' });
assert.strictEqual(view.state.mode, 'esp32');

console.log('Page function checks passed');
