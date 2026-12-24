const fs = require('fs'), vm = require('vm'), assert = require('assert'), os = require('os'), path = require('path');
const flow = JSON.parse(fs.readFileSync('deploy/monitoring/flows.json', 'utf8'));
const code = flow.find(n => n.id === 'process').func;
let state = {}, now = 0;
function run(payload, extras = {}) {
  let msg = { payload, ...extras };
  const context = { get: k => state[k], set: (k, v) => state[k] = v };
  let DateMock = class extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  };
  return vm.runInNewContext(`(function(){${code}})()`, {
    msg, context, Date: DateMock, env: { get: () => 'x' }, node: { warn: () => {} }, encodeURIComponent
  });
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
if (tailNode) {
  const tmpLog = path.join(os.tmpdir(), `onem2m_test_${process.pid}.json`);
  fs.writeFileSync(tmpLog, [
    JSON.stringify({ status: 403, rsc: '4103', origin: 'Cdashboard', cn: 'dashboard', method: 'POST', uri: '/Mobius/sensor01/telemetry' }),
    JSON.stringify({ status: 403, rsc: '', origin: 'Cbridge', cn: 'dashboard', method: 'POST', uri: '/Mobius/sensor01/telemetry' })
  ].join('\n') + '\n');
  // First run after a restart starts at the end of the file: no alerts for old lines
  let fresh = {};
  assert.strictEqual(vm.runInNewContext(`(function(){${tailNode.func.replace('/logs/nginx/onem2m.json', tmpLog.replace(/\\/g, '/'))}})()`, {
    msg: {}, global: { get: () => fs }, context: { get: k => fresh[k], set: (k, v) => fresh[k] = v }, Buffer
  }), null);
  assert.strictEqual(fresh.offset, fs.statSync(tmpLog).size);
  let tState = { offset: 0 };
  const tailCode = tailNode.func.replace('/logs/nginx/onem2m.json', tmpLog.replace(/\\/g, '/'));
  const out = vm.runInNewContext(`(function(){${tailCode}})()`, {
    msg: {},
    global: { get: k => k === 'fs' ? fs : undefined },
    context: { get: k => tState[k], set: (k, v) => tState[k] = v },
    Buffer
  });
  fs.unlinkSync(tmpLog);
  assert.deepStrictEqual(Array.from(out[0].map(m => m.payload.type)), ['cse_denied', 'cse_origin_mismatch']);
  // Source is the verified certificate name, not the origin the client claims
  assert.deepStrictEqual(Array.from(out[0].map(m => m.payload.source)), ['dashboard', 'dashboard']);
}

// 5. Welford z-score statistical rate anomaly
state = {}; now = 0;
for (let i = 0; i < 10; i++) {
  run({ device: 's' }, { topic: 'greenhouse/s/telemetry' });
  run({}, { tick: true });
  now += 60000;
}
for (let i = 0; i < 5; i++) run({ device: 's' }, { topic: 'greenhouse/s/telemetry' });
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

console.log('Monitoring function checks passed');
