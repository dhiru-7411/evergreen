const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, setup, teardown, resetDb, signup, makeAdmin } = require('./helpers');
const { syncCatalog } = require('../services/catalogSync');
const packageInfo = require('../services/packageInfo');
const { isOutdated } = require('../controllers/pathController');
const isLocalDatabase = require('../utils/isLocalDatabase');
const { CATEGORY_IDS } = require('../config/categories');
const catalog = require('../content/catalog.json');
const Topic = require('../models/Topic');
const LearningPath = require('../models/LearningPath');

before(setup);
after(teardown);
beforeEach(resetDb);

const pick = (...slugs) => catalog.filter((t) => slugs.includes(t.slug));

describe('starter catalog', () => {
  test('every topic is valid, unique and in a known area', () => {
    assert.ok(catalog.length >= 60);
    assert.equal(new Set(catalog.map((t) => t.slug)).size, catalog.length);
    for (const t of catalog) {
      assert.ok(CATEGORY_IDS.includes(t.category), t.slug);
      assert.ok(t.summary && t.docsUrl.startsWith('https://') && t.packages.length, t.slug);
    }
    for (const id of CATEGORY_IDS) assert.ok(catalog.some((t) => t.category === id), `nothing in ${id}`);
  });

  test('adds missing topics with draft paths, once', async () => {
    const entries = pick('data-analytics', 'docker', 'prisma');
    assert.deepEqual(await syncCatalog({ catalog: entries }), { topics: 3, paths: 2 }); // prisma has no path yet
    assert.deepEqual(await syncCatalog({ catalog: entries }), { topics: 0, paths: 0 });
    const paths = await LearningPath.find().lean();
    assert.ok(paths.every((p) => p.status === 'draft' && p.warnings.length === 0));
    assert.ok(paths.every((p) => p.steps.every((s) => s.sources.every((x) => x.verified))));
  });

  test('keeps edits to existing topics and only fills new fields', async () => {
    await Topic.create({ name: 'TypeScript', slug: 'typescript', category: 'tooling', summary: 'My words', packages: ['typescript'] });
    await syncCatalog({ catalog: pick('typescript') });
    const t = await Topic.findOne({ slug: 'typescript' });
    assert.equal(t.summary, 'My words');
    assert.equal(t.category, 'languages');
    assert.ok(t.docsUrl && t.devtoTags.length);
  });

  test('never brings back a topic an admin deleted', async () => {
    const admin = await makeAdmin(await signup('admin'));
    await syncCatalog({ catalog: pick('docker') });
    await request(app).delete('/api/topics/docker').set(admin.auth).expect(200);
    assert.deepEqual(await syncCatalog({ catalog: pick('docker') }), { topics: 0, paths: 0 });
    assert.equal(await Topic.countDocuments(), 0);
  });
});

describe('publishing drafts in one go', () => {
  test('publishes confirmed drafts and leaves ones with warnings', async () => {
    const admin = await makeAdmin(await signup('admin'));
    const alice = await signup('alice');
    await syncCatalog({ catalog: pick('docker', 'python', 'go') });
    const go = await Topic.findOne({ slug: 'go' });
    await LearningPath.updateOne({ topic: go._id }, { warnings: ['Check step 2'] });

    await request(app).get('/api/paths/drafts').set(alice.auth).expect(403);
    await request(app).post('/api/paths/publish-drafts').set(alice.auth).send({}).expect(403);
    assert.equal((await request(app).get('/api/paths/drafts').set(admin.auth).expect(200)).body.length, 3);
    const res = await request(app).post('/api/paths/publish-drafts').set(admin.auth).send({}).expect(200);
    assert.equal(res.body.published, 2);
    assert.deepEqual((await request(app).get('/api/paths/drafts').set(admin.auth)).body.map((d) => d.topic.slug), ['go']);
  });
});

describe('version sources beyond npm', () => {
  const answers = {
    'https://pypi.org/pypi/pandas/json': {
      info: { version: '3.1.2', summary: 'Data tables', license_expression: 'BSD-3-Clause', project_urls: { Documentation: 'https://pandas.pydata.org/docs/', Repository: 'https://github.com/pandas-dev/pandas' } },
      urls: [{ upload_time_iso_8601: '2026-11-30T17:12:33Z' }],
    },
    'https://pypistats.org/api/packages/pandas/recent': { data: { last_week: 182 } },
    'https://endoflife.date/api/postgresql.json': [
      { cycle: '19', latest: '19.0', latestReleaseDate: '2026-11-16', eol: '2031-11-19' },
      { cycle: '18', latest: '18.5', eol: '2030-11-14' },
    ],
  };

  test('reads PyPI packages and endoflife.date products', async () => {
    packageInfo.clearCache();
    packageInfo.setFetch(async (url) => ({ ok: url in answers, status: url in answers ? 200 : 404, json: async () => answers[url] }));
    const pandas = await packageInfo.getPackageInfo('pypi:pandas');
    assert.equal(pandas.version, '3.1.2');
    assert.equal(pandas.weeklyDownloads, 182);
    assert.equal(pandas.license, 'BSD-3-Clause');
    assert.equal(pandas.homepage, 'https://pandas.pydata.org/docs/');
    const pg = await packageInfo.getPackageInfo('eol:postgresql');
    assert.equal(pg.version, '19.0');
    assert.equal(pg.supportedUntil.getFullYear(), 2031);
    assert.equal(await packageInfo.getPackageInfo('pypi:nope'), null);
  });

  test('waits and retries when a source says it is busy', async () => {
    packageInfo.clearCache();
    let calls = 0;
    packageInfo.setFetch(async (url) => {
      if (!url.includes('endoflife')) return { ok: false, status: 404 };
      calls++;
      return calls === 1 ? { ok: false, status: 429 } : { ok: true, status: 200, json: async () => answers['https://endoflife.date/api/postgresql.json'] };
    });
    assert.equal((await packageInfo.getPackageInfo('eol:postgresql')).version, '19.0');
    assert.equal(calls, 2);
  });
});

describe('when a path counts as outdated', () => {
  test('new majors count; 0.x tools count after two minors', () => {
    assert.equal(isOutdated('19.3.1', '20.0.0'), true);
    assert.equal(isOutdated('19.3.1', '19.9.0'), false);
    assert.equal(isOutdated('0.88.1', '0.89.0'), false);
    assert.equal(isOutdated('0.88.1', '0.90.0'), true);
    assert.equal(isOutdated('0.88.1', '1.0.0'), true);
    assert.equal(isOutdated(null, '1.0.0'), false);
  });
});

describe('seed guard', () => {
  test('only databases on this machine count as local', () => {
    for (const uri of ['mongodb://localhost:27017/x', 'mongodb://127.0.0.1/x', 'mongodb://me:pw@localhost:27017/x']) assert.ok(isLocalDatabase(uri), uri);
    for (const uri of ['mongodb+srv://u:p@evergreen.abc.mongodb.net/evergreen', 'mongodb://localhost.evil.com/x', 'mongodb://db.example.com/localhost', undefined]) assert.ok(!isLocalDatabase(uri), uri);
  });
});
