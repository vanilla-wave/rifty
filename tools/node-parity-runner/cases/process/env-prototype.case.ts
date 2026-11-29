/**
 * `process.env`'s prototype chain as Node v24.16.0's (PR #482 review round 2, S1): an object whose
 * own `constructor` is an anonymous function, over `Object.prototype`, so `console.log(process.env)`
 * prints `{ FOO: 'bar' }` (not `[Object: null prototype] …`) and `hasOwnProperty` is inherited.
 * `node-cli-eval`: the guest's `process` is rifty's (the `cjs` kind runs it beside the host Node's).
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';
import { envPrototype } from './env-prototype-program.ts';

const invocations: readonly NodeCliEvalInvocation[] = [
  { label: 'env-prototype', nodeArgv: ['-e', envPrototype.code] },
];

const c: ParityCase = {
  kind: 'node-cli-eval',
  code: '',
  cwd: '/',
  expectedPhysicalWorkers: invocations.length,
  nodeCliEval: { sequential: invocations },
};

export default c;
