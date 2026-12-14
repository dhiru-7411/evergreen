// Keeps each topic's related links current without anyone maintaining them.
//
// Once a week per topic it looks for recent tutorials (freeCodeCamp, dev.to,
// tutorial sites) and videos (YouTube), keeps the best few, and re-checks the
// links already on the page: dead links and tutorials written for an older
// major version are taken down.
//
// These links are picked by rules, not read by a person, so the page labels
// them "found automatically". An admin can remove one, and it stays removed.
const Topic = require('../models/Topic');
const Resource = require('../models/Resource');
const { checkResource, topicTerms, versionsMentioned, versionVerdict } = require('./resourceChecker');
const { YOUTUBE_CHANNELS, SITE_FEEDS, fccFeed } = require('../config/resourceFeeds');

const DAY_MS = 24 * 60 * 60 * 1000;
const REFRESH_EVERY_MS = 7 * DAY_MS;
const MAX_AGE_MS = 548 * DAY_MS; // about 18 months
const PER_KIND = 6;
const PER_PUBLISHER = 3; // variety: no single site fills the list
const FEED_TTL_MS = 6 * 60 * 60 * 1000;

let fetchImpl = (...args) => fetch(...args);
let enabled = process.env.NODE_ENV !== 'test';
const feedCache = new Map(); // url -> { items, expires }

