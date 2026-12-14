// Opens a documentation link and confirms it's a real page. Some sites answer
// 200 with a generic page for URLs that don't exist ("soft 404"), so a
// deliberately fake URL in the same folder is tried first; a page with the
// same title as that one isn't real.
const { safeFetchPage } = require('./safeFetch');
const { extractText } = require('./resourceChecker');

const titleOf = (res) => (res.ok && /html/i.test(res.contentType || '') ? extractText(res.body).title : '');

const notFoundTitles = new Map();
async function softNotFoundTitle(url) {
  // Same folder as the link: some sites 404 at the root but serve a generic
  // 200 page for anything under /docs/.
  const probe = new URL(`evergreen-link-check-${Date.now()}`, url);
  const dir = probe.href.slice(0, probe.href.lastIndexOf('/') + 1);
  if (!notFoundTitles.has(dir)) {
    const res = await safeFetchPage(probe.href).catch(() => ({ ok: false }));
    notFoundTitles.set(dir, res.ok ? titleOf(res) : null);
  }
  return notFoundTitles.get(dir);
}

async function openLink(url) {
  const res = await safeFetchPage(url).catch((err) => ({ ok: false, error: err.message }));
  if (!res.ok) return { ok: false, reason: res.status ? `HTTP ${res.status}` : res.error || 'no answer', title: '' };
  const title = titleOf(res);
  const fake = await softNotFoundTitle(url);
  if (fake && title === fake) return { ok: false, reason: 'looks like the "not found" page', title };
  return { ok: true, title };
}

module.exports = { openLink };
