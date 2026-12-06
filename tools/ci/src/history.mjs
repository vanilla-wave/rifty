// Git history over the API: main's first-parent chain (when each commit reached main) and
// "does run B's tree carry run A's diff" — the second clause of goal I2.
import { IncompleteDataError } from './github.mjs';

/**
 * @typedef {import('./source.mjs').Commit & { reached: string | null }} MainCommit reached null = unknown
 * @typedef {{ chain: MainCommit[], tipBefore(t: string, exclude?: string): string | null, mergeShas: Set<string> }} Main
 */

/**
 * Main's first-parent chain back to the last commit that reached main before `since`
 * (inclusive), oldest first. Reached = a recorded arrival (`hints`: PR merged_at; else the first
 * push run on main for the SHA — every push to main starts one), never later than its child's; a
 * commit with neither arrived with its child (one push). Commit dates are not arrivals: a direct
 * push keeps its local date, so a head with neither (`[skip ci]`, a deleted run) has an unknown
 * arrival (null), and so do the commits that inherit it. The walk stops only at a known arrival.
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
    const reached = own !== null ? (child !== null && child < own ? child : own) : child;
    chain.push({ ...c, reached });
    if (reached !== null && reached < since) break;
    child = reached;
    sha = c.parents[0];
  }
  chain.reverse();
  return {
    chain,
    mergeShas: new Set(chain.map((c) => c.sha)),
    tipBefore(t, exclude) {
      let tip = null;
      for (const c of chain)
        if (c.reached !== null && c.reached < t && c.sha !== exclude) tip = c.sha;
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
