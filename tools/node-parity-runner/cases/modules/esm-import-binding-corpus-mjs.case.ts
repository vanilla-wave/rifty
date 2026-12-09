import type { ParityCase } from '../../src/types.ts';
import { corpusFiles } from './esm-import-binding-corpus-files.ts';
import { CORPUS } from './esm-import-binding-corpus.ts';

/** The import-binding corpus (`esm-import-binding-corpus.ts`) from a `.mjs` entry: its own chunk, the rest by `import()`. */
const { files, mjsEntry, nodeAsMain } = corpusFiles(CORPUS);
const c: ParityCase = { kind: 'esm', setup: { files }, code: mjsEntry, nodeDeclared: nodeAsMain };

export default c;
