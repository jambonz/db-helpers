const test = require('tape');
const config = require('config');
const fn = require('..');

const flag = (pool) => pool.config.connectionConfig.allowPublicKeyRetrieval;

test('public key retrieval: allowed unless the caller turns it off', (t) => {
  const warn = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));

  const {pool, writePool} = fn(config.get('mysql'), null, config.get('write-mysql'));
  const {pool: strict} = fn({...config.get('mysql'), allowPublicKeyRetrieval: false});
  console.error = warn;

  t.equal(flag(pool), true, 'on for the read pool');
  t.equal(flag(writePool), true, 'on for the write pool');
  t.equal(flag(strict), false, 'off when the caller says so');
  t.notOk(warnings.some((w) => /invalid configuration option/i.test(w)), 'mysql2 recognises the option');
  t.end();
});
