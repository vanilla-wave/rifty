// node past-jsdom.cjs <out>: diagnostic, not a route of the table — `jsdom.cjs`'s core with
// `worker_threads.markAsUncloneable` (its first guest stop, undici at load) replaced by the program
// with a no-op, to see what jsdom reaches next.
// probe-pkg: jsdom
// probe-ext: html
const fs = require('node:fs');
require('node:worker_threads').markAsUncloneable = () => {};
const { JSDOM } = require('jsdom');
const out = process.argv[2];
const dom = new JSDOM(fs.readFileSync('fixtures/page.html', 'utf8'));
const { document } = dom.window;
for (const h of document.querySelectorAll('h1, h2'))
  h.id = h.textContent.toLowerCase().replace(/[^a-z0-9]+/g, '-');
fs.writeFileSync(out, dom.serialize());
console.log('wrote', out, document.title, document.querySelectorAll('li').length);
