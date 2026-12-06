// Git history over the API: main's first-parent chain (when each commit reached main) and
// "does run B's tree carry run A's diff" — the second clause of goal I2.
import { IncompleteDataError } from './github.mjs';

/**
 * @typedef {import('./source.mjs').Commit & { lo: string, hi: string | null }} MainCommit
 *   reached main within [lo, hi]; lo = hi when recorded; hi null = not before now
 * @typedef {{ chain: MainCommit[], tipBefore(t: string, exclude?: string): string | null, mergeShas: Set<string> }} Main
 */

/**
 * Main's first-parent chain back to the last commit that surely reached main before `since`
 * (inclusive), oldest first. A recorded arrival — PR merged_at (`hints`), else the SHA's first
 * push run on main (every push to main starts one), never later than its child's — is exact.
 * Without one (a commit pushed under its child, `[skip ci]`, a deleted run) only bounds are known:
 * not before its commit date (a date never trails its push), not after its child's arrival.
 * @param {import('./source.mjs').Source} source
 * @param {string} since ISO
 * @param {Map<string, string>} hints merge sha → merged_at of a PR into main
 * @returns {Promise<Main>}
 */
export async function loadMain(source, since, hints) {
  const { head, commits } = await source.mainCommits(since);
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  /** @type {MainCommit[]} */
  const chain = [];
  /** @type {string | null} */
  let child = null;
  /** @type {string | undefined} */
  let sha = head;
  while (sha) {
    const c = bySha.get(sha) ?? (await source.commit(sha));
    if (!c) throw new IncompleteDataError(`main commit ${sha} missing from the API`);
    const own =
      hints.get(c.sha) ??
      (await source.runsForSha(c.sha))
        .filter((r) => r.event === 'push' && r.head_branch === 'main')
        .map((r) => r.created_at)
        .sort()[0] ??
      null;
    const hi = own !== null && (child === null || own < child) ? own : child;
    const lo = own !== null ? /** @type {string} */ (hi) : hi !== null && hi < c.date ? hi : c.date;
    chain.push({ ...c, lo, hi });
    if (hi !== null && hi < since) break;
    child = hi;
    sha = c.parents[0];
  }
  chain.reverse();
  return {
    chain,
    mergeShas: new Set(chain.map((c) => c.sha)),
    // the main tip at t; null when a commit's arrival bounds straddle t (which tip is unknown)
    tipBefore(t, exclude) {
      let tip = null;
      for (const c of chain) {
        if (c.sha === exclude) continue;
        if (c.hi !== null && c.hi < t) tip = c.sha;
        else if (c.lo < t) return null;
      }
      return tip;
    },
  };
}

/**
 * @param {import('./source.mjs').Source} source
 * @param {Main} main
 */
export function ancestry(source, main) {
  /** @type {Map<string, Promise<boolean | null>>} */
  const memo = new Map();
  /**
   * True when `other`'s tree holds none of `run`'s own commits (those reachable from its head and
   * not from main's tip when the run was created): merge-base(other, head) is an ancestor of
   * that tip. null = the API no longer has a commit (force-pushed away): undecidable.
   * @param {{ head_sha: string, created_at: string, event: string }} run
   * @param {string} other head sha of the other run
   */
  function lacksDiff(run, other) {
    const base = main.tipBefore(run.created_at, run.event === 'push' ? run.head_sha : undefined);
    const key = `${run.head_sha}|${base}|${other}`;
    let p = memo.get(key);
    if (!p) {
      p = (async () => {
        if (base === null) return null;
        const mb = await source.compare(run.head_sha, other);
        if (!mb) return null;
        if (mb.merge_base === base) return true;
        const up = await source.compare(mb.merge_base, base);
        if (!up) return null;
        return up.status === 'ahead' || up.status === 'identical';
      })();
      memo.set(key, p);
    }
    return p;
  }
  return { lacksDiff };
}
