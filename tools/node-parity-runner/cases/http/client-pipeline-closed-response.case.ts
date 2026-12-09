/**
 * `stream.pipeline(res, w)` where `w` fails after the response has ended and
 * closed (a download whose file write fails on the last chunk): Node's
 * `destroyer` skips a closed stream, so the request is not aborted.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const stream = require('node:stream');
    const server = http.createServer((req, res) => res.end('ok'));
    server.listen(0, () => {
      const ev = [];
      const req = http.get({ port: server.address().port, host: '127.0.0.1' }, (res) => {
        req.on('abort', () => ev.push('req:abort'));
        res.on('close', () => ev.push('res:close'));
        const w = new stream.Writable({ write(c, e, cb) { setTimeout(() => cb(new Error('W')), 30); } });
        stream.pipeline(res, w, (err) => ev.push('cb ' + (err && err.message)));
      });
      req.on('close', () => ev.push('req:close'));
      setTimeout(() => {
        console.log(ev.join(', '), '| req.aborted=' + req.aborted);
        server.close();
      }, 200);
    });
  `,
};

export default c;
