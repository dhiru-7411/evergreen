// Live facts for topic pages: latest version, when it was published, weekly
// downloads, deprecation notice and links. Ids without a prefix are npm
// packages; see utils/packageId.js for PyPI and endoflife.date ids.
//
// For npm, three public endpoints are combined:
//   registry.npmjs.org/<name>/latest        version, description, links, deprecated
//   api.npmjs.org/downloads/point/last-week weekly downloads
//   api.deps.dev (Google's Open Source Insights) publish date and known
//                                           security advisories for that version
// (npm's own search API also has publish dates but rate-limits aggressively.)
// Every lookup is cached, and any single endpoint failing only blanks that
// field, so one flaky API never takes a topic page down.

const { parsePackageId } = require('../utils/packageId');

const REGISTRY_URL = process.env.NPM_REGISTRY_URL || 'https://registry.npmjs.org';
const DOWNLOADS_URL = process.env.NPM_DOWNLOADS_URL || 'https://api.npmjs.org';
const DEPS_DEV_URL = process.env.DEPS_DEV_URL || 'https://api.deps.dev';
const TTL_MS = 6 * 60 * 60 * 1000;
const MISS_TTL_MS = 60 * 1000;
const PARTIAL_TTL_MS = 10 * 60 * 1000; // retry sooner when a side lookup failed
const CONCURRENCY = 6;

const cache = new Map(); // name -> { info, expires }
let fetchImpl = (...args) => fetch(...args);

const encode = (name) => name.replace('/', '%2F');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, retries = 2) {
  try {
    const res = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 429 && retries > 0) {
      await wait(1500 * (3 - retries));
      return getJson(url, retries - 1);
    }
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const cleanRepoUrl = (repo) => {
  const url = typeof repo === 'string' ? repo : repo?.url;
  if (!url) return null;
  const cleaned = url
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/git@/, 'https://')
    .replace(/\.git$/, '');
  if (/^github:/.test(cleaned)) return `https://github.com/${cleaned.slice(7)}`;
  return /^https?:\/\//.test(cleaned) ? cleaned : null;
};

const depsDevUrl = (name, version) =>
  `${DEPS_DEV_URL}/v3/systems/npm/packages/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}`;

// Pre-releases never count as "latest" on PyPI's JSON API, so info.version is
// the newest stable release.
async function fetchPypiInfo(id, name) {
  const [pkg, recent] = await Promise.all([
    getJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`),
    getJson(`https://pypistats.org/api/packages/${encodeURIComponent(name)}/recent`),
  ]);
  const info = pkg?.info;
  if (!info?.version) return null;
  const insights = await getJson(
    `${DEPS_DEV_URL}/v3/systems/pypi/packages/${encodeURIComponent(name)}/versions/${encodeURIComponent(info.version)}`
  );
  const links = Object.entries(info.project_urls ?? {}).map(([k, v]) => [k.toLowerCase(), v]);
  const link = (re) => links.find(([k, v]) => re.test(k) && /^https?:/.test(v))?.[1] ?? null;
  const uploaded = pkg.urls?.[0]?.upload_time_iso_8601 ?? pkg.urls?.[0]?.upload_time;
  const license = info.license_expression || info.license || '';
  return {
    name: id,
    ecosystem: 'pypi',
    label: name,
    version: info.version,
    description: info.summary || null,
    publishedAt: uploaded ? new Date(uploaded) : null,
    weeklyDownloads: typeof recent?.data?.last_week === 'number' ? recent.data.last_week : null,
    advisoryCount: Array.isArray(insights?.advisoryKeys) ? insights.advisoryKeys.length : null,
    deprecated: info.yanked ? info.yanked_reason || 'This release was withdrawn.' : null,
    // Some projects paste their whole licence text here; only short ids are useful.
    license: license && license.length <= 30 && !license.includes('\n') ? license : null,
    homepage: link(/^doc/) ?? link(/^home/) ?? (info.home_page || null),
    repository: cleanRepoUrl(link(/source|repo|github|code/)),
    npmUrl: `https://pypi.org/project/${name}/`,
  };
}

