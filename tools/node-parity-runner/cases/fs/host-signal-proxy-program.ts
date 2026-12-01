/**
 * A `Proxy` over a real `AbortSignal` as `signal`: reading its `aborted` goes through the Proxy. Node
 * (its JS `AbortSignal`), the in-process runner and the isolate (Node's classes): it works. Browser
 * hosts (the host's native `AbortSignal`, brand-checked getter): `TypeError: Illegal invocation`
 * (promise: rejects; callback: thrown at the call's abort check) —
 * main never read `aborted`, so this is new with fs `signal` (declared, backlog
 * runtime-js/host-abort-signal-proxy-brand-check; pinned on Workbench and SDK).
 */
import type { ParityCase } from '../../src/types.ts';

export const hostSignalProxy: ParityCase = {
  code: `const fs = require('node:fs');
const label = (e) => (e ? e.name + ': ' + e.message : 'ok');
const proxied = () => new Proxy(new AbortController().signal, {});
(async () => {
  fs.writeFileSync('f.txt', 'old');
  const w = await fs.promises.writeFile('f.txt', 'new', { signal: proxied() }).then(() => null, (e) => e);
  console.log('promises.writeFile ' + label(w) + ' ' + JSON.stringify(fs.readFileSync('f.txt', 'utf8')));
  const r = await new Promise((resolve) => fs.readFile('f.txt', { signal: proxied(), encoding: 'utf8' }, (e, v) => resolve(e ? label(e) : 'ok ' + JSON.stringify(v))));
  console.log('readFile ' + r);
})();
`,
};

export const hostSignalProxyNode = 'promises.writeFile ok "new"\nreadFile ok "new"\n';
