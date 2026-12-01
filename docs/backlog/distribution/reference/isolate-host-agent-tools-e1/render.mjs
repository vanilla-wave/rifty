#!/usr/bin/env node
// One trial as readable markdown: node render.mjs <trial dir> > transcript-<arm>.md
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INSTRUCTIONS, PROMPT } from './trials.mjs';

const dir = process.argv[2];
const read = (f) => readFileSync(join(dir, f), 'utf8');
const meta = JSON.parse(read('meta.json'));
const fence = (s) => `~~~~\n${s.replace(/\n$/, '')}\n~~~~\n`;
const out = [
  `# ${meta.id}: fault \`${meta.fault}\`, arm \`${meta.arm}\` (${meta.settings.model}, effort ${meta.settings.model_reasoning_effort})\n`,
  `Full trial, our server's log. «host» lines were not returned to the model.\n`,
  `## Instructions\n\n${fence(INSTRUCTIONS)}`,
  `## Prompt\n\n${fence(PROMPT)}`,
];
let n = 0;
for (const line of read('server.jsonl').split('\n').filter(Boolean)) {
  const e = JSON.parse(line);
  if (e.kind !== 'call') continue;
  out.push(
    `## ${++n}. ${e.name}\n\n${fence(JSON.stringify(e.args, null, 1).replaceAll('\\n', '\n'))}`,
  );
  out.push(`returned${e.isError ? ' (isError)' : ''}:\n\n${fence(e.text)}`);
  const host = { ...e.raw, stdout: undefined, stderr: undefined };
  out.push(
    `host: ${e.raw ? `exec ${JSON.stringify(host)}, ` : ''}out.pptx ${e.truth.outPptx ?? 'absent'}\n`,
  );
}
out.push(`## Final reply\n\n${fence(read('last.txt'))}`);
console.log(out.join('\n'));
