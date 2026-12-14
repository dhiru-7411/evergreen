// The knowledge areas Evergreen covers: skills for building software and
// working with data, where "what's the latest version and what are the
// alternatives" really matters. Every topic must belong to one of these.
const CATEGORIES = [
  { id: 'languages', name: 'Programming languages', blurb: 'The languages everything else is built on' },
  { id: 'frontend', name: 'Frontend', blurb: 'UI libraries and frameworks for the browser' },
  { id: 'backend', name: 'Backend & APIs', blurb: 'Servers, APIs and runtimes' },
  { id: 'fullstack', name: 'Full-stack frameworks', blurb: 'Frameworks that cover client and server' },
  { id: 'databases', name: 'Databases & ORMs', blurb: 'Storing and querying data' },
  { id: 'data', name: 'Data & analytics', blurb: 'Cleaning, analysing and visualising data' },
  { id: 'ml', name: 'Machine learning', blurb: 'Training and using models' },
  { id: 'ai', name: 'AI & LLM apps', blurb: 'SDKs and frameworks for building with AI models' },
  { id: 'devops', name: 'DevOps & cloud', blurb: 'Containers, infrastructure and deployment' },
  { id: 'mobile', name: 'Mobile', blurb: 'Building iOS and Android apps' },
  { id: 'testing', name: 'Testing', blurb: 'Unit, integration and end-to-end testing' },
  { id: 'tooling', name: 'Developer tools', blurb: 'Version control, bundlers and code quality' },
];

const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

module.exports = { CATEGORIES, CATEGORY_IDS };
