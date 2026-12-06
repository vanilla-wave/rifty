// The `?preset=<id>&autorun=1` deep-link: a shareable launch URL that boots
// straight into a preset, and the seam the perf harness drives to measure
// cold-start + npm-install (docs/backlog/perf/cold-start-and-install-benchmark).
// The <id> is validated against the preset registry at apply time, not here.
//
// `&lock=<path>` (ADR-0586; e2e gate lanes): a from-scratch preset's first
// `npm install` replays that package-lock.json instead of resolving live. Same
// origin only — a path with one leading `/`, fetched from the page origin
// (no-store). A refused path, failed fetch, a lock the Workbench rejects, or an
// instant preset is a visible error and the starter does not open; never a cold
// install instead. Once it opens, `preset`/`autorun`/`lock` leave the URL: the
// lock fed the first install only, so a reload reopens the scratch instead of
// reseeding it. Without `lock=` nothing changes.
export interface PresetDeepLink {
  /** Preset id requested in the URL, or undefined if none/empty. */
  presetId: string | undefined;
  /** Run the preset's boot lines automatically (only meaningful with a preset). */
  autorun: boolean;
  /** Raw `lock=` value (only with a preset); checked by `fetchPresetLock`. */
  lock?: string;
}

export function parsePresetDeepLink(search: string): PresetDeepLink {
  const params = new URLSearchParams(search);
  const raw = params.get('preset');
  const presetId = raw !== null && raw.length > 0 ? raw : undefined;
  const autorun = presetId !== undefined && isTruthy(params.get('autorun'));
  const lock = presetId === undefined ? null : params.get('lock');
  return lock === null ? { presetId, autorun } : { presetId, autorun, lock };
}

function isTruthy(value: string | null): boolean {
  return value === '1' || value === 'true';
}

/** `href` without the deep-link params. */
export function withoutPresetDeepLink(href: string): string {
  const url = new URL(href);
  for (const key of ['preset', 'autorun', 'lock']) url.searchParams.delete(key);
  return url.href;
}

/** `lock=` resolved on `origin`; throws unless it is a path that stays there. */
export function presetLockUrl(lock: string, origin: string): string {
  const refused = (): never => {
    throw new Error(
      `lock= must be a same-origin path starting with one "/": ${JSON.stringify(lock)}`,
    );
  };
  if (!/^\/(?![/\\])/u.test(lock)) refused();
  const url = new URL(lock, origin);
  if (url.origin !== origin) refused();
  return url.href;
}

/**
 * The lock text at `lock=`; throws, naming `lock=` and the URL, on a refused path,
 * a redirect (it could leave the origin), a network error, a non-200 or a body that
 * is not JSON (the deploy's SPA fallback answers index.html). Shape: Workbench's.
 */
export async function fetchPresetLock(
  lock: string,
  page: { readonly origin: string },
  doFetch: typeof fetch,
): Promise<string> {
  const url = presetLockUrl(lock, page.origin);
  const failed = (detail: string): never => {
    throw new Error(`lock=${lock} (${url}) ${detail}`);
  };
  let response: Response;
  try {
    response = await doFetch(url, { cache: 'no-store', redirect: 'error' });
  } catch (error) {
    return failed(`could not be fetched: ${String(error)}`);
  }
  if (response.status !== 200) failed(`answered HTTP ${response.status}`);
  const text = await response.text();
  try {
    JSON.parse(text);
  } catch {
    failed('is not an npm package-lock: not JSON');
  }
  return text;
}
