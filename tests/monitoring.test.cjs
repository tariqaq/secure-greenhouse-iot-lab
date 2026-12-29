const fs = require('fs'), vm = require('vm'), assert = require('assert'), os = require('os'), path = require('path');
const flow = JSON.parse(fs.readFileSync('deploy/monitoring/flows.json', 'utf8'));
const code = flow.find(n => n.id === 'process').func;
const detect = new Function('msg', 'context', 'Date', 'env', 'node', code);
let state = {}, now = 0;
function run(payload, extras = {}) {
  let msg = { payload, ...extras };
  const context = { get: k => state[k], set: (k, v) => state[k] = v };
  let DateMock = class extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  };
  return detect(msg, context, DateMock, { get: () => 'x' }, { warn: () => {} });
}

// 1. Existing TLS brute-force + source isolation
for (let i = 0; i < 4; i++) run({ type: 'tls_failure', source: 'a' });
assert(!run({ type: 'tls_failure', source: 'b' }).payload.includes('security_alert'));
const bf = run({ type: 'tls_failure', source: 'a' }).payload;
assert(bf.includes('five_auth_failures_60s'));
assert(bf.includes('identity='));
assert(bf.includes('detail='));

// 2. Mobius verification request (vrq: true) must NOT raise alert
assert(!run({ 'm2m:sgn': { vrq: true, sur: 'acp' } }).payload.includes('security_alert'));

// 3. SSH auth failure brute-force detection (5x within 60s)
state = {}; now = 100000;
for (let i = 0; i < 4; i++) assert(!run({ type: 'ssh_auth_failure', source: '192.168.56.1', identity: 'invaliduser', detail: 'Failed password' }).payload.includes('alerts,'));
const sshBf = run({ type: 'ssh_auth_failure', source: '192.168.56.1', identity: 'invaliduser', detail: 'Failed password' }).payload;
assert(sshBf.includes('alerts,rule=brute-force') && sshBf.includes('detail='));

// 4. nginx_tail: rsc === "4103" classified as cse_denied BEFORE 403 && !rsc cse_origin_mismatch
const tailNode = flow.find(n => n.id === 'nginx_tail');
assert(tailNode, 'node nginx_tail is missing');
const tmpLog = path.join(os.tmpdir(), `onem2m_test_${process.pid}.json`);
const tailCode = tailNode.func.replace('/logs/nginx/onem2m.json', tmpLog.replace(/\\/g, '/'));
assert.notStrictEqual(tailCode, tailNode.func);
function tail(entries, tState = { offset: 0 }) {
  fs.writeFileSync(tmpLog, entries.map(e => JSON.stringify(e) + '\n').join(''));
  try {
    const out = vm.runInNewContext(`(function(){${tailCode}})()`, {
      msg: {},
      global: { get: k => k === 'fs' ? fs : undefined },
      context: { get: k => tState[k], set: (k, v) => tState[k] = v },
      Buffer
    });
    return out && JSON.parse(JSON.stringify(out[0].map(m => m.payload)));
  } finally {
    fs.unlinkSync(tmpLog);
  }
}
const refused = [
  { status: 403, rsc: '4103', origin: 'Cdashboard', cn: 'dashboard', method: 'POST', uri: '/Mobius/sensor01/telemetry' },
  { status: 403, rsc: '', origin: 'Cbridge', cn: 'dashboard', method: 'POST', uri: '/Mobius/sensor01/telemetry' }
];
// First run after a restart starts at the end of the file: no alerts for old lines
const fresh = {};
assert.strictEqual(tail(refused, fresh), null);
assert.strictEqual(fresh.offset, refused.map(e => JSON.stringify(e) + '\n').join('').length);
const denied = tail(refused);
assert.deepStrictEqual(denied.map(p => p.type), ['cse_denied', 'cse_origin_mismatch']);
// Source is the verified certificate name, not the origin the client claims
assert.deepStrictEqual(denied.map(p => p.source), ['dashboard', 'dashboard']);

