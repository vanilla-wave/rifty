/**
 * `options.agent` other than `false`/nullish must be Agent-like (`addRequest`):
 * `_http_client.js` throws `ERR_INVALID_ARG_TYPE` from the constructor. An
 * Agent-like object's request is the agent's; it never goes out directly
 * (rifty: an agent creating its own connections is refused, `agent.test.ts`;
 * a base `http.Agent` carries it, parity `http/agent-matrix`).
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const server = http.createServer((req, res) => res.end('direct'));
    server.listen(0, () => {
      const port = server.address().port;
      for (const [label, agent] of [['true', true], ['{}', {}], ['1', 1], ['str', 'a'], ['fn', () => {}]]) {
        try {
          http.get({ port, agent }, (res) => { res.resume(); console.log(label, 'went direct', res.statusCode); }).on('error', () => {});
          console.log(label, 'no throw');
        } catch (e) {
          console.log(label, e.name, e.code, e.message);
        }
      }
      http.get({ port, agent: undefined }, (res) => {
        res.resume();
        res.on('end', () => {
          console.log('undefined', res.statusCode);
          server.close();
        });
      });
    });
  `,
};

export default c;
