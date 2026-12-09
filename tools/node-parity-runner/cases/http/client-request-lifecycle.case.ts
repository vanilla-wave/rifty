/**
 * `ClientRequest` socket members and lifecycle: the `'socket'` event before
 * `'finish'`/`'response'`, `setTimeout` (validation, idle `'timeout'`, none
 * after the response ended), `setNoDelay`/`setSocketKeepAlive` in the forms the
 * transports already hold, and `destroy`/`abort` before the request is sent and
 * mid-body (`res.aborted`, `'aborted'`, `ECONNRESET`). minipass-fetch waits on
 * `req.once('socket')`; axios and got read `destroyed`/`aborted`.
 * `'close'` on the request is `net/http-objects-stream-lifecycle`'s, not printed.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const e = (f) => {
      try {
        const r = f();
        return r === undefined ? 'undefined' : typeof r === 'object' ? (r === null ? 'null' : r.constructor.name) : String(r);
      } catch (x) {
        return x.code + ' ' + x.message;
      }
    };
    const held = [];
    let releaseSlow;
    let drip;
    const server = http.createServer((req, res) => {
      if (req.url === '/slow') {
        releaseSlow = () => res.end('late');
        return;
      }
      if (req.url === '/drip') {
        let left = 2;
        res.write('a');
        drip = () => (left-- > 0 ? res.write('b') : res.end('c'));
        return;
      }
      if (req.url === '/hold') {
        res.write('first');
        held.push(res);
        return;
      }
      res.end('ok');
    });
    const errText = (x) => 'error ' + x.code + ' ' + x.message;
    server.listen(0, async () => {
      const port = server.address().port;

      await new Promise((done) => {
        const order = [];
        const req = http.request({ port, path: '/order' });
        console.log('socket sync', req.socket);
        req.on('socket', (s) => order.push('socket same=' + (s === req.socket)));
        req.on('finish', () => order.push('finish'));
        req.on('response', (res) => {
          order.push('response same=' + (res.socket === req.socket));
          res.resume();
          res.on('end', () => {
            order.push('end');
            console.log('order', order.join(', '));
            done();
          });
        });
        req.end(() => order.push('end cb'));
      });

      await new Promise((done) => {
        const req = http.request({ port, path: '/opts' });
        for (const v of ['x', -1, NaN, Infinity]) console.log('setTimeout', String(v), e(() => req.setTimeout(v)));
        console.log('setTimeout(0) returns req', req.setTimeout(0) === req);
        console.log('setNoDelay', e(() => req.setNoDelay()), e(() => req.setNoDelay(true)));
        console.log('setSocketKeepAlive', e(() => req.setSocketKeepAlive(true)), e(() => req.setSocketKeepAlive(true, 0)));
        console.log('timeout option', e(() => http.request({ port, timeout: 'x' })));
        req.on('response', (res) => { res.resume(); res.on('end', done); });
        req.end();
      });

      await new Promise((done) => {
        let timeouts = 0;
        const req = http.request({ port, path: '/slow', timeout: 30 });
        console.log('timeout prop', req.timeout);
        req.on('timeout', () => {
          timeouts++;
          if (timeouts === 1) {
            console.log('timeout fired, destroyed', req.destroyed);
            releaseSlow();
          }
        });
        req.on('response', (res) => {
          res.resume();
          res.on('end', () => {
            console.log('after end setTimeout returns req', req.setTimeout(10) === req);
            setTimeout(() => {
              console.log('timeouts', timeouts);
              done();
            }, 120);
          });
        });
        req.end();
      });

      await new Promise((done) => {
        const seen = [];
        const req = http.request({ port, path: '/drip' });
        req.setTimeout(40);
        req.on('timeout', () => seen.push('timeout'));
        req.on('response', (res) => {
          res.on('timeout', () => {
            seen.push('res timeout');
            drip();
          });
          res.on('data', (c) => seen.push('data ' + c));
          res.on('end', () => {
            console.log('idle timer re-armed by body chunks, the request told once:', seen.join(', '));
            done();
          });
        });
        req.end();
      });

      for (const how of ['destroy()', 'destroy(err)', 'abort()']) {
        await new Promise((done) => {
          const req = http.request({ port, path: '/never' });
          const ev = [];
          for (const n of ['socket', 'error', 'abort', 'finish', 'response']) req.on(n, (x) => ev.push(n === 'error' ? errText(x) : n));
          if (how === 'destroy()') req.destroy();
          else if (how === 'destroy(err)') req.destroy(new Error('boom'));
          else req.abort();
          console.log('before send', how, 'sync destroyed=' + req.destroyed + ' aborted=' + req.aborted + ' returns', e(() => req.destroy()));
          setTimeout(() => {
            console.log('before send', how, '=>', ev.join(', ') || '(none)', 'destroyed=' + req.destroyed + ' aborted=' + req.aborted);
            done();
          }, 60);
        });
      }

      for (const how of ['req.destroy()', 'req.abort()', 'res.destroy()']) {
        await new Promise((done) => {
          const req = http.request({ port, path: '/hold' });
          const ev = [];
          for (const n of ['error', 'abort']) req.on(n, (x) => ev.push('req ' + (n === 'error' ? errText(x) : n)));
          req.on('response', (res) => {
            for (const n of ['aborted', 'error', 'end', 'close']) res.on(n, (x) => ev.push('res ' + (n === 'error' ? errText(x) : n + (n === 'aborted' ? ' flag=' + res.aborted : ''))));
            res.once('data', () => {
              if (how === 'req.destroy()') req.destroy();
              else if (how === 'req.abort()') req.abort();
              else res.destroy();
            });
            setTimeout(() => {
              console.log('mid-body', how, '=>', ev.join(', '), 'res.aborted=' + res.aborted + ' complete=' + res.complete + ' req.destroyed=' + req.destroyed);
              done();
            }, 80);
          });
          req.end();
        });
      }
      for (const res of held) res.end();
      server.close();
    });
  `,
};

export default c;
