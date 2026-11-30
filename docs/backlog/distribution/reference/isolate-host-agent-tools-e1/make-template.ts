// The four-library template artifact (pptxgenjs, pdf-lib, docx, exceljs) exactly as the isolate-host
// tests make it (`packages/isolate-host/tests/template-artifact.ts`: loopback registry, no network).
// From packages/isolate-host: ../../node_modules/.bin/tsx <this> <out.tar.gz>
import { writeFileSync } from 'node:fs';
import {
  closeRegistry,
  libraryArtifact,
} from '../../../../../packages/isolate-host/tests/template-artifact.ts';

const artifact = await libraryArtifact('gzip', 'frozen');
writeFileSync(process.argv[2], artifact.archive);
console.log(artifact.snapshotId, artifact.archive.byteLength);
await closeRegistry();
