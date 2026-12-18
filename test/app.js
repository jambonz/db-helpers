const test = require('tape').test ;
const config = require('config');
const mysqlOpts = config.get('mysql');

process.on('unhandledRejection', (reason, p) => {
  console.log('Unhandled Rejection at: Promise', p, 'reason:', reason);
});

test('application tests', async(t) => {
  const fn = require('..');
  const {lookupAppByPhoneNumber, lookupAppByRegex, lookupAppBySid, lookupAppByRealm, lookupAppByTeamsTenant, lookupAccountBySid} = fn(mysqlOpts);
  try {
    let app = await lookupAppByPhoneNumber('15083084809');
    //console.log(`app: ${JSON.stringify(app)}`);
    t.ok(app !== null, 'retrieves application for phone number');

    app = await lookupAppByRegex('+44100100100', '422affb5-4d1e-45e8-b2a4-2623f08b95ef');
    t.ok(app !== null, 'retrieves application by regex');
    
    app = await lookupAppBySid('3b43e39f-4346-4218-8434-a53130e8be49');
    t.ok(app !== null, 'retrieves application by sid');
    
    let account = await lookupAccountBySid('422affb5-4d1e-45e8-b2a4-2623f08b95ef');
    t.ok(account !== null, 'retrieves account by sid');

    app = await lookupAppByRealm('sip.drachtio.org');
    t.ok(app !== null, 'retrieves app by sip realm');

    app = await lookupAppByTeamsTenant('daveh.customers.drachtio.org');
    t.ok(app !== null, 'retrieves app by ms teams tenant');

    t.end();
  }
  catch (err) {
    t.end(err);
  }
});


const {promisify} = require('util');
const execAsync = promisify(require('child_process').exec);
const mysqlRoot = (stmt) =>
  execAsync(`mysql -h 127.0.0.1 -u root --protocol=tcp -D jambones_test -e "${stmt}"`);
const APP_SID = '3b43e39f-4346-4218-8434-a53130e8be49';
const BACKUP_HOOK_SID = 'b0a4c2d1-6f3e-4b8a-9c7d-1e2f3a4b5c6d';

test('application backup_call_hook', async(t) => {
  const fn = require('..');
  const {lookupAppByPhoneNumber, lookupAppBySid, lookupAppByRealm, lookupAppByTeamsTenant} = fn(mysqlOpts);
  try {
    let app = await lookupAppBySid(APP_SID);
    t.ok(!('backup_call_hook' in app), 'backup_call_hook absent when not set');
    t.ok(app.call_hook.url, 'call_hook still present');

    await mysqlRoot(`INSERT INTO webhooks (webhook_sid, url) VALUES ('${BACKUP_HOOK_SID}', 'http://example.com/backup')`);
    await mysqlRoot(`UPDATE applications SET backup_call_hook_sid = '${BACKUP_HOOK_SID}' WHERE application_sid = '${APP_SID}'`);

    for (const [name, lookup] of [
      ['sid', () => lookupAppBySid(APP_SID)],
      ['phone number', () => lookupAppByPhoneNumber('15083084809')],
      ['realm', () => lookupAppByRealm('sip.drachtio.org')],
      ['teams tenant', () => lookupAppByTeamsTenant('daveh.customers.drachtio.org')]
    ]) {
      app = await lookup();
      t.equal(app.backup_call_hook?.url, 'http://example.com/backup', `backup_call_hook filled in (by ${name})`);
      t.equal(app.call_hook.url, 'http://example.com', `call_hook unaffected (by ${name})`);
    }

    await mysqlRoot(`UPDATE applications SET backup_call_hook_sid = NULL WHERE application_sid = '${APP_SID}'`);
    await mysqlRoot(`DELETE FROM webhooks WHERE webhook_sid = '${BACKUP_HOOK_SID}'`);
    t.end();
  }
  catch (err) {
    t.end(err);
  }
});

test('application lookup against schema without backup_call_hook_sid', async(t) => {
  const fn = require('..');
  const {lookupAppByPhoneNumber, lookupAppBySid, lookupAppByRealm, lookupAppByTeamsTenant} = fn(mysqlOpts);
  const appQuery = require('../lib/app-query');
  try {
    await mysqlRoot('ALTER TABLE applications DROP FOREIGN KEY backup_call_hook_sid_idxfk');
    await mysqlRoot('ALTER TABLE applications DROP COLUMN backup_call_hook_sid');
    appQuery.reset();

    for (const [name, lookup] of [
      ['sid', () => lookupAppBySid(APP_SID)],
      ['phone number', () => lookupAppByPhoneNumber('15083084809')],
      ['phone number + carrier', () => lookupAppByPhoneNumber('15083084809', '287c1452-620d-4195-9f19-c9814ef90d78')],
      ['realm', () => lookupAppByRealm('sip.drachtio.org')],
      ['teams tenant', () => lookupAppByTeamsTenant('daveh.customers.drachtio.org')]
    ]) {
      const app = await lookup();
      t.ok(app && app.application_sid === APP_SID, `retrieves app without the column (by ${name})`);
      t.equal(app.call_hook.url, 'http://example.com', `call_hook present (by ${name})`);
      t.ok(!('backup_call_hook' in app), `backup_call_hook absent (by ${name})`);
    }

    /* migration runs while the process is up: full query is used again after reset (i.e. after RETRY_MS) */
    await mysqlRoot('ALTER TABLE applications ADD COLUMN backup_call_hook_sid CHAR(36)');
    await mysqlRoot('ALTER TABLE applications ADD FOREIGN KEY backup_call_hook_sid_idxfk (backup_call_hook_sid) REFERENCES webhooks (webhook_sid)');
    await mysqlRoot(`INSERT INTO webhooks (webhook_sid, url) VALUES ('${BACKUP_HOOK_SID}', 'http://example.com/backup')`);
    await mysqlRoot(`UPDATE applications SET backup_call_hook_sid = '${BACKUP_HOOK_SID}' WHERE application_sid = '${APP_SID}'`);
    appQuery.reset();
    const app = await lookupAppBySid(APP_SID);
    t.equal(app.backup_call_hook?.url, 'http://example.com/backup', 'full query used once the column exists');

    await mysqlRoot(`UPDATE applications SET backup_call_hook_sid = NULL WHERE application_sid = '${APP_SID}'`);
    await mysqlRoot(`DELETE FROM webhooks WHERE webhook_sid = '${BACKUP_HOOK_SID}'`);
    t.end();
  }
  catch (err) {
    t.end(err);
  }
});
