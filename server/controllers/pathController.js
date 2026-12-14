const semver = require('semver');
const Topic = require('../models/Topic');
const LearningPath = require('../models/LearningPath');
const HttpError = require('../utils/httpError');
const claude = require('../services/claude');
const { startGeneration } = require('../services/learningPathService');

const GENERATING_TIMEOUT_MS = 15 * 60 * 1000;

// A path stuck in "generating" (e.g. the server restarted mid-draft) is
// reported as failed rather than spinning forever.
function present(path) {
  const obj = typeof path.toObject === 'function' ? path.toObject() : path;
  if (obj.status === 'generating' && Date.now() - new Date(obj.createdAt).getTime() > GENERATING_TIMEOUT_MS) {
    return { ...obj, status: 'failed', error: 'Generation was interrupted. Try again.' };
  }
  return obj;
}

// A path is outdated after a new major version. 0.x tools (React Native) never
// reach 1.0 but break between minors, so two minors behind counts instead.
function isOutdated(basedOn, current) {
  const a = semver.coerce(basedOn);
  const b = semver.coerce(current);
  if (!a || !b) return false;
  if (a.major === 0 && b.major === 0) return b.minor - a.minor >= 2;
  return b.major > a.major;
}

// What learners see: the published path with only verified sources, plus
// whether a newer major version has come out since it was written.
async function publicPath(topic) {
  const path = await LearningPath.findOne({ topic: topic._id, status: 'published' })
    .sort({ reviewedAt: -1 })
    .populate('reviewedBy', 'username')
    .lean();
  if (!path) return null;
  const current = topic.live?.packages?.find((p) => p.name === topic.packages[0])?.version;
  return {
    _id: path._id,
    intro: path.intro,
    assumedKnowledge: path.assumedKnowledge,
    basedOnVersion: path.basedOnVersion,
    outdated: isOutdated(path.basedOnVersion, current),
    currentVersion: current ?? null,
    reviewedBy: path.reviewedBy,
    reviewedAt: path.reviewedAt,
    generatedWith: path.generation?.servedBy || path.generation?.model,
    steps: path.steps.map((s) => ({ ...s, sources: s.sources.filter((src) => src.verified) })),
  };
}

const findTopic = async (slug) => {
  const topic = await Topic.findOne({ slug });
  if (!topic) throw new HttpError(404, 'Topic not found');
  return topic;
};

const generate = async (req, res) => {
  if (!claude.aiEnabled()) throw new HttpError(503, 'AI features are not configured on this server');
  const topic = await findTopic(req.params.slug);
  const { path, alreadyRunning } = await startGeneration(topic, req.user.id);
  res.status(alreadyRunning ? 200 : 202).json({ path: present(path), alreadyRunning });
};

// Admin view: every draft and version for a topic, newest first.
const listForTopic = async (req, res) => {
  const topic = await findTopic(req.params.slug);
  const paths = await LearningPath.find({ topic: topic._id })
    .sort({ createdAt: -1 })
    .limit(20)
    .populate('requestedBy reviewedBy', 'username')
    .lean();
  res.json({ aiEnabled: claude.aiEnabled(), paths: paths.map(present) });
};

async function review(req, res, status) {
  const path = await LearningPath.findById(req.params.id);
  if (!path) throw new HttpError(404, 'Learning path not found');
  if (path.status !== 'draft') throw new HttpError(409, `Only drafts can be reviewed (this one is ${path.status})`);
  if (status === 'published') {
    // One published path per topic: the previous one becomes history.
    await LearningPath.updateMany({ topic: path.topic, status: 'published' }, { status: 'archived' });
  }
  path.status = status;
  path.reviewedBy = req.user.id;
  path.reviewedAt = new Date();
  path.reviewNote = req.body.reviewNote;
  await path.save();
  res.json(present(path));
}

// Every draft across all topics, so they can be reviewed in one place.
const listDrafts = async (req, res) => {
  const drafts = await LearningPath.find({ status: 'draft' }).populate('topic', 'name slug category').lean();
  res.json(drafts.filter((d) => d.topic).sort((a, b) => a.topic.name.localeCompare(b.topic.name)));
};

// Publishes every draft whose sources were all confirmed. Drafts with
// warnings are left for a closer look.
const publishDrafts = async (req, res) => {
  const drafts = await LearningPath.find({ status: 'draft', 'warnings.0': { $exists: false } }).sort({ createdAt: -1 });
  const done = new Set();
  for (const path of drafts) {
    if (done.has(String(path.topic))) continue; // newest draft per topic wins
    done.add(String(path.topic));
    await LearningPath.updateMany({ topic: path.topic, status: 'published' }, { status: 'archived' });
    path.status = 'published';
    path.reviewedBy = req.user.id;
    path.reviewedAt = new Date();
    await path.save();
  }
  res.json({ published: done.size });
};

const publish = (req, res) => review(req, res, 'published');
const reject = (req, res) => review(req, res, 'rejected');

module.exports = { publicPath, isOutdated, generate, listForTopic, listDrafts, publishDrafts, publish, reject };
