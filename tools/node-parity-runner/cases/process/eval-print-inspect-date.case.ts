import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const sequential: readonly NodeCliEvalInvocation[] = [
  { label: 'invalid', nodeArgv: ['-p', 'new Date(NaN)'] },
  { label: 'keyed', nodeArgv: ['-p', 'Object.assign(new Date(0), { k: 1 })'] },
  {
    label: 'subclass',
    nodeArgv: [
      '-p',
      "class D extends Date {}; ({ v: Object.assign(new D(NaN), { [Symbol('s')]: 1 }) })",
    ],
  },
  { label: 'no-slot', nodeArgv: ['-p', 'Object.create(Date.prototype)'] },
];

const c: ParityCase = {
  kind: 'node-cli-eval',
  code: '',
  cwd: '/',
  expectedPhysicalWorkers: sequential.length,
  nodeCliEval: { sequential },
};

export default c;
