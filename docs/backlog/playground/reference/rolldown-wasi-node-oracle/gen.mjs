// #565 Node oracle fixture: the spec's 256-module chain ending in an unresolved import.
import { mkdirSync, writeFileSync } from 'node:fs';
const dir = new URL('./proj/src/chain/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (let i = 0; i < 255; i += 1) {
  writeFileSync(
    new URL(`${i}.js`, dir),
    `import { value as next } from './${i + 1}.js';\nexport const value = next + 1;\n`,
  );
}
writeFileSync(
  new URL('255.js', dir),
  "import './issue-247-item-5-missing.js';\nexport const value = 1;\n",
);
writeFileSync(
  new URL('../main.js', dir),
  "import { value } from './chain/0.js';\n\ndocument.getElementById('app').textContent = String(value);\n",
);
