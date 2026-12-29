const cache = {};
let timerID = null;

/* setTimeout cannot wait longer than this; a longer delay fires after 1 ms */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Cache lifetime in ms, from JAMBONES_MYSQL_REFRESH_TTL (which is in seconds).
 * Returns 0, meaning no caching, unless the value is a finite number above zero.
 */
function getTtl() {
  const ttl = Number(process.env.JAMBONES_MYSQL_REFRESH_TTL) * 1000;
  return Number.isFinite(ttl) && ttl > 0 ? ttl : 0;
}

function isExpired(item) {
  return performance.now() - item.timestamp >= getTtl();
}

/**
 * Remove expired entries so the cache does not grow without bound.
 * Entries are checked for expiry when read, so this is only housekeeping.
 */
function startUpdater() {
  const ttl = getTtl();
  if (timerID !== null || !ttl) return;

  timerID = setTimeout(function() {
    timerID = null;
    for (const sha1 of Object.keys(cache)) {
      if (isExpired(cache[sha1])) delete cache[sha1];
    }
    if (Object.keys(cache).length > 0) startUpdater();
  }, Math.min(ttl, MAX_TIMEOUT_MS));

  /* do not keep the process alive just to clean the cache */
  timerID.unref();
}

module.exports = {
  cache,
  getTtl,
  isExpired,
  startUpdater
};
