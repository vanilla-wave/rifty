/** Same Cs dispatch assumptions on the blocking Chromium 108 and 148 workers. */
export function abortSignalEngineFacts(R: symbol) {
  const o1: string[] = [];
  const s1 = new AbortController().signal;
  s1.addEventListener('x', () => o1.push('plain'));
  s1.addEventListener('x', () => o1.push('capture'), { capture: true });
  s1.dispatchEvent(new Event('x'));
  const o2: string[] = [];
  const s2 = new AbortController().signal;
  s2.addEventListener('x', () => o2.push('capture'), { capture: true });
  s2.addEventListener('x', () => o2.push('plain'));
  s2.dispatchEvent(new Event('x'));
  const atTargetRegistrationOrder =
    o1.join(',') === 'plain,capture' && o2.join(',') === 'capture,plain';

  const sf = new AbortController().signal;
  let calls = 0;
  sf.addEventListener('x', (e) => {
    calls++;
    e.stopImmediatePropagation();
  });
  const ev = new Event('x');
  sf.dispatchEvent(ev);
  const afterFirst = ev.cancelBubble as boolean;
  ev.cancelBubble = false;
  const afterClear = ev.cancelBubble as boolean;
  sf.dispatchEvent(ev);
  const stopFlagPersistsOnNonDom = afterFirst === true && afterClear === true && calls === 1;

  const sp = new AbortController().signal;
  const seenSp: string[] = [];
  sp.addEventListener('x', (e) => {
    seenSp.push('L1');
    e.stopPropagation();
  });
  sp.addEventListener('x', () => seenSp.push('L2'));
  sp.dispatchEvent(new Event('x'));
  const stopPropagationDoesNotStopSameTarget = seenSp.join(',') === 'L1,L2';

  const seenErr: string[] = [];
  const onErr = (e: ErrorEvent) => {
    e.preventDefault();
    seenErr.push((e.error as Error | undefined)?.message ?? e.message);
  };
  addEventListener('error', onErr);
  const acErr = new AbortController();
  acErr.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
  acErr.signal.addEventListener(
    'abort',
    () => {
      throw new Error('rescued-boom');
    },
    { [R]: true, once: true } as AddEventListenerOptions,
  );
  acErr.abort();
  removeEventListener('error', onErr);
  const reportErrorRoutesRescuedThrow =
    typeof globalThis.reportError === 'function' && seenErr.join(',') === 'rescued-boom';

  return {
    atTargetRegistrationOrder,
    stopFlagPersistsOnNonDom,
    stopPropagationDoesNotStopSameTarget,
    reportErrorRoutesRescuedThrow,
  };
}
