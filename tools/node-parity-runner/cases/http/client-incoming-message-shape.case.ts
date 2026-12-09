/**
 * The client `IncomingMessage` a `http.request` hands the guest: the members
 * minipass-fetch / make-fetch-happen read (`trailers` on `'end'`, `aborted`,
 * `connection`, `socket` released after the body with the default keep-alive
 * agent, kept with `agent: false`). The local-port route builds the same
 * class as the fetch egress route (W4, real npm in rifty).
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const show = (v) => {
      if (v === null) return 'null';
      if (Array.isArray(v)) return 'array' + JSON.stringify(v);
      if (typeof v === 'object') {
        const proto = Object.getPrototypeOf(v);
        return (proto === null ? 'nullproto' : proto === Object.prototype ? 'object' : 'instance') + JSON.stringify(v);
      }
      return typeof v + ':' + String(v);
    };
    const server = http.createServer((req, res) => {
      res.setHeader('x-a', '1');
      res.setHeader('set-cookie', req.url === '/one' ? 'c=1' : ['a=1', 'b=2']);
      res.end('body');
    });
    server.listen(0, () => {
      const port = server.address().port;
      const run = (label, agent, next) => {
        const req = http.request({ port, path: '/shape', agent }, (res) => {
          const at = (when) => {
            const keys = ['complete', 'trailers', 'rawTrailers', 'trailersDistinct', 'aborted',
              'httpVersion', 'httpVersionMajor', 'httpVersionMinor', 'url', 'method', 'statusCode', 'statusMessage'];
            console.log(label + ' ' + when + ': ' + keys.map((k) => k + '=' + show(res[k])).join(' '));
            console.log(label + ' ' + when + ': socket=' + (res.socket === null ? 'null' : res.socket === req.socket ? 'req.socket' : 'other') +
              ' connection=' + (res.connection === null ? 'null' : res.connection === res.socket ? 'socket' : 'other') +
              ' res.req=' + (res.req === req) + ' req.res=' + (req.res === res) +
              ' req.destroyed=' + req.destroyed + ' req.socket=' + (req.socket === null ? 'null' : 'set') +
              ' headersDistinct.x-a=' + show(res.headersDistinct['x-a']) +
              ' headersDistinct.proto=' + (Object.getPrototypeOf(res.headersDistinct) === null) +
              ' trailers.own=' + Object.prototype.hasOwnProperty.call(res, 'trailers') +
              ' setTimeout=' + typeof res.setTimeout);
          };
          at('response');
          res.on('data', () => {});
          res.on('end', () => {
            at('end');
            next();
          });
        });
        req.end();
      };
      const cookies = (path, next) =>
        http.get({ port, path }, (res) => {
          res.resume();
          res.on('end', () => {
            console.log(path + ' set-cookie=' + show(res.headers['set-cookie']) +
              ' distinct=' + show(res.headersDistinct['set-cookie']) +
              ' raw=' + JSON.stringify(res.rawHeaders.filter((_, i, a) => i % 2 === 1 && a[i - 1].toLowerCase() === 'set-cookie')));
            next();
          });
        });
      run('default agent', undefined, () =>
        run('agent:false', false, () => cookies('/two', () => cookies('/one', () => server.close()))),
      );
    });
  `,
};

export default c;
