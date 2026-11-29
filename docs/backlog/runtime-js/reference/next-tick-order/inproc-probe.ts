// Throwaway: rifty side only of one generated parity case (gen-parity-probes.mjs), stdout on one line.
// usage: pnpm exec tsx inproc-probe.ts <case file>
import { pathToFileURL } from 'node:url';
import { runInRifty } from '../../../../../tools/node-parity-runner/src/run-in-rifty.ts';
import type { ParityCase } from '../../../../../tools/node-parity-runner/src/types.ts';
const file = process.argv[2] ?? '';
const c = ((await import(pathToFileURL(file).href)) as { default: ParityCase }).default;
let out = await runInRifty(c);
if (process.env.RAW) console.error(out);
if (c.kind === 'node-cli-eval')
  out = (JSON.parse(out) as { stdout: string; code: number }[])
    .map((r) => `${r.stdout.trim()} [exit ${r.code}]`)
    .join('');
process.stdout.write(`${out.trim().split('\n').join(',')}\n`);
process.exit(0);
