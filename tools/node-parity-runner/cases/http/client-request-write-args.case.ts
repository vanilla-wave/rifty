/**
 * `ClientRequest.write`/`end` argument forms: `(chunk, encoding, cb)`, a falsy
 * `end` chunk writes nothing, string encodings, chunk validation. follow-redirects
 * (axios) ends a bodyless request with `end(null, null, cb)`.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const server = http.createServer((q, s) => {
      let b = '';
      q.setEncoding('latin1');
      q.on('data', (d) => (b += d));
      q.on('end', () => s.end(q.url + ' ' + JSON.stringify(b)));
    });
    server.listen(0, async () => {
      const port = server.address().port;
      const run = (name, fn) =>
        new Promise((done) => {
          const req = http.request({ port, method: 'POST', path: '/' + name }, (res) => {
            let b = '';
            res.on('data', (d) => (b += d));
            res.on('end', () => {
              console.log(name, 'got', b);
              done();
            });
          });
          req.on('error', (e) => {
            console.log(name, 'error', e.code, e.message);
            done();
          });
          try {
            fn(req);
          } catch (e) {
            console.log(name, 'threw', e.code, e.message);
            req.removeAllListeners('error');
            req.on('error', () => {});
            req.destroy();
            done();
          }
        });
      await run('endNullNullCb', (q) => q.end(null, null, () => console.log('endNullNullCb cb')));
      await run('endEmpty', (q) => q.end(''));
      await run('endUtf8Cb', (q) => q.end('h\\u00e9', 'utf8', () => console.log('endUtf8Cb cb')));
      await run('endHex', (q) => q.end('6869', 'hex'));
      await run('endBase64', (q) => q.end('aGk=', 'base64'));
      await run('endLatin1', (q) => q.end('h\\u00e9', 'latin1'));
      await run('endBytes', (q) => q.end(new Uint8Array([104, 105])));
      await run('writeNull', (q) => q.write(null));
      await run('writeNumber', (q) => q.write(5));
      await run('endNumber', (q) => q.end(5));
      await run('writeCb', (q) => {
        q.write('a', () => console.log('writeCb cb1'));
        q.write('b', 'utf8', () => console.log('writeCb cb2'));
        q.on('finish', () => console.log('writeCb finish'));
        q.end();
      });
      await run('writeEmpty', (q) => {
        console.log('writeEmpty returns', q.write(''));
        q.end();
      });
      server.close();
    });
  `,
};

export default c;