// Certificates that nginx refuses: the name is not verified, so the address is the source
const request = { src: '192.168.56.1', cn: 'sensor02', origin: 'Csensor02', method: 'GET', uri: '/Mobius', status: 400, rsc: '' };
for (const ssl_client_verify of ['FAILED:certificate revoked', 'FAILED:certificate has expired', 'FAILED:unable to verify the first certificate', undefined]) {
  const [event, ...rest] = tail([{ ...request, ssl_client_verify }]);
  assert.strictEqual(rest.length, 0);
  assert.deepStrictEqual([event.type, event.source, event.identity], ['tls_cert_rejected', '192.168.56.1', '192.168.56.1']);
  assert(event.detail.startsWith(`CN=sensor02 ${ssl_client_verify || 'FAILED'} `));
}
assert.deepStrictEqual(tail([{ ...request, cn: '', ssl_client_verify: 'NONE' }]).map(p => [p.type, p.source]), [['tls_no_client_cert', '192.168.56.1']]);
// Rate limit, also for a request that would otherwise be a delete
const bridge = { ...request, cn: 'bridge', origin: 'Cbridge', ssl_client_verify: 'SUCCESS' };
assert.deepStrictEqual(tail([{ ...bridge, method: 'POST', status: 429 }, { ...bridge, method: 'DELETE', status: 429 }]).map(p => [p.type, p.source]),
  [['rate_limited', 'bridge'], ['rate_limited', 'bridge']]);
// Accepted requests and a malformed request with a good certificate are no events
assert.strictEqual(tail([{ ...bridge, method: 'POST', status: 201, rsc: '2001' }, bridge]), null);
// The panel and nginx_tail read these fields
const logFormat = fs.readFileSync('deploy/platform/nginx.conf', 'utf8').match(/^log_format onem2m_json escape=json '(.*)';$/m)[1];
assert.deepStrictEqual(Object.keys(JSON.parse(logFormat.replace('$status', '0'))),
  ['ts', 'src', 'cn', 'origin', 'method', 'uri', 'status', 'rsc', 'ssl_client_verify']);
// Refused certificates count for brute-force, the rate limit does not
for (const [type, expected] of [['tls_cert_rejected', true], ['rate_limited', false]]) {
  state = {};
  let last;
  for (let i = 0; i < 5; i++) last = run({ type, source: '192.168.56.1' }).payload;
  assert.strictEqual(last.includes('alerts,rule=brute-force'), expected);
}

// 5. Welford z-score statistical rate anomaly
state = {}; now = 0;
for (let i = 0; i < 10; i++) {
  run({ device: 's' }, { topic: 'greenhouse/s/telemetry' });
  run({}, { tick: true });
  now += 60000;
}
for (let i = 0; i < 7; i++) run({ device: 's' }, { topic: 'greenhouse/s/telemetry' });
assert(run({}, { tick: true }).payload.includes('message_rate_anomaly'));

// 6. Disk usage of the VM: one disk-full alert per event; sudo commands are stored without alert
state = {}; now = 0;
for (const severity of ['warning', 'critical']) {
  const disk = run({ type: 'disk_usage', source: 'greenhouse', severity, detail: '/ 90% used', layer: 'host' }, { topic: 'secmon/greenhouse/events' }).payload;
  assert.strictEqual(disk.match(/^alerts,/gm).length, 1);
  assert(disk.includes(`alerts,rule=disk-full,severity=${severity},source=greenhouse count=1i,detail="/ 90% used"`));
  assert(disk.includes('security_alert,rule=disk_full,source=greenhouse count=1i'));
}
const admin = run({ type: 'admin_command', source: 'labadmin', identity: 'labadmin' }, { topic: 'secmon/greenhouse/events' }).payload;
assert(admin.includes('secevents,type=admin_command,source=labadmin') && !admin.includes('alerts,'));

