// Node v24.16.0's test/common/index.mjs, narrowed to ./index.js's subset.
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const common = require('./index.js');

const { expectsError, invalidArgTypeHelper, mustCall, mustCallAtLeast, mustNotCall } = common;

export { expectsError, invalidArgTypeHelper, mustCall, mustCallAtLeast, mustNotCall };
