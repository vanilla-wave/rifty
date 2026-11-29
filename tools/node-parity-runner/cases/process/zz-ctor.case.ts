import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';
const invocations: readonly NodeCliEvalInvocation[] = [{ label: 'x', nodeArgv: ['-e', "const fs = require('fs');\nfs.writeFileSync('ctor-names.txt', 'x');\nconst r = fs.createReadStream('ctor-names.txt');\nconst w = fs.createWriteStream('ctor-names-out.txt');\nconsole.log(r.constructor.name, w.constructor.name, process.stdout.constructor.name, process.stdin.constructor.name);\nr.destroy();\nw.destroy();\n"] }];
const c: ParityCase = { kind: 'node-cli-eval', code: '', cwd: '/', expectedPhysicalWorkers: 1, nodeCliEval: { sequential: invocations } };
export default c;
