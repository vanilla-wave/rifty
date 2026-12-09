/**
 * A client request's string body and the Buffer pool: Node keeps strings as strings down to the
 * socket (`_http_outgoing` `_send`, net `decodeStrings: false`), so writes spend none of it (nor does the exchange);
 * `auth` is `Buffer.from(auth)` (`_http_client.js`), a pool slice.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const { Buffer } = require('node:buffer');
    // The same-realm runner's cases share one pool (Node: a fresh process): end the current slab.
    const probe = Buffer.allocUnsafe(1);
    for (let left = probe.buffer.byteLength - probe.byteOffset - 8; left > 0; left -= 8) Buffer.allocUnsafe(8);
    // Lines are printed at the end: \`console.log\` spends the pool itself.
    const lines = [];
    let last = Buffer.allocUnsafe(1).byteOffset;
    const spent = (name) => {
      const at = Buffer.allocUnsafe(1).byteOffset;
      lines.push(name + ' spends ' + (at - last - 8));
      last = at;
    };
    const server = http.createServer((req, res) => {
      let n = 0;
      req.on('data', (c) => { n += c.length; });
      req.on('end', () => res.end(String(n)));
    });
    server.listen(0, () => {
      spent('listen');
      const req = http.request({ port: server.address().port, host: '127.0.0.1', method: 'POST', auth: 'user:pass' });
      spent('request with auth');
      req.write('hello world');
      spent('write utf8');
      req.write('caf\\u00e9', 'latin1');
      spent('write latin1');
      req.write('68656c6c6f', 'hex');
      spent('write hex');
      req.end('bye');
      spent('end string');
      req.on('response', (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          spent('exchange');
          console.log(lines.join('\\n') + '\\nserver read ' + body);
          server.close();
        });
      });
    });
  `,
};

export default c;
