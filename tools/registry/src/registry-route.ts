/**
 * `/npm-registry/*` for dev/preview servers and Node lanes (ADR-0586).
 * live: pass-through to upstream.
 * lock: a tarball a committed lock names comes from the verified lane-start
 *       cache (a native one no consumer installs is refused, never prefetched); a packument or tarball of an allowlisted package passes live;
 *       anything else is a loud 410 logged for the lane reporter.
 */
import { appendFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { type LockTarball, readCached } from './lock-tarballs.ts';
import type { RegistryMode } from './registry-mode.ts';
import { upstreamTarget } from './upstream-target.ts';

export interface RouteOptions {
  readonly mode: RegistryMode;
  /** Registry origin from config (D-004). */
  readonly upstream: string;
  /** lock: tarballs of the committed gate locks, prefetched into `cacheDir`. */
  readonly tarballs?: ReadonlyMap<string, LockTarball>;
  readonly cacheDir?: string;
  /** lock: package names whose metadata and tarballs pass live. */
  readonly allowlist?: ReadonlySet<string>;
  /** lock: one JSON line per refusal, allowlisted live read or upstream failure; the lane reporter reads it. */
  readonly refusalLog?: string;
}

export type RouteEvent = {
  readonly kind:
    | 'metadata'
    | 'tarball'
    | 'method'
    | 'upstream'
    | 'escape'
    | 'malformed'
    | 'allowlisted';
  readonly key: string;
  readonly message: string;
  /** `allowlisted`: the allowlist entry the read passed under (the reporter checks its subjects). */
  readonly name?: string;
  /** Epoch ms when logged: the vitest lane reporter attributes by it. */
  readonly at: number;
};
type Logged = Omit<RouteEvent, 'at'>;

export type RegistryRoute = (req: IncomingMessage, res: ServerResponse) => void;

/** Package name a request path is about: `/@s%2fp`, `/@s/p/-/p-1.tgz` → `@s/p`. */
export function packageOf(path: string): string | undefined {
  const parts = path.split('/').filter((p) => p !== '');
  if (parts.length === 0 || parts[0] === '-') return undefined;
  return parts[0]!.startsWith('@') ? `${parts[0]}/${parts[1] ?? ''}` : parts[0];
}

const isTarball = (path: string) => path.includes('/-/') && path.endsWith('.tgz');
const HOP_BY_HOP = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade']);

export function createRegistryRoute(options: RouteOptions): RegistryRoute {
  const upstream = new URL(options.upstream);
  if (!upstream.pathname.endsWith('/')) {
    throw new TypeError(`registry upstream must end with '/': ${options.upstream}`);
  }
  const log = (event: Logged) => {
    console.error(`[rifty-registry] ${event.message}`);
    if (options.refusalLog !== undefined) {
      appendFileSync(options.refusalLog, `${JSON.stringify({ ...event, at: Date.now() })}\n`);
    }
  };
  const refuse = (res: ServerResponse, event: Logged) => {
    log(event);
    res.statusCode = 410;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.setHeader('x-rifty-registry', `refused-${event.kind}`);
    res.end(`${event.message}\n`);
  };

  /** Same bytes, status and headers as upstream (what Vite's proxy did, changeOrigin). A 3xx is passed on, never followed. */
  const forward = (req: IncomingMessage, res: ServerResponse, target: URL, key: string) => {
    const headers: Record<string, string | string[]> = { host: target.host };
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined && !HOP_BY_HOP.has(name)) headers[name] = value;
    }
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    /** The client went away, or an upstream failure was already answered. */
    let ended = false;
    /** Upstream broke: logged as an outage (not for a client's own abort); a cut body never reads as whole. */
    const failed = (reason: string) => {
      if (ended) return;
      ended = true;
      log({ kind: 'upstream', key, message: `registry upstream failed for ${key}: ${reason}` });
      if (res.headersSent) return void res.destroy();
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`registry upstream failed for ${key}: ${reason}\n`);
    };
    const outgoing = send(target, { method: req.method, headers }, (answer) => {
      const status = answer.statusCode ?? 502;
      // live: only an outage (5xx/429); a 404 there is an answer a test may assert
      if (options.mode === 'lock' ? status >= 400 : status >= 500 || status === 429) {
        log({ kind: 'upstream', key, message: `registry upstream answered ${status} for ${key}` });
      }
      res.writeHead(status, answer.headers);
      answer.on('close', () => {
        if (!answer.complete) failed('connection closed mid-body');
      });
      answer.pipe(res);
    });
    // A client that goes away takes its upstream request with it (as Vite's proxy did).
    res.on('close', () => {
      if (res.writableFinished) return;
      ended = true;
      outgoing.destroy();
    });
    outgoing.on('error', (error) => failed(error.message));
    req.pipe(outgoing);
  };

  /** An allowlisted read: logged, so the reporter can hold it to its entry's subjects. */
  const passLive = (
    req: IncomingMessage,
    res: ServerResponse,
    target: URL,
    key: string,
    name: string,
  ) => {
    log({
      kind: 'allowlisted',
      key,
      name,
      message: `registry lock lane: ${key} passed live (allowlisted ${name})`,
    });
    forward(req, res, target, key);
  };

  const serveLock = (
    req: IncomingMessage,
    res: ServerResponse,
    target: URL,
    path: string,
    key: string,
  ) => {
    const name = packageOf(path);
    if (isTarball(path)) {
      const tarball = options.tarballs?.get(path);
      if (tarball?.native !== undefined) {
        const { cpu, os } = tarball.native;
        return refuse(res, {
          kind: 'tarball',
          key,
          message: `registry lock lane: ${key} is a native binary this lane does not prefetch (cpu: ${JSON.stringify(cpu ?? null)}, os: ${JSON.stringify(os ?? null)}): rifty's installer refuses it and npm on ${process.platform}-${process.arch} skips it (ADR-0586)`,
        });
      }
      if (tarball !== undefined) {
        const bytes = readCached(options.cacheDir ?? '', tarball);
        if (bytes === undefined) {
          return refuse(res, {
            kind: 'tarball',
            key,
            message: `registry lock lane: ${key} is not in the verified lane-start cache (restart the lane)`,
          });
        }
        res.statusCode = 200;
        res.setHeader('content-type', 'application/octet-stream');
        res.setHeader('content-length', String(bytes.byteLength));
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      }
      if (name !== undefined && options.allowlist?.has(name))
        return passLive(req, res, target, key, name);
      return refuse(res, {
        kind: 'tarball',
        key,
        message: `registry lock lane: tarball ${key} is in no committed gate lock. Install from a lock (ADR-0586)`,
      });
    }
    if (name !== undefined && options.allowlist?.has(name))
      return passLive(req, res, target, key, name);
    refuse(res, {
      kind: 'metadata',
      key,
      message: `registry lock lane: metadata request ${key} — a gate lane installs from a committed lock; ${name ?? 'this endpoint'} is not on tools/registry/metadata-allowlist.json (ADR-0586)`,
    });
  };

  return (req, res) => {
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';
    // One parse decides and forwards: the lock-lane verdict reads the target that would be fetched.
    const target = upstreamTarget(url, upstream);
    if (target === undefined) {
      return refuse(res, {
        kind: 'escape',
        key: `${method} ${url}`,
        message: `registry route: ${method} ${url} would leave the upstream ${upstream.href}; refused`,
      });
    }
    let path: string;
    try {
      path = decodeURIComponent(target.pathname.slice(upstream.pathname.length - 1));
    } catch {
      return refuse(res, {
        kind: 'malformed',
        key: `${method} ${url}`,
        message: `registry route: ${method} ${url} has a malformed percent-escape; refused`,
      });
    }
    const key = `${method} ${path}`;
    if (options.mode === 'live') return forward(req, res, target, key);
    if (method !== 'GET' && method !== 'HEAD') {
      return refuse(res, {
        kind: 'method',
        key,
        message: `registry lock lane: ${key} is not a read; no gate lane depends on the registry write/audit API`,
      });
    }
    serveLock(req, res, target, path, key);
  };
}
