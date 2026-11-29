// Probe (goal isolate-host-guest-calls-host-functions): on main, a consumer function passed to exec/runCode — does anything reach it?
const { runCode, createSandbox } = await import(process.argv[2]);
let called = 0;
const hostFunctions = {
  getData: async () => {
    called++;
    return { n: 1 };
  },
};
const guest = String.raw`const tries = ['rifty:host', 'node:rifty', '@riftydev/host']; for (const m of tries) { try { require(m); console.log(m, 'loads'); } catch (e) { console.log(m, '→', e.code || e.message); } } console.log('globals with host/rifty in the name:', Object.getOwnPropertyNames(globalThis).filter((k) => /host|rifty/i.test(k)).join(',') || 'none');`;
const r = await runCode(guest, { hostFunctions });
console.log(
  'runCode({ hostFunctions }):',
  r.exitCode,
  r.stdout.trim().replace(/\n/g, ' | '),
  r.stderr.trim(),
);
const sb = await createSandbox();
await sb.writeFile('/workspace/main.js', new TextEncoder().encode(guest));
const e = await sb.exec('main.js', { hostFunctions }).then(
  (x) => `exit ${x.exitCode}`,
  (err) => `rejects ${err.code} ${err.message}`,
);
console.log('exec({ hostFunctions }):', e, '| consumer function called', called, 'times');
await sb.destroy();
