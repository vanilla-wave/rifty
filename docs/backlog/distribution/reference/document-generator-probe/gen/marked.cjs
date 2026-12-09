// node marked.cjs <out>: README way — `marked.parse(markdown)` of a report (GFM tables, lists,
// code, blockquote, inline HTML), a custom renderer via `marked.use`, `marked.lexer`, an HTML page
// out; marked is ES-module-only, here by `require`.
// probe-pkg: marked
// probe-ext: html
const fs = require('node:fs');
const { marked, Marked } = require('marked');
const out = process.argv[2];
const md = fs.readFileSync('fixtures/report.md', 'utf8');
const plain = marked.parse(md);
const custom = new Marked({ gfm: true, breaks: true });
custom.use({
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const id = text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      return `<h${depth} id="${id}">${text}</h${depth}>\n`;
    },
  },
});
const html = custom.parse(md);
const tokens = marked.lexer(md);
fs.writeFileSync(out, `<!DOCTYPE html><html><body>\n${html}\n<hr>\n${plain}</body></html>\n`);
console.log('wrote', out, tokens.map((t) => t.type).join(','));
