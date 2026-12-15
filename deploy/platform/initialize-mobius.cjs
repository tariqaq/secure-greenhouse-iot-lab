'use strict';
// Run as the Mobius service account in the pinned checkout. Secrets are read
// from a root-provisioned, service-readable file, never from command arguments.
const fs = require('fs');
const path = require('path');
const root = process.cwd();
global.usedb = 'mysql';
const Store = require(path.join(root, 'tools/conf_store')).ConfStore;
const secret = JSON.parse(fs.readFileSync('/etc/greenhouse/mobius-secret.json', 'utf8'));
const store = new Store(path.join(root, 'conf.json'));
const result = store.create({db:'mysql', dbpass:secret.dbpass, cseBase:'Mobius', cseId:'/Mobius', spId:'//openiot.org', superUser:secret.superUser, csebaseport:'7579'});
if (!result.ok) throw new Error(JSON.stringify(result.errors));
const settings = store.update({acpiAttachPolicy:'creator', defaultAccessPolicy:'disable', acpObserveMode:'off', acpDiscoveryFilter:'on', acpDenyLog:'all'});
if (!settings.ok) throw new Error(JSON.stringify(settings.errors));
