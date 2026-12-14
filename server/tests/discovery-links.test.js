const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, setup, teardown, resetDb, signup, makeAdmin } = require('./helpers');
const discovery = require('../services/discovery');
const checker = require('../services/resourceChecker');
const Topic = require('../models/Topic');
const Resource = require('../models/Resource');

const DAY = 24 * 60 * 60 * 1000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString();

// A small fake web: dev.to, one freeCodeCamp feed and one YouTube channel.
let articles;
let videos;
let devtoDown;
let oembedStatus;
const feed = (items) =>
  `<feed>${items.map((v) => `<entry><title>${v.title}</title><link rel="alternate" href="${v.url}"/><published>${v.at}</published></entry>`).join('')}</feed>`;
async function fakeWeb(url) {
  const text = (body) => ({ ok: true, status: 200, text: async () => body });
  if (url.startsWith('https://dev.to/api')) return devtoDown ? { ok: false, status: 503 } : { ok: true, status: 200, json: async () => articles };
  if (url.includes('youtube.com/oembed')) return { ok: oembedStatus === 200, status: oembedStatus };
  if (url.includes('channel_id=UC8butISFwT')) return text(feed(videos));
  if (url.includes('feeds/videos.xml') || url.includes('rss.xml') || url.includes('feed')) return text('<rss></rss>');
  return { ok: false, status: 404 };
}
fakeWeb.paced = false;

const article = (title, n, daysAgo = 10, extra = {}) => ({
  title, url: `https://dev.to/x/${n}`, published_at: iso(daysAgo), positive_reactions_count: 50, reading_time_minutes: 6, language: 'en', ...extra,
});
const video = (title, id, daysAgo = 10) => ({ title, url: `https://www.youtube.com/watch?v=${id}`, at: iso(daysAgo) });

before(setup);
after(async () => {
  checker.resetPageFetcher();
  await teardown();
});

let topic;
beforeEach(async () => {
  await resetDb();
  articles = [];
  videos = [];
  devtoDown = false;
  oembedStatus = 200;
  discovery.setFetch(fakeWeb);
  checker.setPageFetcher(async (url) => ({ ok: true, status: 200, finalUrl: url, contentType: 'text/html', body: '<title>React</title>React React React' }));
  topic = await Topic.create({
    name: 'React', slug: 'react', category: 'frontend', packages: ['react'], devtoTags: ['react'],
    live: { checkedAt: new Date(), packages: [{ name: 'react', version: '19.3.0' }] },
  });
});
const titles = async () => (await Resource.find({ topic: topic._id, status: 'approved' }).sort({ title: 1 })).map((r) => r.title);
const weekLater = async (days = 8) => {
  discovery.setFetch(fakeWeb); // also clears the feed cache
  await Resource.updateMany({}, { 'checks.checkedAt': new Date(Date.now() - days * DAY) });
  await discovery.refreshResources(await Topic.findById(topic._id));
};

