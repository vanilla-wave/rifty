/**
 * Abort after `'socket'` while the socket still connects (minipass-fetch's
 * `signal` → `req.abort()` on the next tick): the socket never wrote, so
 * no `'finish'`; a write's callback fails after the request's `'close'`.
 * (A `setImmediate` races the loopback connect in Node: not a row.)
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
    server.listen(0, async () => {
      const run = (when) => new Promise((done) => {
        const ev = [];
        const req = http.request({ port: server.address().port, host: '127.0.0.1', method: 'POST' });
        for (const n of ['socket', 'finish', 'abort']) req.on(n, () => ev.push(n));
        req.on('error', (e) => ev.push('error:' + e.message));
        req.on('close', () => setTimeout(() => {
          console.log(when + ': ' + ev.join(', ') + ' | writableFinished=' + req.writableFinished);
          done();
        }, 50));
        req.write('a', (e) => ev.push('write-cb ' + (e && e.code)));
        req.end('bc');
        const act = () => { ev.push('ACT'); req.abort(); };
        if (when === 'in-socket') req.on('socket', act);
        if (when === 'socket-tick') req.on('socket', () => process.nextTick(act));
      });
      for (const when of ['in-socket', 'socket-tick']) await run(when);
      server.close();
    });
  `,
};

export default c;
