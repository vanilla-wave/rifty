/**
 * Every key Node v24.16.0's connect reads is a row of rifty's
 * `connect-options.ts` (ADR-0600): an unlisted key cannot slip in as ignored, and
 * a row no site reads is stale. Node prints, from its own `lib/` sources, the
 * keys each connect site reads off its options (`x.key`, `x?.key`,
 * `{ key } = x`); a key outside `classifiedConnectKeys()` fails, named with its site.
 */
import { describe, expect, it } from 'vitest';
import { classifiedConnectKeys } from '../../../../packages/net/src/http/connect-options.ts';
import { runInNode } from '../../src/run-in-node.ts';

/** Module, the head its function starts with, the names its options go by. */
const SITES: readonly (readonly [string, string, readonly string[]])[] = [
  ['net', 'function Socket(options)', ['options']],
  ['net', 'function connect(...args)', ['options']],
  ['net', 'function normalizeArgs(args)', ['arg0', 'options']],
  ['net', 'Socket.prototype.connect = function(...args)', ['options']],
  ['net', 'function lookupAndConnect(self, options)', ['options', 'opts']],
  ['internal/streams/duplex', 'function Duplex(options)', ['options']],
  ['internal/streams/readable', 'function ReadableState(options, stream, isDuplex)', ['options']],
  ['internal/streams/readable', 'function Readable(options)', ['options']],
  ['internal/streams/writable', 'function WritableState(options, stream, isDuplex)', ['options']],
  ['internal/streams/writable', 'function Writable(options)', ['options']],
  ['internal/streams/state', 'function getHighWaterMark(state, options, duplexKey', ['options']],
  ['internal/tls/wrap', 'exports.connect = function connect(...args)', ['options']],
  ['internal/tls/common', 'function createSecureContext(options)', ['options']],
  ['internal/tls/secure-context', 'function configSecureContext(context, options', ['options']],
];

const READ_KEYS = `
const natives = process.binding('natives');
const out = {};
for (const [mod, head, names] of ${JSON.stringify(SITES)}) {
  const src = natives[mod] ?? '';
  const at = src.indexOf(head);
  const site = mod + '.js:' + src.slice(0, at).split('\\n').length + ' ' + head;
  if (at < 0) { out[mod + ' ' + head] = null; continue; }
  let end = src.indexOf('{', at + head.length);
  const start = end;
  for (let depth = 0; end < src.length; end++) {
    if (src[end] === '{') depth++;
    else if (src[end] === '}' && --depth === 0) break;
  }
  const body = src.slice(start, end);
  const keys = new Set();
  for (const n of names) {
    for (const m of body.matchAll(new RegExp('\\\\b' + n + '\\\\??\\\\.([A-Za-z_]\\\\w*)', 'g'))) keys.add(m[1]);
    // A key read by name: \`getHighWaterMark(this, options, 'readableHighWaterMark', …)\`.
    for (const m of body.matchAll(new RegExp('getHighWaterMark\\\\(\\\\w+, ' + n + ", '(\\\\w+)'", 'g'))) keys.add(m[1]);
    for (const m of body.matchAll(new RegExp('\\\\{([^{}]*)\\\\}\\\\s*=\\\\s*' + n + '\\\\b', 'g')))
      for (const k of m[1].split(',')) { const key = k.trim().split(/[\\s=:]/)[0]; if (key) keys.add(key); }
  }
  out[site] = [...keys].sort();
}
console.log(JSON.stringify(out));
`;

describe('connect options classified (connect-options.ts)', () => {
  it('every key a Node v24.16.0 connect site reads is classified, and only those', async () => {
    const sites = JSON.parse(await runInNode({ code: READ_KEYS })) as Record<
      string,
      string[] | null
    >;
    const found = Object.entries(sites);
    expect(found.filter(([, keys]) => keys === null).map(([site]) => site)).toEqual([]);
    expect(found.flatMap(([, keys]) => keys ?? []).length).toBeGreaterThan(60);
    const classified = classifiedConnectKeys();
    const unclassified = found.flatMap(([site, keys]) =>
      (keys ?? []).filter((k) => !classified.has(k)).map((k) => `${site}: ${k}`),
    );
    expect(unclassified).toEqual([]);
    const read = new Set(found.flatMap(([, keys]) => keys ?? []));
    expect([...classified].filter((k) => !read.has(k))).toEqual([]);
  });
});
