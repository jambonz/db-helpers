/**
 * Runs an application lookup that joins the backup_call_hook webhook.
 *
 * If the database has not yet been migrated (applications.backup_call_hook_sid
 * does not exist) the query fails with ER_BAD_FIELD_ERROR; in that case we fall
 * back to the same query without the backup_call_hook join, and keep using the
 * legacy query for RETRY_MS before trying the full query again.  This lets a
 * feature-server run this version against a database that upgrade-jambonz-db
 * has not migrated yet, and picks up the column without a restart once it has.
 */
const RETRY_MS = 60000;
let missingSince = 0;

const appQuery = async(pp, sql, args) => {
  const legacy = sql.replace(/LEFT JOIN webhooks AS bh[^\n]*\n/, '');
  if (missingSince && Date.now() - missingSince < RETRY_MS) {
    return pp.execute({sql: legacy, nestTables: true}, args);
  }
  try {
    const res = await pp.execute({sql, nestTables: true}, args);
    missingSince = 0;
    return res;
  } catch (err) {
    if (err.code !== 'ER_BAD_FIELD_ERROR') throw err;
    missingSince = Date.now();
    return pp.execute({sql: legacy, nestTables: true}, args);
  }
};

/* for tests: forget that the column was missing */
appQuery.reset = () => { missingSince = 0; };

module.exports = appQuery;
