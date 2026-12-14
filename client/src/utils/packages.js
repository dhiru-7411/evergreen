// Package ids may carry a source prefix (pypi:pandas, eol:postgresql); see
// server/utils/packageId.js.
const REGISTRY = { npm: 'npm', pypi: 'PyPI', eol: 'endoflife.date' };
const ecosystemOf = (id) => String(id).match(/^(pypi|eol):/)?.[1] ?? 'npm';

export const packageLabel = (id) => String(id).replace(/^(pypi|eol):/, '');
export const registryName = (id) => REGISTRY[ecosystemOf(id)];
export const isProduct = (id) => ecosystemOf(id) === 'eol';

// Ids of the numbered citations built by the server.
export const registrySource = (id) => (ecosystemOf(id) === 'npm' ? `npm:${id}` : id);
export const releaseSource = (id) => (isProduct(id) ? id : `depsdev:${id}`);

// Does a topic match what someone typed? Every word must appear somewhere.
const topicMatches = (topic, query, areaName = '') => {
  const text = [topic.name, topic.summary, areaName, ...(topic.keywords ?? []), ...topic.packages.map(packageLabel)]
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

// Topics matching a search, with name matches ahead of passing mentions.
export const searchTopics = (topics, query, areaName = {}) => {
  const q = query.trim().toLowerCase();
  const rank = (t) => {
    const name = t.name.toLowerCase();
    return name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
  };
  return topics.filter((t) => topicMatches(t, q, areaName[t.category])).sort((a, b) => rank(a) - rank(b));
};
