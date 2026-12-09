import type { ParityCase } from '../../src/types.ts';
import { corpusFiles } from './esm-import-binding-corpus-files.ts';
import { CORPUS } from './esm-import-binding-corpus.ts';

/** The import-binding corpus (`esm-import-binding-corpus.ts`) by `require(esm)` from CommonJS. */
const { files, cjsEntry } = corpusFiles(CORPUS);
const c: ParityCase = { kind: 'cjs', setup: { files }, code: cjsEntry };

export default c;
