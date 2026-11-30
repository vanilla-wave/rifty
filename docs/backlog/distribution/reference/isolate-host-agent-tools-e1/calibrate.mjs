#!/usr/bin/env node
// Checks the fault limits of trials.mjs hold on this machine: under `timeout` every run (an empty
// one too) is killed; under `fs` a deck (also a compressed one) gets stateRefused; `none` keeps it.
//   node calibrate.mjs <template.tar.gz>
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FAULTS } from './trials.mjs';

const { createSandbox, registerTemplate } = await import(
  fileURLToPath(new URL('../../../../../packages/isolate-host/dist/index.js', import.meta.url))
);
const template = await registerTemplate(readFileSync(process.argv[2]));
const deck = (compression) => `const P = require('pptxgenjs'); const p = new P();
p.addSlide().addText('Quarterly report', { x: 1, y: 1, w: 8, h: 1 });
p.addSlide().addTable([['Region', 'Revenue'], ['North', '120'], ['South', '95']], { x: 1, y: 1, w: 6 });
p.writeFile({ fileName: 'out.pptx', compression: ${compression} }).then((n) => console.log('wrote', n));`;
const scripts = { empty: '', deck: deck(false), compressed: deck(true) };

for (const [fault, limits] of Object.entries(FAULTS)) {
  for (const [name, source] of Object.entries(scripts)) {
    for (let i = 0; i < (fault === 'timeout' ? 5 : 2); i++) {
      const sandbox = await createSandbox({
        template,
        ...(limits.maxFsBytes ? { maxFsBytes: limits.maxFsBytes } : {}),
      });
      await sandbox.writeFile('main.js', source);
      const t = performance.now();
      const r = await sandbox.exec(
        'main.js',
        limits.timeoutMs ? { timeoutMs: limits.timeoutMs } : {},
      );
      const ms = Math.round(performance.now() - t);
      const out = (await sandbox.list()).find((e) => e.name === 'out.pptx');
      console.log(
        JSON.stringify({
          fault,
          name,
          ms,
          exitCode: r.exitCode,
          termination: r.termination,
          stateRefused: r.stateRefused,
          stdout: r.stdout.trim(),
          outPptx: out?.size ?? null,
        }),
      );
      await sandbox.destroy();
    }
  }
}
