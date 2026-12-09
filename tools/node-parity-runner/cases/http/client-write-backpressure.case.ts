/**
 * `req.write()`'s return: true while the bytes queued stay under the 64 KiB
 * high-water mark (`_writeRaw`: `outputSize < kHighWaterMark` before the
 * socket, the socket's own write after), `'drain'` once a write past it is
 * taken. Small writes never report backpressure; an empty one reports the
 * queue's state.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const server = http.createServer((req, res) => {
      let n = 0;
      req.on('data', (d) => (n += d.length));
      req.on('end', () => res.end(String(n)));
    });
    server.listen(0, () => {
      const lines = [];
      const req = http.request({ port: server.address().port, method: 'POST' }, (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => {
          lines.push('server got ' + body);
          server.close();
          console.log(lines.join('\\n'));
        });
      });
      req.on('drain', () => lines.push('drain'));
      const sync = [];
      for (let i = 0; i < 4; i++) sync.push(req.write('x'.repeat(10)));
      lines.push('sync small ' + sync.join(','));
      setTimeout(() => {
        const later = [];
        for (let i = 0; i < 4; i++) later.push(req.write('y'.repeat(10)));
        lines.push('later small ' + later.join(','));
        lines.push('big ' + req.write('z'.repeat(70000)));
        lines.push('empty while full ' + req.write(''));
        req.once('drain', () => req.end());
      }, 50);
    });
  `,
};

export default c;
