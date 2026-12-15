const fs=require('fs'), vm=require('vm'), assert=require('assert');
const flow=JSON.parse(fs.readFileSync('deploy/monitoring/flows.json'));
const code=flow.find(n=>n.id==='process').func;
let state={}, now=0;
function run(payload, extras={}) { let msg={payload,...extras}; const context={get:k=>state[k],set:(k,v)=>state[k]=v}; let DateMock=class extends Date { constructor(...a){super(...(a.length?a:[now]))} static now(){return now} }; return vm.runInNewContext(`(function(){${code}})()`,{msg,context,Date:DateMock,env:{get:()=> 'x'},node:{warn:()=>{}},encodeURIComponent}); }
for(let i=0;i<4;i++) run({type:'tls_failure',source:'a'});
assert(!run({type:'tls_failure',source:'b'}).payload.includes('security_alert'));
assert(run({type:'tls_failure',source:'a'}).payload.includes('five_auth_failures_60s'));
assert(!run({'m2m:sgn':{vrq:true,sur:'acp'}}).payload.includes('security_alert'));
state={}; for(let i=0;i<10;i++){run({device:'s'},{topic:'greenhouse/s/telemetry'});run({}, {tick:true});now+=60000;}
for(let i=0;i<5;i++)run({device:'s'},{topic:'greenhouse/s/telemetry'});
assert(run({}, {tick:true}).payload.includes('message_rate_anomaly'));
console.log('Monitoring function checks passed');
