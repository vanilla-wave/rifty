/**
 * Matrix cells where rifty's answer differs from Node's and the difference is
 * declared (compat `http.md`, backlog), keyed by cell id. Each names why and
 * the one difference: `rifty(node, id)` turns Node's log into the log rifty
 * must give; anything else is red.
 */

import { LATE } from './client-teardown-matrix.ts';

export interface Declared {
  readonly why: string;
  readonly rifty: (node: string, id: string) => string;
}

const LISTENERS = ['RS', 'Rs', 'rS', 'rs'] as const;

function cells(
  route: string,
  stage: string,
  action: string,
  closes: readonly string[],
  bodies: readonly string[] = [''],
): string[] {
  return LISTENERS.flatMap((l) =>
    closes.flatMap((c) => bodies.map((b) => `${route}/${stage}/${action}/${l}/${c}${b}`)),
  );
}

/** Node's log with `pipeline-cb` moved to just before `at(rest, cb)`: `rest` without it, `cb` its index in Node's. */
function cbBefore(
  at: (rest: string[], cb: number) => number,
): (node: string, id: string) => string {
  return events((list) => {
    const cb = list.findIndex((e) => e.startsWith('pipeline-cb'));
    const rest = list.filter((_, i) => i !== cb);
    rest.splice(at(rest, cb), 0, list[cb] as string);
    return rest;
  });
}
const CLOSES = ['w:close', 'res:close'];

/** A log `<events> | <state>` (a late row: events only): `edit` changes the events; `state`, if given, replaces the state. */
function events(
  edit: (list: string[], id: string) => string[],
  state?: string,
): (node: string, id: string) => string {
  return (node, id) => {
    const bar = node.lastIndexOf(' | ');
    if (bar < 0) return edit(node.split(', '), id).join(', ');
    return `${edit(node.slice(0, bar).split(', '), id).join(', ')} | ${state ?? node.slice(bar + 3)}`;
  };
}

const PIPELINE_WHY =
  '`stream.pipeline` calls back at the first error or at the end; Node after every stream closed (backlog runtime-js/stream-core-node-sources)';
/** `w` fails its first write: the callback at once. */
const PIPELINE_ORDER: Declared = {
  why: PIPELINE_WHY,
  rifty: cbBefore((list) => list.indexOf('ACT') + 1),
};
/** `w` fails 30 ms in: the callback at its error, before `w` closes. */
const PIPELINE_LATE_FAIL: Declared = {
  why: PIPELINE_WHY,
  rifty: cbBefore((list) => list.indexOf('w:close')),
};
/** `w` takes every chunk: the callback at the end or at the response's error (inside its emit), before the closes. */
const PIPELINE_OK: Declared = {
  why: PIPELINE_WHY,
  rifty: cbBefore((rest, cb) => {
    let i = cb;
    while (i > 0 && CLOSES.includes(rest[i - 1] as string)) i--;
    // The response's error reaches the pipeline before a listener added after it (the cell's END one).
    if (rest[i - 1]?.startsWith('UNCAUGHT res:error')) i--;
    return i;
  }),
};
const POOLED_SOCKET: Declared = {
  why: "a socket freed to the keep-alive pool never closes: the host fetch pools the connection out of sight (Node: the pooled socket's 'close' when the server ends it, or when the agent's idle timeout — the server's Keep-Alive hint less 1 s, else 5 s — destroys it)",
  rifty: events((list) => list.filter((e) => e !== 'socket:close')),
};
const FRESH_SOCKET: Declared = {
  why: 'a keep-alive request gets a socket that still connects: the host fetch pools connections out of sight, so no freed socket object is handed on (Node: the pooled, connected socket — `reusedSocket` true, the request written at once, `writableFinished` by the next tick; backlog net/http-client-socket-reuse)',
  rifty: events((list) => {
    const at = list.findIndex((e) => e.startsWith('act-end-cb'));
    const rest = list.filter((_, i) => i !== at);
    rest.splice(rest.indexOf('req:finish') + 1, 0, 'act-end-cb');
    return rest;
  }),
};
const POOLED_UNREAD: Declared = {
  why: "a response nobody reads: the host fetch has its whole body and takes the connection back to its pool; the server closing it is not seen (Node: the socket stays the response's and closes)",
  rifty: events(
    (list) => list.slice(0, list.indexOf('ACT') + 1),
    'req.destroyed=false res.destroyed=false',
  ),
};
/** {@link POOLED_UNREAD}'s late row: the request is still open at `END`, whose destroy runs as Node's cell `unread/req.destroy()` (its pooled close: {@link POOLED_SOCKET}). */
const POOLED_UNREAD_LATE: Declared = {
  why: POOLED_UNREAD.why,
  rifty: (node) => [node, 'res:end', 'req:close', 'socket:free', 'res:close'].join(', '),
};
const LOST_AFTER_RESPONSE: Declared = {
  why: "the connection lost after the response ended, the request body still open: the host fetch reports nothing, the request finishes and is freed (Node: the socket closes, no 'finish')",
  rifty: events((list) =>
    list.flatMap((e) =>
      e === 'req:close'
        ? ['req:finish', 'req:end-cb', 'req:close']
        : e === 'socket:close'
          ? ['socket:free']
          : [e],
    ),
  ),
};
const BODY_IN_HEADER_READ: Declared = {
  why: "the request or response destroyed in the 'response' listener: Node's parser completes a body that came in the same read as the head before the destroy takes effect ('end', the socket freed); the host fetch delivers the body after 'response', so it is aborted (backlog net/http-client-body-in-header-read)",
  rifty: events((list, id) => {
    if (list.includes('res:aborted')) return list.filter((e) => e !== 'res:end');
    const resError = id.split('/')[3]?.[1] === 'S';
    return [
      ...list.slice(0, list.indexOf('res:end')),
      'res:aborted',
      'req:close',
      'socket:close',
      ...(resError ? ['res:error ECONNRESET:aborted'] : []),
      'res:close',
    ];
  }),
};
const END_AFTER_DESTROY: Declared = {
  why: "a destroyed response whose body is buffered: Node's Readable still emits 'end' while its `_destroy` is pending (the request's destroy resumed it); rifty's hand-written Readable does not (backlog runtime-js/stream-core-node-sources)",
  rifty: events((list) => list.filter((e) => e !== 'res:end')),
};