describe('finding related links', () => {
  test('keeps useful tutorials and videos, skips the rest', async () => {
    articles = [
      article('React for beginners', 1),
      article('Cooking pasta, explained', 2),
      article('React 16 tutorial', 3), // written for an old version
      article('How I built my portfolio in React', 4),
      article('React hooks guide', 5, 900), // too old
      article('Guía de React', 6, 10, { language: 'es' }),
      article('React weekly newsletter guide', 7),
    ];
    videos = [video('React Crash Course', 'abc'), video('Vue Crash Course', 'def'), { ...video('React tips', 'x'), url: 'https://www.youtube.com/shorts/x' }];
    await discovery.refreshResources(topic);
    assert.deepEqual(await titles(), ['React Crash Course', 'React for beginners']);

    const page = await request(app).get('/api/topics/react').expect(200);
    assert.deepEqual(page.body.resources.map((r) => r.origin), ['auto', 'auto']);
    assert.ok(page.body.resources.every((r) => r.publisher && r.publishedAt));
  });

  test('everyday words do not count as a topic name', () => {
    const sdk = { name: 'Vercel AI SDK', keywords: ['AI SDK'], packages: ['ai'] };
    assert.equal(discovery.titleMatches(sdk, 'How AI changes everything'), false);
    assert.equal(discovery.titleMatches(sdk, 'Build a chatbot with the Vercel AI SDK'), true);
    const go = { name: 'Go', keywords: ['Golang'], packages: ['eol:go'] };
    assert.equal(discovery.titleMatches(go, 'How to go faster'), false);
    assert.equal(discovery.titleMatches(go, 'Unit Testing in Go'), true);
  });

  test('reads RSS and Atom', () => {
    const [rss] = discovery.parseFeed('<rss><item><title><![CDATA[ A &amp; B ]]></title><link>https://x.dev/a</link><pubDate>Fri, 04 Dec 2026 00:49:50 +0000</pubDate></item></rss>');
    assert.deepEqual([rss.title, rss.url, rss.publishedAt.getUTCDate()], ['A & B', 'https://x.dev/a', 4]);
  });
});

describe('keeping links current', () => {
  test('new tutorials replace weaker ones; outdated ones go when a major ships', async () => {
    articles = [article('React 19 guide', 1)];
    await discovery.refreshResources(topic);
    await Topic.updateOne({ _id: topic._id }, { 'live.packages.0.version': '20.0.0' });
    articles = [article('React 20 guide', 2)];
    await weekLater();
    assert.deepEqual(await titles(), ['React 20 guide']);
  });

  test('a source being down does not remove its links', async () => {
    articles = [article('React for beginners', 1)];
    await discovery.refreshResources(topic);
    devtoDown = true;
    await weekLater();
    assert.deepEqual(await titles(), ['React for beginners']);
  });

  test('dead links go after failing twice, and a bad day is forgiven', async () => {
    videos = [video('React Crash Course', 'abc')];
    await discovery.refreshResources(topic);
    videos = [];
    oembedStatus = 404;
    await weekLater();
    assert.equal((await titles()).length, 1);
    await weekLater();
    assert.equal((await titles()).length, 0);
  });

  test('a suggested link that dies is hidden and shown to admins', async () => {
    const admin = await makeAdmin(await signup('admin'));
    await Resource.create({ topic: topic._id, url: 'https://x.dev/r', urlKey: 'https://x.dev/r', title: 'A suggestion', submittedBy: admin.id, status: 'approved' });
    checker.setPageFetcher(async (url) => ({ ok: false, status: 410, finalUrl: url, body: '' }));
    await weekLater();
    await weekLater();
    assert.equal((await request(app).get('/api/topics/react')).body.resources.length, 0);
    const queue = await request(app).get('/api/resources/review').set(admin.auth).expect(200);
    assert.equal(queue.body.expired[0].title, 'A suggestion');
  });

  test('sites that block bots are not treated as dead', async () => {
    articles = [article('React for beginners', 1)];
    await discovery.refreshResources(topic);
    checker.setPageFetcher(async (url) => ({ ok: false, status: 403, finalUrl: url, body: '' }));
    await weekLater();
    await weekLater();
    assert.equal((await titles()).length, 1);
  });

  test('a link an admin removed is never added again', async () => {
    const admin = await makeAdmin(await signup('admin'));
    articles = [article('React for beginners', 1)];
    await discovery.refreshResources(topic);
    const [r] = await Resource.find();
    await request(app).post(`/api/resources/${r._id}/reject`).set(admin.auth).send({}).expect(200);
    await weekLater();
    assert.deepEqual(await titles(), []);
  });

  test('links are refreshed weekly, not on every run', async () => {
    assert.equal(await discovery.refreshDueResources(), 1);
    assert.equal(await discovery.refreshDueResources(), 0);
  });
});
