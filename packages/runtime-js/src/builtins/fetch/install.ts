import { HOST_FETCH, NODE_NETWORK_FETCH, type NodeNetworkFetch } from '@riftydev/io';
import { Buffer } from '../buffer.ts';
import { ensureRuntimeJsBuiltinsRegistered, loadBuiltin } from '../index.ts';
import { publicNodeProcess } from '../process-public.ts';
import createFetchClasses, { type FetchClasses } from './generated/classes.js';
import { createGuestFetch, createNodeNetworkFetch } from './network.ts';
import { installFetchPlatformBindings } from './platform.ts';

const installed = Symbol.for('rifty.fetch.installed');
interface FetchTarget {
  fetch?: typeof fetch;
}

function nodeFetchClasses(): FetchClasses {
  ensureRuntimeJsBuiltinsRegistered();
  return createFetchClasses(
    (id) => {
      const builtin = loadBuiltin(id);
      if (builtin == null) throw new Error(`Fetch requires builtin ${id}`);
      return builtin;
    },
    // Bootstrap may precede the seeded child process; never pin the fallback in the registry.
    publicNodeProcess(),
    Buffer,
    installFetchPlatformBindings(),
  );
}

/** The `node:http` egress `installNodeFetch` puts at `NODE_NETWORK_FETCH`, for a realm that mirrors it (the parity runner's in-realm cases). */
export function createNodeNetworkTransport(nativeFetch: typeof fetch): NodeNetworkFetch {
  return createNodeNetworkFetch(nodeFetchClasses(), nativeFetch);
}

/** Install before guest entry; no network builtin registration is needed. */
export function installNodeFetch(target: FetchTarget = globalThis): void {
  if (Object.hasOwn(target, installed) || typeof target.fetch !== 'function') return;
  const realm = globalThis as typeof globalThis & { [HOST_FETCH]?: typeof fetch };
  const nativeFetch =
    target === globalThis
      ? (realm[HOST_FETCH] ?? target.fetch.bind(target))
      : target.fetch.bind(target);
  if (target === globalThis && !Object.hasOwn(realm, HOST_FETCH))
    Object.defineProperty(realm, HOST_FETCH, { value: nativeFetch });
  const classes = nodeFetchClasses();
  Object.assign(target, {
    Request: classes.Request,
    Response: classes.Response,
    Headers: classes.Headers,
    FormData: classes.FormData,
    fetch: createGuestFetch(classes, nativeFetch),
  });
  if (target === globalThis)
    Object.defineProperty(globalThis, NODE_NETWORK_FETCH, {
      value: createNodeNetworkFetch(classes, nativeFetch),
    });
  Object.defineProperty(target, installed, { value: true });
}
