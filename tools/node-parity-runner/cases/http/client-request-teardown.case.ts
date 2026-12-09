/**
 * `ClientRequest` teardown paths real clients take: a mid-body destroy/timeout
 * with no `'error'` listener on the response (Node forwards the response's error
 * only to a listener), `res.destroy(err)` reaching the request, a falsy
 * `signal`, `flushHeaders()` on a bodied method, write callbacks around
 * `destroy()`. Connection ends: `client-request-connection-end`.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    process.on('uncaughtException', (x) => console.log('UNCAUGHT', x.code, x.message));
    const errText = (x) => 'error ' + x.code + ' ' + x.message;
    const held = [];
    let flushed = null;
    const server = http.createServer((req, res) => {
      if (req.url === '/hold') {
        res.write('first');
        held.push(res);
        return;
      }
      if (req.url === '/flush') {
        flushed = req.method + ' ' + req.url;
        req.resume();
        req.on('end', () => res.end('flushed'));
        return;
      }
      req.resume();
      req.on('end', () => res.end('ok'));
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    server.listen(0, async () => {
      const port = server.address().port;

      for (const how of ['req.destroy()', 'req.abort()', 'timeout', 'res.destroy(err)']) {
        await new Promise((done) => {
          const ev = [];
          const req = http.get({ port, path: '/hold' }, (res) => {
            ev.push('response');
            for (const n of ['aborted', 'end', 'close']) res.on(n, () => ev.push('res ' + n));
            res.once('data', () => {
              if (how === 'req.destroy()') req.destroy();
              else if (how === 'req.abort()') req.abort();
              else if (how === 'timeout') req.setTimeout(20, () => { ev.push('timeout'); req.destroy(); });
              else res.destroy(new Error('mine'));
            });
          });
          req.on('error', (x) => ev.push('req ' + errText(x)));
          setTimeout(() => {
            console.log('no res error listener', how, '=>', ev.join(', '));
            done();
          }, 60);
        });
      }

      await new Promise((done) => {
        const ev = [];
        const req = http.get({ port, path: '/hold' }, (res) => {
          let n = 0;
          res.on('aborted', () => {
            ev.push('aborted ' + ++n + ' destroyed=' + res.destroyed);
            if (n < 3) res.destroy();
          });
          res.once('data', () => res.destroy());
        });
        req.on('error', (x) => ev.push('req ' + errText(x)));
        setTimeout(() => {
          console.log('destroy inside aborted', ev.join(', '));
          done();
        }, 40);
      });

      await new Promise((done) => {
        const ev = [];
        const req = http.get({ port, path: '/' });
        req.on('socket', () => req.abort());
        for (const n of ['abort', 'error', 'response']) req.on(n, (x) => ev.push(n === 'error' ? errText(x) : n));
        setTimeout(() => {
          console.log('abort after socket', ev.join(', '));
          done();
        }, 40);
      });

      await new Promise((done) => {
        const ev = [];
        const req = http.get({ port, path: '/' }, (res) => {
          res.resume();
          res.on('end', () => {
            ev.push('end destroyed=' + req.destroyed);
            ev.push('write returned ' + req.write('x', (x) => ev.push('write-cb ' + (x && x.code))));
            req.end('y', (x) => ev.push('end-cb ' + (x && x.code)));
          });
        });
        req.on('error', (x) => ev.push('req ' + errText(x)));
        setTimeout(() => {
          console.log('write after a completed response', ev.join(', '));
          done();
        }, 40);
      });

      for (const signal of [null, false, 0, '']) {
        const req = http.get({ port, path: '/', signal });
        await new Promise((done) => req.on('response', (res) => { res.resume(); res.on('end', done); }));
        console.log('signal', JSON.stringify(signal), 'ok');
      }

      await new Promise((done) => {
        const req = http.request({ port, method: 'POST', path: '/flush' });
        req.on('response', (res) => {
          res.setEncoding('utf8');
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => { console.log('flushed response', body); done(); });
        });
        req.flushHeaders();
        setTimeout(() => {
          console.log('server saw after flushHeaders', flushed);
          req.end('x');
        }, 80);
      });

      await new Promise((done) => {
        const ev = [];
        const a = http.request({ port, method: 'POST', path: '/' });
        a.on('error', (x) => ev.push('A ' + x.code));
        a.on('finish', () => ev.push('A finish'));
        a.write('a', (x) => ev.push('A write-cb ' + (x && x.code)));
        a.end(() => ev.push('A end-cb'));
        a.destroy();
        const b = http.request({ port, method: 'POST', path: '/' });
        b.on('error', (x) => ev.push('B ' + errText(x)));
        b.on('finish', () => ev.push('B finish'));
        b.destroy();
        ev.push('B write returned ' + b.write('abc', (x) => ev.push('B write-cb ' + (x && x.code))));
        b.end(() => ev.push('B end-cb'));
        setTimeout(() => {
          console.log('write around destroy', ev.join(', '));
          done();
        }, 80);
      });

      for (const res of held) res.end();
      await wait(10);
      server.close();
    });
  `,
};

export default c;
