/**
 * How a client request's connection ends: a failed connection (one `'error'`,
 * `destroyed` after it, a later signal abort and `destroy()` are silent) and a
 * connection not kept alive (`Connection: close`, `agent: false`: the response
 * keeps its socket, which closes after the body). The keep-alive default:
 * `client-incoming-message-shape`. A refused loopback port pays rifty's 500 ms
 * cross-realm probe (ADR-0180), so these rows have a case of their own.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    process.on('uncaughtException', (x) => console.log('UNCAUGHT', x.code, x.message));
    const server = http.createServer((req, res) => {
      if (req.url === '/close') {
        res.setHeader('connection', 'close');
        res.end('ok');
        return;
      }
      req.resume();
      req.on('end', () => res.end('ok'));
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    server.listen(0, async () => {
      const port = server.address().port;

      const forwarded = new Promise((done) => {
        let errors = 0;
        const req = http.get({ host: '127.0.0.1', port: 1 });
        req.on('error', (x) => {
          errors++;
          req.destroy(x);
        });
        setTimeout(() => done('errors=' + errors + ' destroyed=' + req.destroyed), 650);
      });

      await new Promise((done) => {
        const ac = new AbortController();
        const ev = [];
        let errors = 0;
        const req = http.get({ host: '127.0.0.1', port: 1, signal: ac.signal });
        req.on('error', (x) => {
          ev.push(x.code + ' destroyed=' + req.destroyed);
          if (++errors === 1) setTimeout(() => {
            ev.push('later destroyed=' + req.destroyed);
            ac.abort();
            req.destroy();
            setTimeout(() => {
              console.log('refused', ev.join(', '), 'destroyed=' + req.destroyed);
              done();
            }, 30);
          }, 30);
        });
      });

      console.log('refused, error forwarded to destroy(err):', await forwarded);

      for (const [name, opts] of [['connection: close', { path: '/close' }], ['agent: false', { path: '/', agent: false }]]) {
        await new Promise((done) => {
          const req = http.get({ port, ...opts }, (res) => {
            const s = res.socket;
            res.resume();
            res.on('end', () => {
              console.log(name, 'end: socketNull=' + (res.socket === null) + ' reqDestroyed=' + req.destroyed + ' socketWritable=' + s.writable);
              setTimeout(() => {
                console.log(name, 'later: socketNull=' + (res.socket === null) + ' reqDestroyed=' + req.destroyed + ' socketDestroyed=' + s.destroyed + ' socketWritable=' + s.writable);
                done();
              }, 60);
            });
          });
        });
      }

      await wait(10);
      server.close();
    });
  `,
};

export default c;
