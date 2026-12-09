// node turndown.cjs <out>: README way — `new TurndownService(options).turndown(html)` of a page,
// a custom rule (`addRule`), `keep`, `remove`; Markdown out.
// probe-pkg: turndown
// probe-ext: md
const fs = require('node:fs');
const TurndownService = require('turndown');
const out = process.argv[2];
const td = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});
td.addRule('strikethrough', { filter: ['del', 's'], replacement: (c) => `~~${c}~~` });
td.keep(['table', 'thead', 'tbody', 'tr', 'th', 'td']);
td.remove('style');
const html = fs
  .readFileSync('fixtures/page.html', 'utf8')
  .replace('</body>', '<p><del>old</del> new</p></body>');
const md = td.turndown(html);
fs.writeFileSync(out, `${md}\n`);
console.log('wrote', out, md.split('\n').length);
