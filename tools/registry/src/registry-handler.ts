/**
 * `/npm-registry/*` handler for the dev/preview servers (ADR-0584).
 * replay: serve recorded bytes only; a miss is a loud 410 + miss log, never live.
 * record: ask the live registry, keep 2xx/4xx answers (tarballs checked against
 *         the packument's `dist.integrity`), journal them.
 * live:   ask the live registry, keep nothing.
 */
import { appendFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  KEPT_HEADERS,
  type SnapshotEntry,
  SnapshotError,
  type SnapshotManifest,
  appendJournal,
  getBlob,
  putBlob,
  requestKey,
} from './snapshot-store.ts';
import { verifyTarball } from './tarball-integrity.ts';

export type RegistryMode = 'replay' | 'record' | 'live';

export interface RegistryHandlerOptions {
  readonly mode: RegistryMode;
  /** replay: the committed manifest. */
  readonly manifest?: SnapshotManifest;
  readonly blobDir: string;
  /** record/live: registry origin, from config (D-004). */
  readonly upstream?: string;
  /** record: where `pnpm registry:record` collects this process's answers. */
  readonly journalDir?: string;
  /** replay: every miss appends one JSON line here; the run's teardown fails on any. */
  readonly missLog?: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
}

export const RECORD_COMMAND =
  'pnpm registry:record -- <the lane command that made the request>, then pnpm registry:pack && pnpm registry:upload';

export type RegistryHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

function send(
  res: ServerResponse,
  method: string,
  status: number,
  headers: Readonly<Record<string, string>>,
  body: Uint8Array,
): void {
  res.statusCode = status;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader('content-length', String(body.byteLength));
  res.end(method === 'HEAD' ? undefined : body);
}

function fail(res: ServerResponse, status: number, message: string): void {
  console.error(`[rifty-registry] ${message}`);
  res.statusCode = status;
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.setHeader('x-rifty-registry', 'miss');
  res.end(`${message}\n`);
}

export function createRegistryHandler(options: RegistryHandlerOptions): RegistryHandler {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  /** Every refusal is loud; in replay it is also a miss the run's teardown fails on. */
  const refuse = (res: ServerResponse, key: string, status: number, message: string) => {
    if (options.mode === 'replay' && options.missLog !== undefined) {
      appendFileSync(options.missLog, `${JSON.stringify({ key, message })}\n`);
    }
    fail(res, status, message);
  };
  const packuments = new Map<string, Promise<unknown>>();
  const loadPackument = (packumentPath: string) => {
    let loaded = packuments.get(packumentPath);
    if (loaded === undefined) {
      loaded = (async () => {
        const response = await doFetch(new URL(packumentPath.slice(1), options.upstream));
        if (!response.ok) throw new Error(`packument ${packumentPath}: ${response.status}`);
        return (await response.json()) as unknown;
      })();
      packuments.set(packumentPath, loaded);
      loaded.catch(() => packuments.delete(packumentPath));
    }
    return loaded;
  };

  const replay = async (req: IncomingMessage, res: ServerResponse, key: string) => {
    const entry = options.manifest?.entries[key];
    let message: string;
    if (entry === undefined) {
      message = `registry replay miss: ${key} is not in the snapshot. Record it: ${RECORD_COMMAND}`;
    } else {
      try {
        const body = getBlob(options.blobDir, key, entry);
        return send(res, req.method ?? 'GET', entry.status, entry.headers, body);
      } catch (error) {
        if (!(error instanceof SnapshotError)) throw error;
        message = `${error.message}. Restore the store or re-record: ${RECORD_COMMAND}`;
      }
    }
    refuse(res, key, 410, message);
  };

  const upstreamFetch = async (req: IncomingMessage, path: string) => {
    if (options.upstream === undefined) throw new Error('registry upstream not configured');
    const headers: Record<string, string> = {};
    if (typeof req.headers.accept === 'string') headers.accept = req.headers.accept;
    return doFetch(new URL(path.replace(/^\//, ''), options.upstream), {
      headers,
      redirect: 'manual',
    });
  };

  const forward = async (
    req: IncomingMessage,
    res: ServerResponse,
    key: string,
    path: string,
    record: boolean,
  ) => {
    const response = await upstreamFetch(req, path);
    const body = new Uint8Array(await response.arrayBuffer());
    const headers: Record<string, string> = {};
    for (const name of KEPT_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    if (response.status >= 300 && response.status < 400) {
      return fail(
        res,
        502,
        `registry answered ${response.status} for ${key}: redirects are not replayable`,
      );
    }
    // Transient upstream failure: shown to the client as live would (its retry hint too), never kept.
    const keep = record && response.status !== 429 && response.status < 500;
    const retryAfter = response.headers.get('retry-after');
    const served =
      keep || retryAfter === null ? headers : { ...headers, 'retry-after': retryAfter };
    let integrity: string | undefined;
    if (keep && response.status === 200) {
      const verdict = await verifyTarball(path, body, loadPackument);
      if (verdict.kind === 'mismatch') {
        return fail(res, 502, `registry tarball ${key} fails integrity: ${verdict.detail}`);
      }
      if (verdict.kind === 'verified') integrity = verdict.integrity;
    }
    if (keep) {
      if (options.journalDir === undefined) throw new Error('record mode needs a journal dir');
      const sha256 = putBlob(options.blobDir, body);
      const entry: SnapshotEntry = {
        status: response.status,
        headers,
        sha256,
        size: body.byteLength,
        recordedAt: now().toISOString(),
        ...(integrity === undefined ? {} : { integrity }),
      };
      appendJournal(options.journalDir, key, entry);
    }
    send(res, req.method ?? 'GET', response.status, served, body);
  };

  return async (req, res) => {
    const method = req.method ?? 'GET';
    const path = req.url ?? '/';
    const key = requestKey(method, path, req.headers.accept);
    if (method !== 'GET' && method !== 'HEAD') {
      // The registry write/audit API is outside every lane's contract.
      return refuse(
        res,
        key,
        405,
        `registry ${method} ${path} is not a read; no lane may depend on it`,
      );
    }
    try {
      if (options.mode === 'replay') return await replay(req, res, key);
      return await forward(req, res, key, path, options.mode === 'record');
    } catch (error) {
      refuse(res, key, 502, `registry ${options.mode} ${key} failed: ${(error as Error).message}`);
    }
  };
}