// A bare date (2026-11-16) is midnight UTC, which is the day before in the
// Americas. Midday keeps it on the right day almost everywhere.
const fromDay = (day) => new Date(`${day}T12:00:00Z`);

// endoflife.date lists release cycles newest first.
async function fetchEolInfo(id, product) {
  const cycles = await getJson(`https://endoflife.date/api/${encodeURIComponent(product)}.json`);
  const newest = Array.isArray(cycles) ? cycles[0] : null;
  const version = newest?.latest || newest?.cycle;
  if (!version) return null;
  const date = newest.latestReleaseDate || newest.releaseDate;
  return {
    name: id,
    ecosystem: 'eol',
    label: product,
    version: String(version),
    description: null,
    publishedAt: date ? fromDay(date) : null,
    weeklyDownloads: null,
    advisoryCount: null,
    supportedUntil: typeof newest.eol === 'string' ? fromDay(newest.eol) : null,
    deprecated: null,
    license: null,
    homepage: null,
    repository: null,
    npmUrl: `https://endoflife.date/${product}`,
  };
}

async function fetchPackageInfo(id) {
  const { ecosystem, name } = parsePackageId(id);
  if (ecosystem === 'pypi') return fetchPypiInfo(id, name);
  if (ecosystem === 'eol') return fetchEolInfo(id, name);
  return fetchNpmInfo(name);
}

async function fetchNpmInfo(name) {
  const [latest, downloads] = await Promise.all([
    getJson(`${REGISTRY_URL}/${encode(name)}/latest`),
    getJson(`${DOWNLOADS_URL}/downloads/point/last-week/${name}`),
  ]);
  if (!latest?.version) return null;

  const insights = await getJson(depsDevUrl(name, latest.version));
  const publishedAt = insights?.publishedAt ? new Date(insights.publishedAt) : null;
  const advisoryCount = Array.isArray(insights?.advisoryKeys) ? insights.advisoryKeys.length : null;

  return {
    name,
    ecosystem: 'npm',
    label: name,
    version: latest.version,
    description: latest.description ?? null,
    publishedAt,
    weeklyDownloads: typeof downloads?.downloads === 'number' ? downloads.downloads : null,
    advisoryCount,
    deprecated: typeof latest.deprecated === 'string' && latest.deprecated ? latest.deprecated : null,
    license: typeof latest.license === 'string' ? latest.license : null,
    homepage: typeof latest.homepage === 'string' ? latest.homepage : null,
    repository: cleanRepoUrl(latest.repository),
    npmUrl: `https://www.npmjs.com/package/${name}`,
  };
}

// Returns the package's info, or null if npm doesn't know it (or is unreachable).
async function getPackageInfo(name) {
  const hit = cache.get(name);
  if (hit && hit.expires > Date.now()) return hit.info;
  const info = await fetchPackageInfo(name);
  const partial =
    info && (info.publishedAt == null || (info.weeklyDownloads == null && info.ecosystem !== 'eol'));
  const ttl = !info ? MISS_TTL_MS : partial ? PARTIAL_TTL_MS : TTL_MS;
  cache.set(name, { info, expires: Date.now() + ttl });
  return info;
}

// Resolves many packages with bounded concurrency. Returns Map<name, info|null>.
async function getPackageInfos(names) {
  const unique = [...new Set(names)];
  const results = new Map();
  for (let i = 0; i < unique.length; i += CONCURRENCY) {
    const batch = unique.slice(i, i + CONCURRENCY);
    const infos = await Promise.all(batch.map(getPackageInfo));
    batch.forEach((name, idx) => results.set(name, infos[idx]));
  }
  return results;
}

// Test hooks.
const setFetch = (fn) => {
  fetchImpl = fn;
};
const clearCache = () => cache.clear();

module.exports = { getPackageInfo, getPackageInfos, setFetch, clearCache, cleanRepoUrl };
