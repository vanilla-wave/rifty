/**
 * A directory read inside a spawned child (the child's fs wire): `code` and `syscall`, without a
 * signal, aborted in the tick of the call, and the promise form. Workbench: `node-file-parity`
 * `fs-signal-child-directory`; SDK: `no-coi-child-processes.spec.ts` (Service Worker, real children).
 */
export const signalChildDirectory = `const fs = require('node:fs');
fs.mkdirSync('d', { recursive: true });
const show = (e) => (e ? e.code + ' ' + e.syscall : 'ok');
fs.readFile('d', (e) => {
  const ac = new AbortController();
  fs.readFile('d', { signal: ac.signal }, (e2) => {
    fs.promises.readFile('d').then(() => 'ok', show).then((p) => console.log('child: ' + show(e) + ' | aborted ' + show(e2) + ' | promise ' + p));
  });
  ac.abort();
});
`;
