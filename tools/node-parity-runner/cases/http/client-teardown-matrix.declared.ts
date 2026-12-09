/**
 * Matrix cells where rifty's answer differs from Node's and the difference is
 * declared (compat `http.md`, backlog), keyed by cell id. Each names why and
 * the one difference: `rifty(node, id)` turns Node's log into the log rifty
 * must give; anything else is red.
 */

export interface Declared {
  readonly why: string;
  readonly rifty: (node: string, id: string) => string;
}

const LISTENERS = ['RS', 'Rs', 'rS', 'rs'] as const;

function cells(route: string, stage: string, action: string, closes: readonly string[]): string[] {
  return LISTENERS.flatMap((l) => closes.map((c) => `${route}/${stage}/${action}/${l}/${c}`));
}

/** A log `<events> | <state>`: `edit` changes the events; `state`, if given, replaces the state. */
function events(
  edit: (list: string[], id: string) => string[],
  state?: string,
): (node: string, id: string) => string {
  return (node, id) => {
    const bar = node.lastIndexOf(' | ');
    return `${edit(node.slice(0, bar).split(', '), id).join(', ')} | ${state ?? node.slice(bar + 3)}`;
  };
}

const PIPELINE_ORDER: Declared = {
  why: '`stream.pipeline` calls back at the first error; Node after every stream closed (backlog runtime-js/stream-core-node-sources)',
  rifty: events((list) => {
    const cb = list.filter((e) => e.startsWith('pipeline-cb'));
    const rest = list.filter((e) => !e.startsWith('pipeline-cb'));
    rest.splice(rest.indexOf('ACT') + 1, 0, ...cb);
    return rest;
  }),
};
const POOLED_SOCKET: Declared = {
  why: "a socket freed to the keep-alive pool never closes: the host fetch pools the connection out of sight (Node: the pooled socket's 'close' when the server ends it, or when the agent's idle timeout — the server's Keep-Alive hint less 1 s, else 5 s — destroys it)",
  rifty: events((list) => list.filter((e) => e !== 'socket:close')),
};
const POOLED_UNREAD: Declared = {
  why: "a response nobody reads: the host fetch has its whole body and takes the connection back to its pool; the server closing it is not seen, and the next request (here the `/kill` itself, no 'error' listener) gets it (Node: the socket stays the response's and closes)",
  rifty: events(
    (list) => [...list.slice(0, list.indexOf('ACT') + 1), 'UNCAUGHT ECONNRESET:socket hang up'],
    'req.destroyed=false res.destroyed=false',
  ),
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

/**
 * A program's errors and late events after its cells were read (`ORPHAN after <id>` rows). The
 * program's cleanup calls `http.globalAgent.destroy()`: Node closes every pooled and in-use socket
 * there; rifty exports no `http.globalAgent` (backlog net/http-module-export-list) and keeps no
 * pool, so those late closes do not come. Nothing else may differ.
 */
export const ORPHAN_LATE: Declared = {
  why: "the cleanup's `http.globalAgent.destroy()` closes Node's pooled and in-use sockets; rifty has no `http.globalAgent` (backlog net/http-module-export-list) and no pool",
  rifty: (node) => {
    if (node === '(none)') return node;
    const items = node.split(', ').flatMap((item) => {
      if (!item.startsWith('LATE ')) return [item];
      const at = item.indexOf(': ');
      let list = item.slice(at + 2).split('; ');
      const free = list.indexOf('socket:free');
      if (free !== -1)
        list = [
          ...list.slice(0, free + 1),
          ...list.slice(free + 1).filter((e) => e !== 'socket:close'),
        ];
      else if (list.join() === 'socket:close' || list.join() === 'req:close,socket:close')
        list = [];
      return list.length === 0 ? [] : [`${item.slice(0, at)}: ${list.join('; ')}`];
    });
    return items.join(', ') || '(none)';
  },
};

function declare(ids: string[], declared: Declared): [string, Declared][] {
  return ids.map((id) => [id, declared]);
}

export const DECLARED: ReadonlyMap<string, Declared> = new Map<string, Declared>([
  ...declare(cells('egress', 'mid-body', 'pipeline', ['keep-alive', 'close']), PIPELINE_ORDER),
  ...declare(cells('loopback', 'mid-body', 'pipeline', ['keep-alive', 'close']), PIPELINE_ORDER),
  ...declare(cells('egress', 'pre-socket', 'server-close', ['keep-alive']), POOLED_SOCKET),
  ...declare(cells('egress', 'unread', 'server-close', ['keep-alive']), POOLED_UNREAD),
  ...declare(cells('egress', 'early', 'server-close', ['keep-alive']), LOST_AFTER_RESPONSE),
  ...declare(cells('egress', 'at-response', 'server-close', ['keep-alive']), POOLED_SOCKET),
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