// 7. Rate rule with real timing: one reading every 5 s with network delay, ticks every 60 s
function rateSim(seed = 1) {
  state = {}; now = 0;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let next = random() * 5000, minute = 0;
  const counts = [];
  // extra: more messages in this minute; returns the details of the rate-anomaly alerts, one entry for each minute
  const minutes = (n, { interval = 5000, extra = 0, off = false } = {}) => Array.from({ length: n }, () => {
    const start = minute++ * 60000, end = start + 60000;
    let count = 0;
    const send = () => { run({ device: 's', temperature: 25, hum: 50 }, { topic: 'greenhouse/s/telemetry' }); count++; };
    if (off) next = end + random() * interval;
    for (; next < end + (random() - 0.5) * 400; next += interval + random() * 40) send();
    for (let i = 0; i < extra; i++) send();
    now = end;
    counts.push(count);
    const match = run({}, { tick: true }).payload.match(/^alerts,rule=rate-anomaly.*detail="(.*)"/m);
    return match ? match[1] : null;
  });
  return { minutes, counts };
}
const alertsIn = list => list.filter(Boolean).length;
for (let seed = 1; seed <= 20; seed++) {
  let sim = rateSim(seed);
  assert.strictEqual(alertsIn(sim.minutes(600)), 0);
  assert(sim.counts.every(c => c >= 11 && c <= 13) && new Set(sim.counts).size > 1);
  // A Defense Check sends two messages more, two runs in one minute send four
  for (const extra of [2, 4]) for (let i = 0; i < 10; i++) assert.strictEqual(alertsIn([...sim.minutes(1, { extra }), ...sim.minutes(5)]), 0);
  // Off for hours, then back
  assert.strictEqual(alertsIn([...sim.minutes(300, { off: true }), ...sim.minutes(30)]), 0);
  // Two floods in a row, then one after a normal minute, then a weaker one an hour later
  assert.deepStrictEqual(sim.minutes(2, { extra: 288 }).map(Boolean), [true, false]);
  assert.strictEqual(alertsIn(sim.minutes(1)), 0);
  assert.strictEqual(alertsIn(sim.minutes(1, { extra: 288 })), 1);
  assert.strictEqual(alertsIn(sim.minutes(60)), 0);
  assert.strictEqual(alertsIn(sim.minutes(1, { extra: 20 })), 1);
  // Shortest baseline: the flood of attack A3 in minute 11, but not in minute 10
  sim = rateSim(seed);
  assert.strictEqual(alertsIn(sim.minutes(9)), 0);
  assert.strictEqual(alertsIn(sim.minutes(1)), 0);
  assert.strictEqual(alertsIn(sim.minutes(1, { extra: 288 })), 1);
  // On for 12 minutes, off for hours, back
  sim = rateSim(seed);
  assert.strictEqual(alertsIn([...sim.minutes(12), ...sim.minutes(300, { off: true }), ...sim.minutes(30)]), 0);
  // Interval changed to 2 s: one alert at once, then one an hour
  sim = rateSim(seed);
  sim.minutes(30);
  const changed = sim.minutes(180, { interval: 2000 }).map((a, i) => a ? i : -1).filter(i => i >= 0);
  assert.deepStrictEqual(changed, [0, 60, 120]);
  // Slower interval: silent, and a flood is still found
  assert.strictEqual(alertsIn(sim.minutes(60, { interval: 10000 })), 0);
  assert.strictEqual(alertsIn(sim.minutes(1, { interval: 10000, extra: 288 })), 1);
}
// Counts by hand: the highest normal minute with a check on the lowest normal mean
state = {}; now = 0;
const minuteOf = count => {
  for (let i = 0; i < count; i++) run({ device: 's' }, { topic: 'greenhouse/s/telemetry' });
  return run({}, { tick: true }).payload.includes('rate-anomaly');
};
for (const count of [11, 12, 11, 12, 11, 12, 11, 12, 11, 12]) assert(!minuteOf(count));
assert(!minuteOf(15));
assert(minuteOf(18));
// A flood during the first 10 minutes is learned; later floods are found again after some normal minutes
state = {};
for (let i = 0; i < 5; i++) minuteOf(12);
assert(!minuteOf(300));
for (let i = 0; i < 10; i++) minuteOf(12);
assert(minuteOf(300));

