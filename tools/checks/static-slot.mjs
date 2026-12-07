/**
 * Machine-wide bound on concurrent static stages (`pnpm pr:check`, pre-push). Incident
 * 2026-12-06 (traps static-stage-swap): 4 pushes at once ran ~76 tsc, filled RAM + swap and froze
 * every worktree for an hour. Here K pushes degrade to waiting: at most `slotCount()` stages run.
 *
 * Slot = Linux abstract Unix socket `\0<prefix>-<i>` listened on by the stage's own process: the
 * kernel frees it when that process exits or dies (SIGKILL too) and it leaves no file, so a dead
 * holder never blocks. A holder answers a connection with `{pid, cwd}`: a waiter names who it
 * waits for. Waiters poll every POLL_MS; not FIFO.
 *
 * Known limits: a worktree on a main without this file takes no slot and is not counted (holds
 * once branches carry it); a process in another network namespace (container, net-isolated
 * sandbox) sees other slots never; lanes of a SIGKILLed holder outlive its slot until they end
 * (≤ one stage). No bound where abstract sockets are absent (not Linux) or listen fails other
 * than EADDRINUSE: the stage runs unbounded and says so; a check is never skipped.
 */
import { connect, createServer } from 'node:net';
import { availableParallelism, totalmem } from 'node:os';

const GIB = 2 ** 30;
/**
 * Measured 2026-12-07 (20 cpus, Node 24, quiet machine): static stage peak RSS 6.6 GiB with
 * typecheck at TSC_CONCURRENCY and PARALLEL.static = 4 (11.8 GiB under `pnpm -r --parallel`).
 */
export const STAGE_PEAK_GIB = 6.6;
/** tsc processes one stage runs at once (root `typecheck`); STAGE_PEAK_GIB holds only at this cap. */
export const TSC_CONCURRENCY = 8;
/**
 * Cores one stage keeps busy on average, user + sys CPU-s over wall, at TSC_CONCURRENCY
 * (2026-12-07, 20 cpus, /usr/bin/time): 527 / 43.7 s = 12.1, 453 / 36.5 s = 12.4. Stages per
 * machine round over it, not floor: K=4 on 20 cpus took 158.5 s at N=1, 140.1 s at N=2 (floor
 * would give 1); one machine measured, the rounding rule elsewhere is a guess.
 */
export const STAGE_CORES = 12;
/**
 * Left to everything else. K=4 at N=3 (3 × STAGE_PEAK = 19.8 GiB on 27.4) still dropped
 * MemAvailable to 5.6 GiB and grew swap 0.45 GiB (2026-12-07), so 6 was too little: 8.
 */
export const RESERVE_GIB = 8;
/** Every branch's stages listen on this name: a change splits old and new branches' counts. */
export const SLOT_PREFIX = 'rifty-pr-check-static';
const POLL_MS = 1000;
const NOTE_EVERY_MS = 30_000;

/**
 * Stages that fit beside the reserve and that the cores run side by side: a stage over either
 * term only stretches every holder. 28 GiB / 20 cpus → 2; CI 16 GiB / 4 cpus → 1.
 */
export function slotCount(total = totalmem(), cpus = availableParallelism()) {
  const byMemory = Math.floor((total / GIB - RESERVE_GIB) / STAGE_PEAK_GIB);
  const byCpu = Math.round(cpus / STAGE_CORES);
  return Math.max(1, Math.min(byMemory, byCpu));
}

/** @param {string} name @returns {Promise<import('node:net').Server | null>} null: held */
function tryListen(name) {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      // A waiter that left before the answer: EPIPE here must not kill the holder mid-stage.
      socket.on('error', () => {});
      socket.end(`${JSON.stringify({ pid: process.pid, cwd: process.cwd() })}\n`);
    });
    server.once('error', (/** @type {NodeJS.ErrnoException} */ err) =>
      err.code === 'EADDRINUSE' ? resolve(null) : reject(err),
    );
    server.listen(`\0${name}`, () => resolve(server));
  });
}

/** The first free slot, listened on; null when all are held. @param {string} prefix @param {number} count */
async function takeFree(prefix, count) {
  for (let i = 0; i < count; i++) {
    const server = await tryListen(`${prefix}-${i}`);
    if (server) return { server, i };
  }
  return null;
}

/** Who holds slot `name`; null when it is free or did not answer in 2 s. @param {string} name */
function holder(name) {
  return new Promise((/** @type {(h: string | null) => void} */ resolve) => {
    let data = '';
    const socket = connect(`\0${name}`);
    socket.setTimeout(2000, () => socket.destroy());
    socket.on('data', (d) => {
      data += d;
    });
    socket.on('error', () => resolve(null));
    socket.on('close', () => {
      try {
        const { pid, cwd } = JSON.parse(data);
        resolve(`pid ${pid} in ${cwd}`);
      } catch {
        resolve(null);
      }
    });
  });
}

/**
 * Take one of `count` slots, waiting while all are held.
 * @param {{ prefix?: string, count?: number, pollMs?: number, platform?: string, log?: (line: string) => void }} [opts]
 * @returns {Promise<{ release: () => void, bounded: boolean, waitedMs: number }>}
 */
export async function acquireSlot({
  prefix = SLOT_PREFIX,
  count = slotCount(),
  pollMs = POLL_MS,
  platform = process.platform,
  log = console.log,
} = {}) {
  const unbounded = (/** @type {string} */ why) => {
    log(`pr:check: no machine-wide stage bound (${why}); running unbounded`);
    return { release() {}, bounded: false, waitedMs: 0 };
  };
  if (platform !== 'linux') return unbounded(`abstract sockets need Linux, this is ${platform}`);
  const started = Date.now();
  let noteAt = 0;
  for (;;) {
    let taken;
    try {
      taken = await takeFree(prefix, count);
    } catch (err) {
      return unbounded(`listen: ${/** @type {NodeJS.ErrnoException} */ (err).code ?? err}`);
    }
    if (taken) {
      const { server, i } = taken;
      server.unref();
      const waitedMs = Date.now() - started;
      if (noteAt > 0)
        log(`pr:check: took stage slot ${i + 1}/${count} after ${(waitedMs / 1000).toFixed(0)}s`);
      return { release: () => server.close(), bounded: true, waitedMs };
    }
    const waited = Date.now() - started;
    if (waited >= noteAt) {
      const held = await Promise.all(
        Array.from({ length: count }, (_, i) => holder(`${prefix}-${i}`)),
      );
      log(
        `pr:check: all ${count} static-stage slots on this machine are held${noteAt > 0 ? ` (waiting ${(waited / 1000).toFixed(0)}s)` : ''}; waiting for one: ${held.map((h) => h ?? 'free or no answer').join('; ')}`,
      );
      noteAt = waited + NOTE_EVERY_MS;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
