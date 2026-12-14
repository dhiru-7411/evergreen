// Adds the starter catalog (content/catalog.json and content/paths) to the
// database when the server starts. It only fills gaps:
// - topics that already exist keep every edit
// - topics an admin deleted stay deleted
// - paths arrive as drafts, and only for topics that have no path yet
const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const Topic = require('../models/Topic');
const LearningPath = require('../models/LearningPath');
const CatalogRemoval = require('../models/CatalogRemoval');
const { closeRequestsFor } = require('../controllers/topicRequestController');
const { finalizeSubmission } = require('./learningPathService');

const CONTENT = path.join(__dirname, '..', 'content');
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(CONTENT, ...parts), 'utf8'));
const pathFromFile = (slug) => {
  const file = path.join(CONTENT, 'paths', `${slug}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};

async function addDraftPath(topic, data, verifiedLinks) {
  const fields = finalizeSubmission(data, verifiedLinks, topic.docsDomains);
  await LearningPath.create({
    ...fields,
    topic: topic._id,
    status: 'draft',
    allowedDomains: topic.docsDomains,
    basedOnVersion: data.basedOnVersion,
    basedOnMajor: semver.coerce(data.basedOnVersion)?.major ?? null,
    generation: { model: 'hand-written', servedBy: 'Claude Code (written with the author)' },
  });
}

async function syncCatalog({ catalog = readJson('catalog.json') } = {}) {
  const verifiedLinks = new Set(readJson('verified-links.json'));
  const removed = new Set((await CatalogRemoval.find().lean()).map((r) => r.slug));
  const existing = new Map((await Topic.find()).map((t) => [t.slug, t]));
  const withPath = new Set((await LearningPath.distinct('topic')).map(String));
  const added = { topics: 0, paths: 0 };

  for (const entry of catalog) {
    if (removed.has(entry.slug)) continue;
    let topic = existing.get(entry.slug);
    if (!topic) {
      topic = await Topic.create(entry);
      await closeRequestsFor(topic);
      added.topics++;
    } else {
      // Fields introduced after this topic was created.
      const fill = {};
      for (const key of ['docsUrl', 'devtoTags', 'docsDomains']) {
        if (!topic[key]?.length && entry[key]?.length) fill[key] = entry[key];
      }
      // TypeScript moved when Programming languages became its own area.
      if (entry.slug === 'typescript' && topic.category === 'tooling') fill.category = entry.category;
      if (Object.keys(fill).length) await Topic.updateOne({ _id: topic._id }, fill);
      Object.assign(topic, fill);
    }
    const data = withPath.has(String(topic._id)) ? null : pathFromFile(entry.slug);
    if (data) {
      await addDraftPath(topic, data, verifiedLinks);
      added.paths++;
    }
  }
  return added;
}

module.exports = { syncCatalog };