// 8. The tick writes the rate points and alerts, no security event
state = {}; now = 0;
assert.strictEqual(run({}, { tick: true }), null);
run({ device: 'sensor01' }, { topic: 'greenhouse/sensor01/telemetry' });
const tickLines = () => run({}, { tick: true }).payload.split('\n');
assert.deepStrictEqual(tickLines(), ['rates,device=sensor01 count=1i', 'telemetry_rate,device=sensor01 count=1i']);
assert.deepStrictEqual(tickLines(), ['rates,device=sensor01 count=0i', 'telemetry_rate,device=sensor01 count=0i']);

// 9. Line protocol: dots in tags, whole escape sequences, nanoseconds
const written = run({ type: 'tls_failure', source: '192.168.56.1', detail: 'a'.repeat(239) + '"tail', layer: 'broker' });
assert(written.payload.startsWith('secevents,type=tls_failure,source=192.168.56.1,identity=192.168.56.1,layer=broker count=1i,'));
assert(written.payload.split('\n')[0].endsWith('a\\""'));
assert(run({ type: 'x', source: 'a b,c=d' }).payload.includes('source=a_b_c_d,'));
assert(written.url.endsWith('&precision=ns'));

// 10. implausible-value outside of -10 to 60 only
for (const [temperature, expected] of [[99.9, true], [-10.1, true], [60, false], [-10, false], [25, false]]) {
  const out = run({ device: 'sensor01', temperature, hum: 55 }, { topic: 'greenhouse/sensor01/telemetry' }).payload;
  assert.strictEqual(out.includes(`alerts,rule=implausible-value,severity=high,source=sensor01 count=1i,detail="temp=${temperature}C out of [-10,60]"`), expected);
  assert.strictEqual(out.includes('alerts,'), expected);
}

// 11. acp-changed from nginx and from a Mobius notification
const [acpChange] = tail([{ ...bridge, cn: 'admin', origin: 'Cadmin', method: 'PUT', uri: '/Mobius/acp_sensor01', status: 200, rsc: '2004' }]);
assert.strictEqual(acpChange.type, 'cse_acp_change');
assert(run(acpChange).payload.includes('alerts,rule=acp-changed,severity=critical,source=admin count=1i'));
const notified = run({ 'm2m:sgn': { sur: 'Mobius/acp_sensor01/sub', nev: { rep: { 'm2m:acp': {} } } } }).payload;
assert(notified.includes('alerts,rule=acp-changed,severity=critical,source=Mobius_acp_sensor01_sub count=1i'));

