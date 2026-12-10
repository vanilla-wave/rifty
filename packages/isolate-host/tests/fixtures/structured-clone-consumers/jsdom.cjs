// node jsdom.cjs <out>: README way — `new JSDOM(html)`, the DOM API (`querySelectorAll`,
// `createElement`, `classList`, `textContent`, `insertAdjacentHTML`, `getComputedStyle`), a table
// built from data, a TOC, `dom.serialize()`; `JSDOM.fragment`.
// probe-pkg: jsdom
// probe-ext: html
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const out = process.argv[2];
const dom = new JSDOM(fs.readFileSync('fixtures/page.html', 'utf8'));
const { document } = dom.window;
const nav = document.createElement('nav');
const ul = nav.appendChild(document.createElement('ul'));
for (const h of document.querySelectorAll('h1, h2')) {
  h.id = h.textContent.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const a = ul.appendChild(document.createElement('li')).appendChild(document.createElement('a'));
  a.href = `#${h.id}`;
  a.textContent = h.textContent;
}
document.body.prepend(nav);
const tbody = document.querySelector('#t tbody');
const rows = [
  ['West', 210.25],
  ['Central', 99],
];
for (const [r, v] of rows)
  tbody.insertAdjacentHTML('beforeend', `<tr><td>${r}</td><td>${v.toFixed(2)}</td></tr>`);
const total = [...tbody.querySelectorAll('tr td:nth-child(2)')].reduce(
  (a, td) => a + Number(td.textContent),
  0,
);
document.querySelector('#t').classList.add('report', 'striped');
const style = dom.window.getComputedStyle(document.querySelector('td')).padding;
const frag = JSDOM.fragment('<p>Total: <b></b></p>');
frag.querySelector('b').textContent = total.toFixed(2);
document.body.append(frag);
fs.writeFileSync(out, dom.serialize());
console.log(
  'wrote',
  out,
  document.title,
  total.toFixed(2),
  style,
  document.querySelectorAll('li').length,
);
