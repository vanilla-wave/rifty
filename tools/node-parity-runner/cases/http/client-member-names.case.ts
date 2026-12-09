/**
 * Every public member name of the client `ClientRequest` and `IncomingMessage`
 * (own + prototype chain, no `_` names) as Node has them, so a member rifty
 * lacks reds here instead of reading `undefined`. Names not delivered yet, and
 * rifty's own internals that show, are declared below with their backlog owner.
 */
import type { ParityCase } from '../../src/types.ts';

/** Names Node has that rifty does not deliver yet, or rifty's own that show; owner per group. */
const DECLARED = {
  req: [
    // net/http-objects-stream-lifecycle: the Writable/Stream members.
    ...['closed', 'cork', 'errored', 'pipe', 'uncork', 'writable', 'writableCorked'],
    ...['writableHighWaterMark', 'writableLength', 'writableNeedDrain', 'writableObjectMode'],
    // net/http-client-members: the http members.
    ...['addTrailers', 'agent', 'chunkedEncoding', 'insecureHTTPParser', 'joinDuplicateHeaders'],
    ...['maxHeaderSize', 'maxHeadersCount', 'maxRequestsOnConnectionReached', 'onSocket'],
    ...['outputSize', 'parser', 'sendDate', 'socketPath', 'strictContentLength'],
    ...['upgradeOrConnect', 'useChunkedEncodingByDefault'],
  ],
  res: [
    // runtime-js/stream-core-node-sources: the hand-written Readable's missing members…
    ...['closed', 'compose', 'errored', 'isPaused', 'readableAborted', 'readableBuffer'],
    ...['readableDidRead', 'readableFlowing', 'unshift'],
    // …and its internals under public names.
    ...['applyEncoding', 'emitBuffered', 'encodingState', 'endScheduled', 'finishIfDone', 'flow'],
    ...['maybeRead', 'pipeCleanups', 'readMoreScheduled', 'readableScheduled', 'requestEnd'],
    ...['scheduleFlow', 'scheduleReadMore', 'scheduleReadable', 'startFlowing'],
    // net/http-client-members: the http members.
    ...['client', 'joinDuplicateHeaders', 'signal'],
  ],
};

const c: ParityCase = {
  kind: 'http',
  code: `
    const http = require('node:http');
    const declared = ${JSON.stringify(DECLARED)};
    const names = (o, skip) => {
      const s = new Set();
      for (let p = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p))
        for (const k of Object.getOwnPropertyNames(p)) if (!k.startsWith('_') && !skip.includes(k)) s.add(k);
      return [...s].sort().join(' ');
    };
    const server = http.createServer((req, res) => res.end('ok'));
    server.listen(0, () => {
      const req = http.get({ port: server.address().port }, (res) => {
        console.log('res: ' + names(res, declared.res));
        res.resume();
        res.on('end', () => server.close());
      });
      console.log('req: ' + names(req, declared.req));
    });
  `,
};

export default c;
