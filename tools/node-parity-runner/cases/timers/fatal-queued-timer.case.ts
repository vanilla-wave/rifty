/**
 * A timer due in the same turn as a timer whose callback ends the process (Node's `listOnTimeout`:
 * the fatal, or an `exit()`, ends it inside that callback) never runs; with an `uncaughtException`
 * listener that returns, it runs. Two timers of one duration created in one turn run in creation
 * order (host FIFO), so no timer distance orders them. Rows print to stdout only, or end with a
 * stderr report and print nothing (frames: `types.ts` cross-pipe rule, #629). A thread realm:
 * `worker_threads/fatal-queued-timer.case.ts`.
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const OUT = "const out=s=>process.stdout.write(s+'\\n');";
const THROW = "setTimeout(()=>{throw new Error('a')},1);";
const QUEUED = "setTimeout(()=>out('queued'),1)";

function row(label: string, source: string, fatal = false): NodeCliEvalInvocation {
  return {
    label,
    nodeArgv: ['-e', `${OUT}${source}`],
    ...(fatal ? { evalErrorStderr: true } : {}),
  };
}

const invocations: readonly NodeCliEvalInvocation[] = [
  row('no-listener', `${THROW}${QUEUED}`, true),
  row('queued-exit-zero', `${THROW}setTimeout(()=>process.exit(0),1)`, true),
  row('queued-unref', `${THROW}${QUEUED}.unref()`, true),
  row('queued-interval', `${THROW}const i=setInterval(()=>{out('iv');clearInterval(i)},1)`, true),
  row(
    'queued-immediate',
    `setTimeout(()=>{setImmediate(()=>out('imm'));throw new Error('a')},1);${QUEUED}`,
    true,
  ),
  row('listener', `process.on('uncaughtException',e=>out('ue:'+e.message));${THROW}${QUEUED}`),
  // An `exit()` that does not happen (its `'exit'` listener throws, a listener takes the error):
  // the process lives on, the queued timer runs and a natural exit emits `'exit'` again.
  row(
    'exit-listener-throws',
    `process.on('uncaughtException',e=>out('ue:'+e.message));let n=0;process.on('exit',c=>{out('exit:'+c);if(!n++)throw new Error('x')});setTimeout(()=>process.exit(0),1);${QUEUED}`,
  ),
  // The same `exit()` caught by the caller; a thrown Proxy: Node reads no descriptor of it.
  row(
    'exit-listener-throws-caught',
    `let n=0;process.on('exit',c=>{out('exit:'+c);if(!n++)throw new Error('x')});setTimeout(()=>{try{process.exit(0)}catch(e){out('caught:'+e.message)}},1);${QUEUED}`,
  ),
  row(
    'exit-listener-throws-proxy',
    `process.on('uncaughtException',()=>out('ue'));let n=0;process.on('exit',()=>{if(!n++)throw new Proxy({},{getOwnPropertyDescriptor(){out('descriptor')}})});setTimeout(()=>process.exit(0),1);${QUEUED}`,
  ),
  row(
    'listener-exit',
    `process.on('uncaughtException',()=>{out('ue');process.exit(3)});${THROW}${QUEUED}`,
  ),
];

const c: ParityCase = {
  kind: 'node-cli-eval',
  code: '',
  cwd: '/',
  expectedPhysicalWorkers: invocations.length,
  nodeCliEval: { sequential: invocations },
};

export default c;
