const test = require('tape').test;
const FakeTimers = require('@sinonjs/fake-timers');
const {spawnSync} = require('child_process');
const path = require('path');
const config = require('config');
const {cache, getTtl} = require('../lib/cache-manager');
const cacheActivator = require('../lib/cache-activator');

/* a stand-in for a mysql2 pool that counts the queries reaching the database */
const makePool = () => {
  const pool = {
    count: 0,
    promise() {
      return {
        query: async() => [[{n: ++pool.count}], []],
        execute: async() => [[{n: ++pool.count}], []]
      };
    }
  };
  return pool;
};
const select = async(pool, id) => (await pool.promise().query('SELECT n FROM t WHERE id = ?', [id]))[0][0].n;
const clearCache = () => Object.keys(cache).forEach((k) => delete cache[k]);

test('cache ttl: only a finite number above zero turns caching on', (t) => {
  const saved = process.env.JAMBONES_MYSQL_REFRESH_TTL;
  for (const v of ['0', '', ' ', 'true', '30s', 'abc', '-5', 'Infinity', 'NaN']) {
    process.env.JAMBONES_MYSQL_REFRESH_TTL = v;
    t.equal(getTtl(), 0, `'${v}' means no caching`);
  }
  delete process.env.JAMBONES_MYSQL_REFRESH_TTL;
  t.equal(getTtl(), 0, 'unset means no caching');
  for (const [v, ms] of [['30', 30000], ['0.5', 500], [' 30 ', 30000], ['3000000', 3000000000]]) {
    process.env.JAMBONES_MYSQL_REFRESH_TTL = v;
    t.equal(getTtl(), ms, `'${v}' is ${ms} ms`);
  }
  if (saved === undefined) delete process.env.JAMBONES_MYSQL_REFRESH_TTL;
  else process.env.JAMBONES_MYSQL_REFRESH_TTL = saved;
  t.end();
});

test('cache ttl: a value of 0 or a bad value does not activate the cache', (t) => {
  const fn = require('..');
  for (const v of ['0', 'true', '30s']) {
    process.env.JAMBONES_MYSQL_REFRESH_TTL = v;
    const {pool} = fn(config.get('mysql'));
    t.notOk(Object.prototype.hasOwnProperty.call(pool, 'promise'), `'${v}' leaves the pool unwrapped`);
  }
  delete process.env.JAMBONES_MYSQL_REFRESH_TTL;
  t.end();
});

test('cache ttl: an activated cache with no valid ttl passes every query through', async(t) => {
  const pool = makePool();
  clearCache();
  process.env.JAMBONES_MYSQL_REFRESH_TTL = 'true';
  cacheActivator.activate(pool);
  await select(pool, 1);
  await select(pool, 1);
  t.equal(pool.count, 2, 'both queries reached the database');
  t.equal(Object.keys(cache).length, 0, 'nothing was cached');
  cacheActivator.deactivate(pool);
  t.end();
});

test('cache ttl: an entry is never served once it is older than the ttl', async(t) => {
  const clock = FakeTimers.install();
  const pool = makePool();
  clearCache();
  process.env.JAMBONES_MYSQL_REFRESH_TTL = '30';
  cacheActivator.activate(pool);
  t.teardown(() => {
    clock.uninstall();
    cacheActivator.deactivate(pool);
    clearCache();
  });

  t.equal(await select(pool, 'a'), 1, 'first entry fetched at 0 s; the sweeper will run at 30 s');
  await clock.tickAsync(29000);
  t.equal(await select(pool, 'b'), 2, 'second entry fetched at 29 s');
  await clock.tickAsync(29000);
  t.equal(await select(pool, 'b'), 2, 'second entry still served at 58 s, when it is 29 s old');
  await clock.tickAsync(1500);
  t.equal(await select(pool, 'b'), 3, 'second entry fetched again at 59.5 s, before the sweeper next runs at 60 s');
  t.end();
});

test('cache ttl: the sweeper does not keep the process alive or overflow its timer', (t) => {
  const script = `
    const activator = require(${JSON.stringify(path.join(__dirname, '../lib/cache-activator'))});
    const pool = {promise: () => ({query: async() => [[{n: 1}], []], execute: async() => [[{n: 1}], []]})};
    activator.activate(pool);
    pool.promise().query('SELECT 1').then(() => pool.promise().query('SELECT 1'));
  `;
  for (const ttl of ['30', '3000000']) {
    const started = Date.now();
    const r = spawnSync(process.execPath, ['-e', script], {
      env: {...process.env, JAMBONES_MYSQL_REFRESH_TTL: ttl},
      timeout: 10000,
      encoding: 'utf8'
    });
    t.equal(r.status, 0, `ttl ${ttl}: process exits by itself`);
    t.ok(Date.now() - started < 5000, `ttl ${ttl}: without waiting for the sweeper`);
    t.notOk(/TimeoutOverflowWarning/.test(r.stderr), `ttl ${ttl}: no timer overflow`);
  }
  t.end();
});
