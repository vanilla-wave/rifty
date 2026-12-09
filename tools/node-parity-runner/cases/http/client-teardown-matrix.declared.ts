/**
 * Matrix cells where rifty's answer differs from Node's and the difference is
 * declared (compat `http.md`, backlog), keyed by cell id; the value names why.
 */

const LISTENERS = ['RS', 'Rs', 'rS', 'rs'] as const;

function cells(route: string, stage: string, action: string, closes: readonly string[]): string[] {
  return LISTENERS.flatMap((l) => closes.map((c) => `${route}/${stage}/${action}/${l}/${c}`));
}

const PIPELINE_ORDER =
  '`stream.pipeline` calls back at the first error; Node after every stream closed (backlog runtime-js/stream-pipeline-finished-callback-args)';
const POOLED_SOCKET =
  "a socket freed to the keep-alive pool never closes: the host fetch pools the connection out of sight (Node: the pooled socket's 'close' when the server ends it)";
const POOLED_UNREAD =
  "a response nobody reads: the host fetch has its whole body and takes the connection back to its pool; the server closing it is not seen, and the next request may get it (Node: the socket stays the response's and closes)";
const LOST_AFTER_RESPONSE =
  "the connection lost after the response ended, the request body still open: the host fetch reports nothing, the request finishes and is freed (Node: the socket closes, no 'finish')";

export const DECLARED: ReadonlyMap<string, string> = new Map<string, string>([
  ...cells('egress', 'mid-body', 'pipeline', ['keep-alive', 'close']).map(
    (id): [string, string] => [id, PIPELINE_ORDER],
  ),
  ...cells('loopback', 'mid-body', 'pipeline', ['keep-alive', 'close']).map(
    (id): [string, string] => [id, PIPELINE_ORDER],
  ),
  ...cells('egress', 'pre-socket', 'server-close', ['keep-alive']).map((id): [string, string] => [
    id,
    POOLED_SOCKET,
  ]),
  ...cells('egress', 'unread', 'server-close', ['keep-alive']).map((id): [string, string] => [
    id,
    POOLED_UNREAD,
  ]),
  ...cells('egress', 'early', 'server-close', ['keep-alive']).map((id): [string, string] => [
    id,
    LOST_AFTER_RESPONSE,
  ]),
]);