// Returns the body, or null when the source couldn't be reached.
async function get(url, as = 'text', retries = 2) {
  try {
    const res = await fetchImpl(url, {
      headers: { 'user-agent': 'EvergreenBot/1.0 (+resource finder)' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429 && retries > 0) {
      await new Promise((r) => setTimeout(r, 3000 * (3 - retries)));
      return get(url, as, retries - 1);
    }
    return res.ok ? await res[as]() : null;
  } catch {
    return null;
  }
}

const decode = (s) =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

// Reads the handful of fields we need from RSS and Atom feeds.
function parseFeed(xml) {
  return String(xml)
    .split(/<(?:item|entry)(?:\s[^>]*)?>/)
    .slice(1)
    .map((chunk) => {
      const field = (re) => decode(chunk.match(re)?.[1]);
      const date = field(/<(?:pubDate|published|dc:date)[^>]*>([\s\S]*?)<\//) || field(/<updated[^>]*>([\s\S]*?)<\//);
      const published = new Date(date);
      return {
        title: field(/<title[^>]*>([\s\S]*?)<\/title>/),
        url: field(/<link[^>]*>\s*([^<\s][\s\S]*?)<\/link>/) || field(/<link[^>]*href="([^"]+)"/),
        publishedAt: Number.isNaN(published.getTime()) ? null : published,
        popularity: Number(chunk.match(/views="(\d+)"/)?.[1] ?? 0),
      };
    })
    .filter((i) => i.title && /^https:\/\//.test(i.url));
}

async function readFeed({ name, url }, kind) {
  const hit = feedCache.get(url);
  if (hit && hit.expires > Date.now()) return hit.items;
  const xml = await get(url);
  if (xml === null) return null;
  const items = parseFeed(xml).map((i) => ({ ...i, kind, publisher: name }));
  feedCache.set(url, { items, expires: Date.now() + FEED_TTL_MS });
  return items;
}

const LEARNING =
  /\b(how|guide|tutorial|learn|learning|beginners?|introduc\w*|intro|getting started|explained|understand\w*|build\w*|deep dive|best practices|course|cheat ?sheet|step[- ]by[- ]step|patterns?|hands-on|crash|fundamentals|basics|using|handbook|complete|walkthrough|from scratch|examples?|tips)\b/i;
const NOISE =
  /\b(hiring|sponsor\w*|giveaway|challenge|hackathon|newsletter|weekly|roundup|this week|my journey|i built|i made|we built|i created|show dev|launch\w*|announc\w*|podcast|webinar|discount|salary|layoffs?|drama|meme|submission|devchallenge|quiz|changelog|just (?:got|lost|crashed|killed))\b/i;

// First-person stories ("I used X to...", "How we survived...") rarely teach the topic.
const STORY = /^\W*(?:(?:how|why|what)\s+)?(?:i|we)(?:['’]\w+)?\s/i;
// What someone new to the topic would look for first.
const FOR_LEARNERS =
  /\b(beginners?|crash course|full course|course|bootcamp|getting started|get started|introduc\w*|intro|explained|basics|fundamentals|handbook|tutorial|roadmap|from scratch|everything you need|step[- ]by[- ]step|cheat ?sheet|complete guide)\b/i;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "Go" is also an everyday word, so only the capitalised form counts.
const CASE_SENSITIVE = new Set(['go']);

function titleMatches(topic, title) {
  const bounded = (term, flags) => new RegExp(`(^|[^A-Za-z0-9])${escapeRegex(term)}(?![A-Za-z0-9])`, flags).test(title);
  if (CASE_SENSITIVE.has(topic.name.toLowerCase()) && bounded(topic.name, '')) return true;
  return topicTerms(topic)
    .filter((t) => !CASE_SENSITIVE.has(t))
    .some((t) => bounded(t, 'i'));
}

const latestOf = (topic) => topic.live?.packages?.find((p) => p.name === topic.packages[0])?.version;
const verdictFor = (topic, text) => versionVerdict(versionsMentioned(topic, text), latestOf(topic));

// Is this worth showing for the topic?
function accept(topic, item, now = Date.now()) {
  if (!item.publishedAt || now - item.publishedAt.getTime() > MAX_AGE_MS) return false;
  if (/\/shorts\//.test(item.url) || item.title.length > 160) return false;
  if (!titleMatches(topic, item.title) || NOISE.test(item.title) || STORY.test(item.title) || !LEARNING.test(item.title)) return false;
  return verdictFor(topic, item.title).status !== 'outdated';
}

async function fromDevto(topic) {
  const tags = topic.devtoTags ?? [];
  const lists = await Promise.all(
    tags.slice(0, 2).map((t) => get(`https://dev.to/api/articles?${new URLSearchParams({ tag: t, top: '365', per_page: '60' })}`, 'json'))
  );
  if (lists.some((l) => l === null)) return null;
  return lists
    .flat()
    .filter((a) => (a.language ?? 'en') === 'en' && a.positive_reactions_count >= 5 && a.reading_time_minutes >= 3)
    .map((a) => ({
      title: decode(a.title),
      url: a.url,
      publishedAt: new Date(a.published_at),
      popularity: a.positive_reactions_count,
      kind: 'article',
      publisher: 'dev.to',
    }));
}

// Real search, when a free YouTube Data API key is configured. A search costs
// 100 of the 10,000 free daily units, so weekly refreshes fit easily.
async function fromYoutubeSearch(topic) {
  const key = process.env.YOUTUBE_API_KEY;
  const base = 'https://www.googleapis.com/youtube/v3';
  const found = await get(
    `${base}/search?${new URLSearchParams({
      part: 'snippet',
      type: 'video',
      maxResults: '25',
      relevanceLanguage: 'en',
      q: `${topic.name} tutorial`,
      publishedAfter: new Date(Date.now() - MAX_AGE_MS).toISOString(),
      key,
    })}`,
    'json'
  );
  const ids = found?.items?.map((i) => i.id?.videoId).filter(Boolean);
  if (!ids) return null;
  if (ids.length === 0) return [];
  const details = await get(
    `${base}/videos?${new URLSearchParams({ part: 'snippet,statistics,contentDetails', id: ids.join(','), key })}`,
    'json'
  );
  if (!details?.items) return null;
  return details.items
    .filter((v) => Number(v.statistics?.viewCount ?? 0) >= 5000)
    .filter((v) => /PT(\d+H|[4-9]M|\d{2,}M)/.test(v.contentDetails?.duration ?? '')) // 4 minutes or longer
    .map((v) => ({
      title: decode(v.snippet.title),
      url: `https://www.youtube.com/watch?v=${v.id}`,
      publishedAt: new Date(v.snippet.publishedAt),
      popularity: Number(v.statistics.viewCount),
      kind: 'video',
      publisher: v.snippet.channelTitle,
    }));
}

async function fromFeeds(feeds, kind) {
  const lists = await Promise.all(feeds.map((f) => readFeed(f, kind)));
  if (lists.every((l) => l === null)) return null;
  return lists.filter(Boolean).flat();
}

// Guides that are about the topic itself rank first, then newer and more
// popular ones, with a cap per publisher.
function pickBest(topic, items, now = Date.now()) {
  const top = Math.max(1, ...items.map((i) => i.popularity || 0));
  const score = (i) => {
    const freshness = 1 - Math.min(1, (now - new Date(i.publishedAt).getTime()) / MAX_AGE_MS);
    const popular = Math.log1p(i.popularity || 0) / Math.log1p(top);
    const teaches = FOR_LEARNERS.test(i.title) ? 0.6 : 0;
    // Named near the start, the topic is the subject rather than a side detail.
    const focused = titleMatches(topic, i.title.slice(0, 45)) ? 0.4 : 0;
    return freshness * 0.5 + popular * 0.3 + teaches + focused;
  };
  const perPublisher = {};
  return [...items]
    .sort((a, b) => score(b) - score(a))
    .filter((i) => (perPublisher[i.publisher] = (perPublisher[i.publisher] ?? 0) + 1) <= PER_PUBLISHER)
    .slice(0, PER_KIND);
}

async function findCandidates(topic) {
  const tags = topic.devtoTags ?? [];
  const [devto, fcc, sites, search, channels] = await Promise.all([
    fromDevto(topic),
    tags.length ? fromFeeds(tags.slice(0, 2).map(fccFeed), 'tutorial') : [],
    fromFeeds(SITE_FEEDS, 'tutorial'),
    process.env.YOUTUBE_API_KEY ? fromYoutubeSearch(topic) : [],
    fromFeeds(YOUTUBE_CHANNELS, 'video'),
  ]);
  const usable = (lists) => lists.filter(Boolean).flat().filter((i) => accept(topic, i));
  return {
    written: usable([devto, fcc, sites]),
    videos: usable([search, channels]),
  };
}

// Only clear "gone" answers count: sites that block bots (403, 429) or a
// timeout on our side don't mean the page is dead.
const GONE = new Set([404, 410]);

async function isGone(topic, resource) {
  const video = resource.url.match(/youtube\.com\/watch\?v=([\w-]+)/)?.[1];
  if (video) {
    const res = await fetchImpl(
      `https://www.youtube.com/oembed?${new URLSearchParams({ url: resource.url, format: 'json' })}`,
      { signal: AbortSignal.timeout(10_000) }
    ).catch(() => null);
    // 400/404: no such video. 401/403: private or not embeddable.
    return { gone: Boolean(res) && [400, 404].includes(res.status) };
  }
  const checks = await checkResource(topic, resource.url, latestOf(topic)).catch(() => null);
  return { gone: GONE.has(checks?.httpStatus), checks };
}

async function recheckExisting(topic, now) {
  const due = await Resource.find({
    topic: topic._id,
    status: 'approved',
    $or: [{ 'checks.checkedAt': null }, { 'checks.checkedAt': { $lt: new Date(now - 6 * DAY_MS) } }],
  });
  for (const r of due) {
    const { gone, checks } = await isGone(topic, r);
    r.failCount = gone ? (r.failCount ?? 0) + 1 : 0;
    if (checks?.reachable && r.origin === 'user') r.checks.version = checks.version;
    r.checks.checkedAt = new Date(now);
    // Twice in a row, a week apart, so a site's bad day doesn't remove links.
    if (r.failCount >= 2) {
      if (r.origin === 'auto') {
        await r.deleteOne();
        continue;
      }
      r.status = 'expired';
    }
    await r.save();
  }
}

async function refreshResources(topic, now = Date.now()) {
  await recheckExisting(topic, now);

  const { written, videos } = await findCandidates(topic);
  const existing = await Resource.find({ topic: topic._id }).lean();
  const known = new Map(existing.map((r) => [r.urlKey, r]));

  for (const found of [written, videos]) {
    const kinds = found === videos ? ['video'] : ['tutorial', 'article'];
    // Current automatic links compete with the new finds on equal terms;
    // ones that have aged out or fallen a major version behind drop away.
    const current = existing.filter((r) => r.origin === 'auto' && r.status === 'approved' && kinds.includes(r.kind));
    const pool = new Map();
    for (const r of current) if (accept(topic, r, now)) pool.set(r.urlKey, r);
    for (const item of found) {
      const urlKey = Resource.normalizeUrl(item.url);
      const have = known.get(urlKey);
      if (have && !(have.origin === 'auto' && have.status === 'approved')) continue; // suggested or removed by people
      pool.set(urlKey, { ...item, urlKey, _id: have?._id });
    }

    const best = pickBest(topic, [...pool.values()], now);
    const keep = new Set(best.map((b) => b.urlKey));
    await Resource.deleteMany({ _id: { $in: current.filter((r) => !keep.has(r.urlKey)).map((r) => r._id) } });
    for (const b of best) {
      if (b._id) {
        if (b.popularity != null) await Resource.updateOne({ _id: b._id }, { popularity: b.popularity });
        continue;
      }
      await Resource.updateOne(
        { topic: topic._id, urlKey: b.urlKey },
        {
          $setOnInsert: {
            url: b.url,
            title: b.title.slice(0, 160),
            kind: b.kind,
            origin: 'auto',
            publisher: b.publisher,
            publishedAt: b.publishedAt,
            popularity: b.popularity,
            status: 'approved',
            checks: { checkedAt: new Date(now), reachable: true, relevant: true, version: verdictFor(topic, b.title) },
          },
        },
        { upsert: true }
      );
    }
  }
  await Topic.updateOne({ _id: topic._id }, { discoveredAt: new Date(now) });
}

const isDue = (topic, now = Date.now()) =>
  !topic.discoveredAt || now - new Date(topic.discoveredAt).getTime() > REFRESH_EVERY_MS;

// One topic at a time, oldest first, so the sources aren't hammered. The free
// server may sleep mid-run; whatever is left is picked up next time.
async function refreshDueResources({ limit = 100 } = {}) {
  const due = (await Topic.find().sort({ discoveredAt: 1 })).filter((t) => isDue(t)).slice(0, limit);
  for (const topic of due) {
    await refreshResources(topic).catch((err) => console.error(`[resources] ${topic.slug}:`, err.message));
    if (fetchImpl.paced !== false) await new Promise((r) => setTimeout(r, 1000));
  }
  return due.length;
}

const inFlight = new Set();
// Fire-and-forget refresh when someone opens a topic whose links are due.
function discoverInBackground(topic) {
  if (!enabled || !isDue(topic) || inFlight.has(topic.slug)) return;
  inFlight.add(topic.slug);
  refreshResources(topic)
    .catch((err) => console.error(`[resources] ${topic.slug}:`, err.message))
    .finally(() => inFlight.delete(topic.slug));
}

const setFetch = (fn) => {
  fetchImpl = fn;
  feedCache.clear();
};

module.exports = { refreshResources, refreshDueResources, discoverInBackground, parseFeed, accept, pickBest, titleMatches, setFetch };
