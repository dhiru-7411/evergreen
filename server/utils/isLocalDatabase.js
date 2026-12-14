// True only for a database on this machine. A local .env often points at the
// live database, so scripts that replace data check this, not NODE_ENV.
const isLocalDatabase = (uri) => /^mongodb:\/\/([^@/]*@)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(String(uri));

module.exports = isLocalDatabase;