function declare(ids: string[], declared: Declared): [string, Declared][] {
  return ids.map((id) => [id, declared]);
}

export const DECLARED: ReadonlyMap<string, Declared> = new Map<string, Declared>([
  ...declare(cells('egress', 'mid-body', 'pipeline', ['keep-alive', 'close']), PIPELINE_ORDER),
  ...declare(cells('loopback', 'mid-body', 'pipeline', ['keep-alive', 'close']), PIPELINE_ORDER),
  ...(['egress', 'loopback'] as const).flatMap((route) => [
    ...(['at-response', 'mid-body'] as const).flatMap((stage) =>
      declare(
        cells(route, stage, 'pipeline→late-fail', ['keep-alive', 'close']),
        PIPELINE_LATE_FAIL,
      ),
    ),
    ...declare(cells(route, 'at-response', 'pipeline→ok', ['keep-alive', 'close']), PIPELINE_OK),
    ...declare(
      cells(route, 'mid-body', 'pipeline→ok', ['keep-alive', 'close']).map((id) => id + LATE),
      PIPELINE_OK,
    ),
    // The cells right after a keep-alive cell: in Node they take its freed socket.
    ...declare(cells(route, 'socket-tick', 'req.end(cb)', ['keep-alive'], ['/body']), FRESH_SOCKET),
    ...declare(cells(route, 'socket-tick', 'req.end(cb)', ['close']), FRESH_SOCKET),
  ]),
  ...declare(
    cells('egress', 'pre-socket', 'server-close', ['keep-alive'], ['', '/body']),
    POOLED_SOCKET,
  ),
  ...declare(cells('egress', 'unread', 'server-close', ['keep-alive']), POOLED_UNREAD),
  ...declare(
    cells('egress', 'unread', 'server-close', ['keep-alive']).map((id) => id + LATE),
    POOLED_UNREAD_LATE,
  ),
  ...declare(cells('egress', 'early', 'server-close', ['keep-alive']), LOST_AFTER_RESPONSE),
  ...declare(cells('egress', 'at-response', 'server-close', ['keep-alive']), POOLED_SOCKET),
  ...declare(cells('egress', 'after-both', 'server-close', ['keep-alive']), POOLED_SOCKET),
  ...['req.destroy()', 'req.destroy(err)', 'req.abort()', 'signal', 'req.destroy()+res.destroy()']
    .flatMap((action) => cells('egress', 'at-response', action, ['keep-alive', 'close']))
    .map((id): [string, Declared] => [id, BODY_IN_HEADER_READ]),
  ...declare(
    cells('loopback', 'at-response', 'req.destroy()+res.destroy()', ['keep-alive', 'close']),
    END_AFTER_DESTROY,
  ),
  ...(['egress', 'loopback'] as const).flatMap((route) =>
    declare(
      cells(route, 'unread', 'req.destroy()+res.destroy()', ['keep-alive']),
      END_AFTER_DESTROY,
    ),
  ),
]);
