/**
 * `ClientRequest` outgoing-header members (`setHeader`…`setHeaders`,
 * `headersSent`, `flushHeaders`) and what the server receives: validation
 * codes, original-type values, case, arrays, `Host` derivation, mutation
 * before and after the headers are sent. npm's agent calls `setHeader`
 * (`@npmcli/agent`), got calls `setHeader` while `!headersSent`.
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const e = (f) => {
      try {
        const r = f();
        return r === undefined ? 'undefined' : typeof r === 'object' ? (r === null ? 'null' : 'object') : String(r);
      } catch (x) {
        return x.code + ' ' + x.name + ': ' + x.message;
      }
    };
    const noPort = (s) => s.replace(/:\\d{2,5}/g, ':PORT');
    const pick = ['x-num', 'x-arr', 'content-type', 'x-h', 'x-m', 'x-new', 'host', 'x-late'];
    const server = http.createServer((req, res) => {
      res.end(JSON.stringify(pick.map((k) => [k, req.headers[k] ?? null])) + ' ' + req.method);
    });
    server.listen(0, async () => {
      const port = server.address().port;
      const roundTrip = (req) => new Promise((done) => {
        req.on('response', (res) => {
          let b = '';
          res.on('data', (c) => (b += c));
          res.on('end', () => done(noPort(b)));
        });
      });

      const req = http.request({ port, path: '/h', method: 'post', headers: { 'X-Num': 5, 'X-Arr': ['a', 'b'] } });
      console.log('members', ['path', 'method', 'host', 'protocol', 'headersSent', 'reusedSocket', 'destroyed', 'aborted', 'finished']
        .map((k) => k + '=' + req[k]).join(' '), 'socket=' + req.socket);
      console.log('init', noPort(JSON.stringify(Object.entries(req.getHeaders()))), req.getRawHeaderNames().join(), req.getHeaderNames().join());
      console.log('set', e(() => req.setHeader('Content-Type', 'text/plain') === req), '|', e(() => req.setHeader('bad name', 'x')), '|',
        e(() => req.setHeader('x-u', undefined)), '|', e(() => req.setHeader('x-c', 'a\\nb')), '|', e(() => req.setHeader('', 'x')));
      console.log('get', e(() => req.getHeader('CONTENT-TYPE')), '|', e(() => req.getHeader(5)), '|', JSON.stringify(req.getHeader('x-arr')), typeof req.getHeader('x-num'), req.getHeader('nope'));
      console.log('has', req.hasHeader('Content-type'), req.hasHeader('nope'), '|', e(() => req.hasHeader(5)));
      console.log('append', e(() => req.appendHeader('x-arr', 'c') === req), JSON.stringify(req.getHeader('x-arr')),
        e(() => req.appendHeader('X-New', ['p', 'q']) === req), JSON.stringify(req.getHeader('x-new')));
      console.log('remove', e(() => req.removeHeader('X-NEW')), req.hasHeader('x-new'), '|', e(() => req.removeHeader(5)));
      console.log('getHeaders proto', Object.getPrototypeOf(req.getHeaders()) === null);
      console.log('setHeaders', e(() => req.setHeaders(new Headers({ 'x-h': '1' })) === req), e(() => req.setHeaders(new Map([['x-m', ['1', '2']]])) === req),
        '|', e(() => req.setHeaders({ a: 1 })), '|', JSON.stringify(req.getHeader('x-m')));
      console.log('before write', req.headersSent);
      req.write('abc');
      console.log('after write', req.headersSent, '|', e(() => req.setHeader('x-late', 'b')), '|', e(() => req.removeHeader('x-num')), '|',
        e(() => req.appendHeader('x-late', 'b')), '|', e(() => req.setHeaders(new Map())), '|', req.getHeader('x-num'), req.hasHeader('x-late'));
      req.end();
      console.log('server saw', await roundTrip(req));

      const flushed = http.request({ port, path: '/f', headers: { HOST: 'example.test' } });
      console.log('own host', JSON.stringify(flushed.getHeaders()), flushed.getRawHeaderNames().join());
      flushed.setHeader('Host', 'localhost:' + port);
      console.log('flushHeaders', e(() => flushed.flushHeaders()), flushed.headersSent, e(() => flushed.setHeader('x-late', '1')));
      flushed.end();
      console.log('flushed server saw', await roundTrip(flushed));

      const noHost = http.request({ port, path: '/n', setHost: false });
      console.log('setHost:false', noHost.getHeader('host'), noHost.getHeaderNames().length);
      noHost.destroy();
      noHost.on('error', () => {});

      const six = http.request('http://[::1]:' + port + '/six?q=1');
      console.log('ipv6', six.host, noPort(six.getHeader('host')), six.path, six.protocol);
      six.on('error', () => {});
      six.destroy();

      console.log('method token', e(() => http.request({ port, method: 'bad method' })));
      server.close();
    });
  `,
};

export default c;
