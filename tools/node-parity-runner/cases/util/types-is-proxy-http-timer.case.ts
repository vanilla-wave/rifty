import { npmTreeFiles } from '../../src/npm-tree-files.ts';
import type { ParityCase } from '../../src/types.ts';

/**
 * got 11's timer path: original `@szmarczak/http-timer` 4.0.6 (`fixtures/npm/http-timer`)
 * calls `util.types.isProxy(socket)` in `onSocket` (from `request.socket` or the `'socket'`
 * event), then hooks `'lookup'` and `defer-to-connect`; a Proxy socket returns early (nock's
 * case). Threw before isProxy answered. The socket is a `Duplex` (what `net.Socket` is):
 * `net.connect` is ❌ in rifty and its unconnected `net.Socket` is not Node's (backlog
 * `net/net-socket-not-a-duplex`), neither is what this row guards.
 */
const c: ParityCase = {
  setup: { files: npmTreeFiles(new URL('../../fixtures/npm/http-timer/', import.meta.url), 'v4') },
  code: `
    const timer = require('@szmarczak/http-timer');
    const { EventEmitter } = require('events');
    const { Duplex } = require('stream');

    const run = (label, viaEvent, wrap) => {
      const socket = new Duplex({ read() {}, write(_c, _e, cb) { cb(); } });
      const seen = wrap(socket);
      const request = new EventEmitter();
      if (!viaEvent) request.socket = seen;
      try {
        const timings = timer(request);
        if (viaEvent) request.emit('socket', seen);
        console.log(label, typeof timings.socket, typeof timings.connect, typeof timings.lookup, socket.listenerCount('lookup'));
      } catch (e) {
        console.log(label, 'threw', e.name, e.message);
      }
    };
    run('request.socket:', false, (s) => s);
    run('socket event:', true, (s) => s);
    run('request.socket Proxy:', false, (s) => new Proxy(s, {}));
    run('socket event Proxy:', true, (s) => new Proxy(s, {}));
  `,
  expected: [
    'request.socket: number number number 0',
    'socket event: number number number 0',
    'request.socket Proxy: number undefined undefined 0',
    'socket event Proxy: number undefined undefined 0',
    '',
  ].join('\n'),
};

export default c;