// 12. Dashboard: every tag and event type in a query is one that the functions or the log shipper write
const dashboard = JSON.parse(fs.readFileSync('deploy/monitoring/grafana/dashboards/greenhouse.json', 'utf8'));
const queries = dashboard.panels.flatMap(p => (p.targets || []).map(t => t.query));
const sources = [code, tailNode.func, fs.readFileSync('src/logshipper.py', 'utf8')].join('\n');
for (const [, type] of queries.join('\n').matchAll(/r\.type == "([^"]+)"/g)) assert(sources.includes(`"${type}"`), type);
const tags = { secevents: ['type', 'source', 'identity', 'layer'], alerts: ['rule', 'severity', 'source'], rates: ['device'] };
for (const query of queries) {
  const known = [...tags[query.match(/_measurement == "(\w+)"/)[1]], '_time', '_value', '_field', '_measurement'];
  const used = [...query.matchAll(/r\.(\w+)/g)].map(m => m[1]);
  for (const [, list] of query.matchAll(/columns: \[([^\]]*)\]/g)) used.push(...list.replace(/"/g, '').split(', '));
  for (const column of used) assert(known.includes(column), column);
}
const queryOf = title => dashboard.panels.find(p => p.title === title).targets[0].query;
assert(queryOf('Security events by layer').includes('r.type != "telemetry" and r.type != "rate_tick"'));
assert(queryOf('Access denials by identity').includes('group(columns: ["identity"])'));
assert(queryOf('Device inventory (last seen)').includes('r.source != "unknown"'));
for (const type of ['acl_denied', 'cse_denied', 'tls_cert_rejected']) assert(queryOf('Auth failures/min by type').includes(`r.type == "${type}"`));

// 13. sensor-mismatch: DHT22 (temperature, hum) against DHT11 (temp2, hum2)
const gap = +code.match(/^const HUM_GAP = ([\d.]+);$/m)[1];
const dht = { temperature: 24.3, hum: 48.5 };
const good = { ...dht, temp2: 24.3, hum2: 48.5 - gap };
const bad = { ...good, temp2: 28.1 };
const read = (payload, device = 'sensor01') => run(payload, { topic: `greenhouse/${device}/telemetry` }).payload;
const mismatch = (payload, device) => {
  const match = read(payload, device).match(/^alerts,rule=sensor-mismatch,.*$/m);
  return match ? match[0] : null;
};
const reads = (n, payload, device) => Array.from({ length: n }, () => Boolean(mismatch(payload, device)));
const line = detail => `alerts,rule=sensor-mismatch,severity=warning,source=sensor01 count=1i,detail="${detail}"`;
const third = [false, false, true];
// Third bad reading in a row, then once
state = {}; now = 0;
assert.deepStrictEqual([mismatch(bad), mismatch(bad)], [null, null]);
const first = read(bad);
assert(first.includes(line('temperature 24.3/28.1 C')));
assert(first.includes('security_alert,rule=sensor_mismatch,source=sensor01 count=1i'));
assert(!reads(20, bad).includes(true));
// Armed again after three good readings, not after two
assert(!reads(2, good).includes(true));
assert(!reads(3, bad).includes(true));
assert(!reads(3, good).includes(true));
assert.deepStrictEqual(reads(3, bad), third);
// Or one hour later
now += 3599999;
assert(!mismatch(bad));
now += 1;
assert(mismatch(bad));
assert(!mismatch(bad));
// A good reading breaks the row
state = {};
assert(![bad, bad, good, bad, bad].some(p => mismatch(p)));
// Missing or not finite second sensor: no alert, the row starts again
for (const broken of [dht, { ...bad, temp2: undefined }, { ...bad, hum2: undefined }, { ...bad, temp2: NaN }, { ...bad, hum2: Infinity }, { ...bad, temp2: null }, { ...bad, hum2: '20' }]) {
  state = {};
  assert(!reads(2, bad).includes(true));
  assert(!reads(5, broken).includes(true));
  assert.deepStrictEqual(reads(3, bad), third);
}
// A dropout does not arm the rule again
reads(5, dht);
assert(!reads(3, bad).includes(true));
// State per device, source from the topic
state = {};
reads(2, bad);
assert(!reads(2, { ...bad, device: 'sensor01' }, 'sensor02').includes(true));
assert(mismatch(bad));
assert(mismatch(bad, 'sensor02').includes('source=sensor02 '));
// Limits: 2.0 C and 10 % RH from the gap are still good
for (const [pair, expected] of [
  [{ temperature: 24.1, temp2: 22.1 }, false], [{ temperature: 22.1, temp2: 24.1 }, false],
  [{ temperature: 24.2, temp2: 22.1 }, true], [{ temperature: 22.1, temp2: 24.2 }, true],
  [{ hum: 48.3, hum2: 48.3 - gap - 10 }, false], [{ hum: 48.3, hum2: 48.3 - gap + 10 }, false],
  [{ hum: 48.3, hum2: 48.3 - gap - 10.1 }, true], [{ hum: 48.3, hum2: 48.3 - gap + 10.1 }, true]
]) {
  state = {};
  assert.strictEqual(reads(3, { ...good, ...pair })[2], expected, JSON.stringify(pair));
}
state = {};
reads(2, { ...good, hum2: 20 - 10 });
assert(read({ ...good, hum2: 20 - 10 }).includes(line(`humidity 48.5/10.0 %`)));
// Defense Check reading of 99.9 C has no temp2: implausible-value only
state = {};
for (let i = 0; i < 3; i++) {
  const out = read({ device: 'sensor01', temperature: 99.9, hum: 55 });
  assert(out.includes('rule=implausible-value') && !out.includes('sensor-mismatch'));
}
// Without temp2 the lines are those of the stored event alone
state = {};
assert.deepStrictEqual(read({ device: 'sensor01', ...dht }).split('\n'), [
  'secevents,type=telemetry,source=sensor01,identity=sensor01,layer=device count=1i,detail="temp=24.3 hum=48.5"',
  'security_event,type=telemetry,source=sensor01,layer=device count=1i'
]);

// 14. A board with a silent second sensor; the simulator has no fw
const board = { ...dht, fw: '1.0' };
const silent = line('second sensor not answering');
const answers = (n, payload) => Array.from({ length: n }, () => read(payload).includes(silent));
state = {}; now = 0;
assert.deepStrictEqual(answers(3, board), third);
assert(!answers(20, board).includes(true));
// Armed again after three complete readings, not after two
answers(2, { ...good, fw: '1.0' });
assert(!answers(3, board).includes(true));
answers(3, { ...good, fw: '1.0' });
assert.deepStrictEqual(answers(3, board), third);
for (const broken of [{ ...good, fw: '1.0', temp2: undefined }, { ...good, fw: '1.0', hum2: null }]) {
  state = {};
  assert.deepStrictEqual(answers(3, broken), third);
}
// A complete reading breaks the row
state = {};
assert(![board, board, { ...good, fw: '1.0' }, board, board].some(p => read(p).includes(silent)));
state = {};
assert(!answers(20, dht).includes(true));

// 15. sensor-stale: two ticks in a row without a reading, once per outage
state = {}; now = 0;
assert.strictEqual(run({}, { tick: true }), null);
const tickText = () => (run({}, { tick: true }) || { payload: '' }).payload;
const stale = () => tickText().includes('alerts,rule=sensor-stale,severity=warning,source=sensor01 count=1i,detail="no readings for 2 minutes"');
for (let outage = 0; outage < 2; outage++) {
  read(dht);
  assert.deepStrictEqual([stale(), stale(), stale(), stale(), stale()], [false, false, true, false, false]);
}
// One empty minute is no outage, a device never seen raises nothing
read(dht);
assert.deepStrictEqual([stale(), stale()], [false, false]);
read(dht);
assert.deepStrictEqual([stale(), stale()], [false, false]);
assert(!tickText().includes('sensor02b'));

// 16. Mobius telemetry notifications: answered, counted per container, no alert and no log line
const ackNode = flow.find(n => n.id === 'notify_ack');
const ack = vm.runInNewContext(`(function(){${ackNode.func}})()`, { msg: { req: { headers: { 'x-m2m-ri': 'r1' } } } });
assert.deepStrictEqual([ack.statusCode, ack.headers['X-M2M-RSC'], ack.headers['X-M2M-RI']], [200, '2000', 'r1']);
for (const [id, url] of [['http_notify', '/onem2m/notify'], ['http_telemetry', '/onem2m/telemetry']]) {
  const input = flow.find(n => n.id === id);
  assert.deepStrictEqual([input.url, input.wires], [url, [['process', 'notify_ack']]]);
}
state = {}; now = 0;
const notify = sgn => run({ 'm2m:sgn': sgn }, { req: { path: '/onem2m/telemetry' } });
const cin = device => ({ sur: `Mobius/${device}/telemetry/telemetry-rate-sub`, nev: { net: 3, rep: { 'm2m:cin': { con: 'acp' } } } });
assert.strictEqual(notify({ vrq: true, sur: cin('sensor01').sur }), null);
assert.strictEqual(run({}, { tick: true }), null);
for (const device of ['sensor01', 'sensor01', 'sensor02b']) assert.strictEqual(notify(cin(device)), null);
assert.strictEqual(tickText(), 'platform_rate,device=sensor01 count=2i\nplatform_rate,device=sensor02b count=1i');
assert.strictEqual(tickText(), 'platform_rate,device=sensor01 count=0i\nplatform_rate,device=sensor02b count=0i');

console.log('Monitoring function checks passed');
