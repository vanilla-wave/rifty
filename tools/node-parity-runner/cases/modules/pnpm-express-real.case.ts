import { pnpmTreeFiles } from '../../src/pnpm-tree-files.ts';
import type { ParityCase } from '../../src/types.ts';

const FIXTURE = new URL('../../fixtures/pnpm/express-semver/', import.meta.url);
const tree = pnpmTreeFiles(FIXTURE);

/**
 * A real pnpm install (original tarballs at pnpm's `.pnpm` dirs, its links verbatim): `node
 * server.js` serves a request through express 4.21.2 with a route using semver 7.7.2, both resolved
 * to their `.pnpm` real paths; `node node_modules/semver/bin/semver.js` runs semver's bin through
 * the top-level link. Child processes: each runs in a whole rifty realm (its own `process`,
 * `Buffer`), as a program in the product does. pnpm's `.bin` entries are host sh shims, not fixture.
 */
const c: ParityCase = {
  kind: 'child-worker',
  expectedPhysicalWorkers: 2,
  setup: {
    files: {
      ...tree.files,
      'server.js': `const path = require('path');
const http = require('http');
const express = require('express');
const semver = require('semver');
const rel = (p) => path.relative(__dirname, p);
const app = express();
app.get('/check/:v', (req, res) => {
  res.json({
    v: req.params.v,
    ok: semver.satisfies(req.params.v, '^4.21.0'),
    max: semver.maxSatisfying(['4.20.0', '4.21.2', '5.0.0'], '^4'),
    express: rel(require.resolve('express')),
    semver: rel(require.resolve('semver')),
  });
});
const server = app.listen(0, () => {
  http.get({ host: '127.0.0.1', port: server.address().port, path: '/check/4.21.2' }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => (body += chunk));
    res.on('end', () => {
      console.log('status:' + res.statusCode);
      console.log('etag:' + /^W\\/"[0-9a-f]+-[A-Za-z0-9+/]+"$/.test(res.headers.etag));
      console.log('content-type:' + res.headers['content-type']);
      console.log('body:' + body);
      server.close(() => console.log('closed'));
    });
  });
});
`,
    },
    links: tree.links,
  },
  code: `
    const { spawn } = require('node:child_process');
    function run(args) {
      return new Promise((resolve) => {
        const child = spawn('node', args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        child.stdout.on('data', (chunk) => { out += chunk; });
        child.stderr.on('data', (chunk) => { err += chunk; });
        child.on('close', (code) => resolve(code + '\\n' + out + (err ? 'stderr:' + err : '')));
      });
    }
    (async () => {
      process.stdout.write(await run(['server.js']));
      process.stdout.write(await run(['node_modules/semver/bin/semver.js', '-r', '^4', '4.21.2', '5.0.0', '4.1.0']));
    })();
  `,
  expected: [
    '0',
    'status:200',
    'etag:true',
    'content-type:application/json; charset=utf-8',
    'body:{"v":"4.21.2","ok":true,"max":"4.21.2","express":"node_modules/.pnpm/express@4.21.2/node_modules/express/index.js","semver":"node_modules/.pnpm/semver@7.7.2/node_modules/semver/index.js"}',
    'closed',
    '0',
    '4.1.0',
    '4.21.2',
    '',
  ].join('\n'),
};

export default c;
