// Throwaway (step 0 of the isolate half): a spinning program through the real pool, with neighbours on
// the same worker (SHARD packs them there). One fresh consumer process per scenario. Needs
// `pnpm --dir packages/isolate-host build`. usage: pnpm exec tsx spin-hold-probe.mts REPO <program> <runCode|exec>
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [repo = '', name = '', via = 'runCode'] = process.argv.slice(2);
const { runCode, createSandbox, poolReruns } = await import(
  pathToFileURL(join(repo, 'packages/isolate-host/src/index.ts')).href
);
const SPIN = 'function spin() { process.nextTick(spin); }';
const programs: Record<string, string> = {
  'tick-top': `${SPIN} spin();`,
  'tick-in-job': `${SPIN} Promise.resolve().then(spin);`,
  'tick-after-await': `${SPIN} (async () => { await null; spin(); })();`,
  'tick-in-timer': `${SPIN} setTimeout(spin, 10);`,
  'tick-for-in-job': '(async () => { await null; process.nextTick(() => { for (;;); }); })();',
  microtask: 'function s() { Promise.resolve().then(s); } s();',
  while: 'while (true) {}',
};
const DEADLINE = 2000;
const t0 = performance.now();
const at = () => Math.round(performance.now() - t0);
const show = (r: { stdout: string; exitCode: number | null; termination?: string }) =>
  `stdout=${JSON.stringify(r.stdout.trim())} exit=${r.exitCode}${r.termination ? ` termination=${r.termination}` : ''}`;
const settle = (label: string, p: Promise<{ stdout: string; exitCode: number | null }>) =>
  p.then(
    (r) => console.log(`${label}\tsettled ${at()} ms\t${show(r)}`),
    (e: Error & { code?: string }) =>
      console.log(`${label}\trejected ${at()} ms\t${e.code ?? ''} ${e.message}`),
  );
const neighbour = (n: number) =>
  runCode(`setTimeout(() => console.log('n${n}-ok'), 300)`, { timeoutMs: 10_000 });
let spinner: Promise<{ stdout: string; exitCode: number | null }>;
if (via === 'exec') {
  const sandbox = await createSandbox();
  await sandbox.writeFile('/workspace/main.cjs', programs[name] as string);
  spinner = sandbox.exec('main.cjs', { timeoutMs: DEADLINE });
} else spinner = runCode(programs[name] as string, { timeoutMs: DEADLINE });
const all = [settle(`${name}/${via} spinner`, spinner)];
await new Promise((r) => setTimeout(r, 200));
all.push(settle('neighbour 1 (t=200)', neighbour(1)));
await new Promise((r) => setTimeout(r, 2300 - 200));
all.push(settle('neighbour 2 (t=2300)', neighbour(2)));
await Promise.all(all);
await settle('after (fresh call)', neighbour(3));
console.log(`reruns ${poolReruns()}`);
process.exit(0);
