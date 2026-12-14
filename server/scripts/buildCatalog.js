// Turns content/authoring/*.txt into the starter catalog and learning paths:
//   content/catalog.json        every starter topic
//   content/paths/<slug>.json   its learning path
//   content/verified-links.json every path link that was opened and confirmed
//
// Maintainer tool, run by hand after editing the text files:
//   node scripts/buildCatalog.js
// It opens every link and checks every version id, and exits with an error
// if any is wrong, so nothing unverified reaches the site.
const fs = require('node:fs');
const path = require('node:path');
const { slugify } = require('../utils/slugify');
const { CATEGORY_IDS } = require('../config/categories');
const { getPackageInfos } = require('../services/packageInfo');
const { openLink } = require('../services/linkVerifier');

const CONTENT = path.join(__dirname, '..', 'content');
const list = (s) => (s === '-' ? [] : s.split(',').map((x) => x.trim()).filter(Boolean));

function parse(text) {
  const topics = [];
  let t;
  for (const line of text.split('\n')) {
    const mark = line[0];
    const cells = line.slice(1).split(' | ').map((c) => c.trim());
    if (!line.trim() || mark === '#') continue;
    if (mark === '@') {
      const [name, category, packages, docsUrl, docsDomains, devtoTags, keywords] = cells;
      t = { name, slug: slugify(name), category, packages: list(packages), docsUrl, docsDomains: list(docsDomains), devtoTags: list(devtoTags), keywords: list(keywords), summary: '', alternatives: [], knows: [], steps: [] };
      if (cells.length !== 7) throw new Error(`Bad topic line: ${line}`);
      topics.push(t);
    } else if (mark === '~') t.summary = cells.join(' | ');
    else if (mark === '+') t.alternatives.push({ name: cells[0], note: cells[1] });
    else if (mark === 'k') t.knows.push(cells[0]);
    else if (mark === '>') {
      if (cells.length !== 5) throw new Error(`Bad step line: ${line}`);
      const [title, goal, explanation, hours, url] = cells;
      t.steps.push({ title, goal, explanation, hours: Number(hours), url });
    } else throw new Error(`Unknown line: ${line}`);
  }
  return topics;
}

async function main() {
  const dir = path.join(CONTENT, 'authoring');
  const topics = fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().flatMap((f) => parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  const starters = JSON.parse(fs.readFileSync(path.join(CONTENT, 'starters.json'), 'utf8'));
  const problems = [];

  for (const t of topics) if (!CATEGORY_IDS.includes(t.category)) problems.push(`${t.slug}: unknown category ${t.category}`);
  const infos = await getPackageInfos([...topics, ...starters].flatMap((t) => [...t.packages, ...t.alternatives.map((a) => a.name)]));
  for (const t of topics) for (const id of [...t.packages, ...t.alternatives.map((a) => a.name)]) if (!infos.get(id)) problems.push(`${t.slug}: no version data for ${id}`);

  const verified = {};
  const urls = topics.flatMap((t) => [...t.steps.map((s) => [t, s.url, s.title]), [t, t.docsUrl, 'docs']]);
  const existing = fs.readdirSync(path.join(CONTENT, 'paths')).map((f) => [f.replace('.json', ''), JSON.parse(fs.readFileSync(path.join(CONTENT, 'paths', f), 'utf8'))]);
  for (const [slug, p] of existing) {
    if (topics.some((t) => t.slug === slug)) continue;
    for (const s of p.steps) for (const src of s.sources) urls.push([{ slug, docsDomains: null }, src.url, s.title]);
  }
  for (let i = 0; i < urls.length; i += 8) {
    await Promise.all(
      urls.slice(i, i + 8).map(async ([t, url, step]) => {
        const host = new URL(url).hostname.replace(/^www\./, '');
        if (t.docsDomains && !t.docsDomains.some((d) => host === d || host.endsWith(`.${d}`))) problems.push(`${t.slug}: ${url} is not on its docs domains`);
        let res = verified[url] ? { ok: true, title: verified[url] } : await openLink(url);
        for (let tries = 0; !res.ok && /429|5\d\d|Timed out/.test(res.reason) && tries < 3; tries++) {
          await new Promise((r) => setTimeout(r, 5000 * (tries + 1)));
          res = await openLink(url);
        }
        if (res.ok) verified[url] = res.title || host;
        else problems.push(`${t.slug} / ${step}: ${url} (${res.reason})`);
        if (process.argv.includes('--titles')) console.log(`${t.slug} | ${step} | ${res.title}`);
      })
    );
  }

  // Page titles make the best link text, minus the site name after a dash.
  const linkText = (s) => {
    const title = (verified[s.url] || '')
      .replace(/&(#8212|mdash);/g, '—')
      .replace(/&(#8217|rsquo);/g, '’')
      .split(/ [|·•:—–] | :: | - /)[0]
      .trim();
    return !title || /redirecting|^PostgreSQL|^MySQL|^PHP|\.\w{2,}$/i.test(title) ? s.title : title.slice(0, 90);
  };

  for (const t of topics) {
    if (t.steps.length === 0) continue;
    const version = infos.get(t.packages[0])?.version;
    const learningPath = {
      basedOnVersion: version,
      intro: `A short route through the official ${t.name} docs, from the first steps to the skills used in real projects.`,
      assumedKnowledge: t.knows,
      steps: t.steps.map((s, i) => ({
        title: s.title,
        goal: `${s.goal}.`,
        explanation: s.explanation,
        prerequisites: i ? [i] : [],
        estimatedHours: s.hours,
        versionNote: '',
        sources: [{ url: s.url, title: linkText(s) }],
      })),
    };
    fs.writeFileSync(path.join(CONTENT, 'paths', `${t.slug}.json`), `${JSON.stringify(learningPath, null, 2)}\n`);
  }
  const strip = ({ knows, steps, ...t }) => t; // eslint-disable-line no-unused-vars
  fs.writeFileSync(path.join(CONTENT, 'catalog.json'), `${JSON.stringify([...starters, ...topics.map(strip)], null, 2)}\n`);
  fs.writeFileSync(path.join(CONTENT, 'verified-links.json'), `${JSON.stringify(Object.keys(verified).sort(), null, 2)}\n`);

  console.log(`${starters.length + topics.length} topics, ${Object.keys(verified).length} links confirmed, ${problems.length} problems`);
  for (const p of problems) console.log(`  ! ${p}`);
  if (problems.length) process.exitCode = 1;
}

main();
