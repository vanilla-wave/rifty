import { NODE_NETWORK_FETCH, type NodeNetworkFetch } from '../../../packages/io/src/host-fetch.ts';
import { createNodeNetworkTransport } from '../../../packages/runtime-js/src/builtins/fetch/install.ts';

let transport: NodeNetworkFetch | undefined;

/**
 * Mirror the worker's `node:http` egress (`installFetchKeepalive` → `NODE_NETWORK_FETCH`) for one
 * case: its exchange holds the loop as a Node socket handle does; the bare host `fetch` holds nothing.
 */
export function installCaseNetworkTransport(): () => void {
  if (Object.hasOwn(globalThis, NODE_NETWORK_FETCH)) return () => {};
  transport ??= createNodeNetworkTransport(globalThis.fetch.bind(globalThis));
  Object.defineProperty(globalThis, NODE_NETWORK_FETCH, { configurable: true, value: transport });
  return () => Reflect.deleteProperty(globalThis, NODE_NETWORK_FETCH);
}
