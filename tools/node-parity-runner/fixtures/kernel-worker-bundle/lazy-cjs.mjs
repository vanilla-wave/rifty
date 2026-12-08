// Built with `KERNEL_BUNDLE_OPTIONS` (its banner): CommonJS reached by a lazy `import()` the build left external
// (`workerData.importSpecifier`), and the same file by `require`.
import { parentPort, workerData } from 'node:worker_threads';

const imported = await import(workerData.importSpecifier).then(
  () => 'imported',
  (error) => error.message,
);
let required;
try {
  required = require(workerData.requirePath).answer;
} catch (error) {
  required = error.message;
}
parentPort.postMessage({ imported, required });
