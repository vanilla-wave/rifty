/**
 * `timeout: 0` under the default agent: the request's timeout wins over the
 * agent's 5 s (`_http_agent.js` `setRequestSocket`), so a response after 6 s
 * comes with no `'timeout'`.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  drainCapMs: 10_000,
  code: `
    const http = require('node:http');
    const server = http.createServer((req, res) => setTimeout(() => res.end('late'), 6000));
    server.listen(0, () => {
      const ev = [];
      const req = http.get({ port: server.address().port, host: '127.0.0.1', timeout: 0 }, (res) => {
        res.resume();
        res.on('end', () => {
          console.log(ev.concat('end').join(', '), '| req.timeout=' + req.timeout);
          server.close();
          req.socket && req.socket.destroy();
        });
      });
      req.on('timeout', () => ev.push('timeout'));
    });
  `,
};

export default c;
