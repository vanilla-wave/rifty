/**
 * `http.request` options the request derives state from: `auth` (and URL
 * credentials) → `Authorization: Basic`, unless the caller set one or passed raw
 * array headers; `signal` → `destroy(AbortError)` before, during and (no-op)
 * after the exchange; option type errors.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const held = [];
    const server = http.createServer((req, res) => {
      if (req.url === '/hold') return void held.push(res);
      res.end(req.url + ' auth=' + req.headers.authorization);
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    server.listen(0, async () => {
      const port = server.address().port;
      const run = (tag, makeReq, after) =>
        new Promise((done) => {
          let req;
          try {
            req = makeReq((res) => {
              let b = '';
              res.on('data', (d) => (b += d));
              res.on('end', async () => {
                console.log(tag, 'response', b);
                if (after) await after(req);
                await wait(20);
                done();
              });
            });
          } catch (e) {
            console.log(tag, 'threw', e.code, e.message);
            return done();
          }
          req.on('error', async (e) => {
            console.log(tag, 'error', e.name, e.code, e.message, 'cause=' + (e.cause && e.cause.message), 'destroyed=' + req.destroyed, 'aborted=' + req.aborted);
            await wait(20);
            done();
          });
          req.on('abort', () => console.log(tag, 'abort event'));
          req.end();
        });
      await run('auth', (cb) => http.request({ port, path: '/a', auth: 'user:p@ss' }, cb));
      await run('auth-empty-password', (cb) => http.request({ port, path: '/b', auth: 'user' }, cb));
      await run('url-credentials', (cb) => http.request('http://us%40er:p%3Ass@localhost:' + port + '/c', cb));
      await run('own-authorization-wins', (cb) =>
        http.request({ port, path: '/d', auth: 'u:p', headers: { authorization: 'Bearer t' } }, cb),
      );
      await run('raw-headers-no-auth', (cb) =>
        http.request({ port, path: '/e', auth: 'u:p', headers: ['Host', 'localhost'] }, cb),
      );
      await run('signal-pre-aborted', (cb) => {
        const ac = new AbortController();
        ac.abort(new Error('early'));
        const req = http.request({ port, path: '/f', signal: ac.signal }, cb);
        console.log('signal-pre-aborted sync destroyed=' + req.destroyed);
        return req;
      });
      await run('signal-mid', (cb) => {
        const ac = new AbortController();
        const req = http.request({ port, path: '/hold', signal: ac.signal }, cb);
        setTimeout(() => ac.abort(), 30);
        return req;
      });
      await run(
        'signal-after-end',
        (cb) => {
          const ac = new AbortController();
          const req = http.request({ port, path: '/g', signal: ac.signal }, cb);
          req.ac = ac;
          return req;
        },
        (req) => {
          req.ac.abort();
          console.log('signal-after-end aborted, destroyed=' + req.destroyed);
        },
      );
      await run(
        'signal-after-end-agent-false',
        (cb) => {
          const ac = new AbortController();
          const req = http.request({ port, path: '/h', agent: false, signal: ac.signal }, cb);
          req.ac = ac;
          return req;
        },
        (req) => req.ac.abort(),
      );
      await run('signal-not-a-signal', (cb) => http.request({ port, signal: {} }, cb));
      await run('method-number', (cb) => http.request({ port, method: 5 }, cb));
      for (const res of held) res.end();
      server.close();
    });
  `,
};

export default c;
