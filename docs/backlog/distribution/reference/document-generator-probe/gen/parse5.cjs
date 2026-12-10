// node parse5.cjs <out>: parse an HTML page (`parse`), walk the tree adding heading ids and a table
// of contents, parse a fragment (`parseFragment`), `serialize` back; parse5 is ES-module-only, here
// by `require`.
// probe-pkg: parse5
// probe-ext: html
const fs = require('node:fs');
const { parse, parseFragment, serialize, defaultTreeAdapter: ta } = require('parse5');
const out = process.argv[2];
const doc = parse(fs.readFileSync('fixtures/page.html', 'utf8'), { sourceCodeLocationInfo: true });
const headings = [];
const walk = (node) => {
  if (/^h[1-3]$/.test(node.tagName)) {
    const text = node.childNodes
      .filter((c) => c.nodeName === '#text')
      .map((c) => c.value)
      .join('');
    const id = text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    node.attrs.push({ name: 'id', value: id });
    headings.push({ id, text, line: node.sourceCodeLocation.startLine });
  }
  for (const c of node.childNodes ?? []) walk(c);
};
walk(doc);
const body = doc.childNodes
  .find((n) => n.nodeName === 'html')
  .childNodes.find((n) => n.nodeName === 'body');
const toc = parseFragment(
  `<nav><ul>${headings.map((h) => `<li><a href="#${h.id}">${h.text}</a></li>`).join('')}</ul></nav>`,
);
for (const n of [...toc.childNodes].reverse()) ta.insertBefore(body, n, body.childNodes[0]);
const html = serialize(doc);
fs.writeFileSync(out, html);
console.log('wrote', out, JSON.stringify(headings));
