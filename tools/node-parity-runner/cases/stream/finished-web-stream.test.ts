/**
 * Declared gap (compat streams.md `finished`/`pipeline` over a web stream ❌): live Node answers the
 * program; rifty refuses each call loudly. A fix turns the rifty pin red: then it becomes a case.
 */
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import program from './finished-web-stream.ts';

const NODE = `chunk x
readable read cb 1 ["undef"]
readable closed cb 1 ["undef"]
readable errored cb 1 ["Error:bad"]
readable cancelled cb 1 ["undef"]
writable closed cb 1 ["undef"]
writable aborted cb 1 ["Error:gone"]
transform chunk t
transform readable cb 1 ["undef"]
transform writable cb 1 ["undef"]
promise undefined
promise rejected perr
`;

const refused = (label: string): string =>
  `${label} throws undefined Not implemented: stream.finished.webStream\n`;
const RIFTY = `${refused('readable read')}chunk x
${['readable closed', 'readable errored', 'readable cancelled', 'writable closed', 'writable aborted', 'transform readable', 'transform writable'].map(refused).join('')}transform chunk t
promise rejected Not implemented: stream.finished.webStream
promise rejected Not implemented: stream.finished.webStream
`;

describe('stream.finished over a web stream (backlog runtime-js/stream-web-streams-in-finished-pipeline)', () => {
  it('Node finishes every state', { timeout: 60_000 }, async () => {
    expect(await runInNode(program)).toBe(NODE);
  });
  it('rifty refuses every call with NotImplementedError', { timeout: 60_000 }, async () => {
    expect(await runInRifty(program)).toBe(RIFTY);
  });
});
