// Where a topic's version data comes from. Package ids are plain npm names
// ("react", "@nestjs/core") or carry a source prefix:
//   pypi:pandas      Python packages (pypi.org)
//   eol:postgresql   languages, databases and tools (endoflife.date)
const PREFIX = /^(pypi|eol):(.+)$/;

function parsePackageId(id) {
  const m = String(id).match(PREFIX);
  return m ? { ecosystem: m[1], name: m[2] } : { ecosystem: 'npm', name: String(id) };
}

const REGISTRY_NAME = { npm: 'npm registry', pypi: 'PyPI', eol: 'endoflife.date' };

module.exports = { parsePackageId, REGISTRY_NAME };
