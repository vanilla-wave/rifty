/**
 * ADR-0445 / I3: `node -e` / `-p` eval children honour the same `exit()` /
 * `exitCode` / `'exit'` contract as program children, including the print
 * before the natural `'exit'` and an `exit()` scheduled inside `'exit'`.
 */
import type { NodeCliEvalInvocation, ParityCase } from '../../src/types.ts';

const EXIT_ROW =
  "process.on('exit',c=>process.stdout.write('exit '+c+' '+process.exitCode+'\\n'));";

function evalRow(label: string, source: string, option: '-e' | '-p' = '-e'): NodeCliEvalInvocation {
  return { label, nodeArgv: [option, `${EXIT_ROW}${source}`] };
}

const invocations: readonly NodeCliEvalInvocation[] = [
  evalRow('natural', "process.stdout.write('body '+typeof process.exitCode+'\\n')"),
  evalRow('exit-no-arg', 'process.exitCode=3;process.exit()'),
  evalRow('exit-startup-error', 'if(process.exitCode==null)process.exitCode=1;process.exit()'),
  evalRow('exit-undefined-arg', 'process.exitCode=3;process.exit(undefined)'),
  evalRow('exit-reentrant', "process.on('exit',()=>process.exit(2));process.exit(1)"),
  evalRow(
    'exit-listener-reassign',
    "process.on('exit',()=>{process.exitCode=5});setTimeout(()=>process.stdout.write('late\\n'),5)",
  ),
  evalRow(
    'exit-listener-timer',
    "process.on('exit',()=>setTimeout(()=>{process.stdout.write('timer-in-exit\\n');process.exit(9)},0))",
  ),
  evalRow('print-before-exit', "setTimeout(()=>process.stdout.write('timer\\n'),5);42", '-p'),
  evalRow(
    'nexttick-handler',
    "process.on('uncaughtException',(e,o)=>process.stdout.write('caught '+e.message+' '+o+'\\n'));process.nextTick(()=>{throw new Error('tick')});setTimeout(()=>process.stdout.write('after\\n'),20)",
  ),
  // Node queues no nextTick once exiting (`_exiting`); a non-function is refused first.
  evalRow(
    'nexttick-in-exit-natural',
    "process.on('exit',()=>process.nextTick(()=>{process.stdout.write('tick\\n');process.exitCode=4}))",
  ),
  evalRow(
    'nexttick-in-exit-explicit',
    "process.on('exit',()=>process.nextTick(()=>process.stdout.write('tick\\n')));process.exit(3)",
  ),
  // `_exiting` reads and coerces as Node's. A tick it re-enables when cleared is queued, as in
  // Node, but races the kernel child's end, its output mostly lost
  // (runtime-js/kernel-child-exit-listener-queued-output-lost); the isolate host runs it as Node
  // (corpus exit-listener-clears-exiting-flag-natural).
  evalRow(
    'exiting-flag',
    "process.stdout.write(String(process._exiting)+'\\n');process.on('exit',()=>{process.stdout.write(String(process._exiting)+'\\n');process._exiting=0;process.stdout.write(String(process._exiting)+'\\n')})",
  ),
  // `exit()` never returns (Node `reallyExit`): what was written before it arrives, nothing after it
  // runs — no `finally`/`catch`, no queued microtask, `await` continuation or `-p` reorder.
  // Its exit row writes stderr: frames are the parent's read order of two pipes, and a stdout write
  // after the switch to stderr can be read with the first one (#629: Node read `o`, `exit 3 3`, `e`).
  // Stdout first, then only stderr, is the order Node's parent reads unstalled and stalled.
  {
    label: 'exit-delivers',
    nodeArgv: [
      '-e',
      "process.on('exit',c=>process.stderr.write('exit '+c+' '+process.exitCode+'\\n'));process.stdout.write('o\\n');process.stderr.write('e\\n');process.exit(3)",
    ],
  },
  evalRow('exit-finally', "try{process.exit(4)}finally{process.stdout.write('finally\\n')}"),
  evalRow(
    'exit-catch',
    "try{process.exit(5)}catch(e){process.stdout.write('caught\\n')}process.stdout.write('after\\n')",
  ),
  evalRow(
    'exit-queued-microtasks',
    "Promise.resolve().then(()=>process.stdout.write('p\\n'));queueMicrotask(()=>process.stdout.write('q\\n'));process.exit(0)",
  ),
  evalRow(
    'exit-in-timer-await',
    "setTimeout(()=>{(async()=>{await null;process.stdout.write('a\\n')})();process.exit(6)},0)",
  ),
  evalRow(
    'print-exit-in-timer',
    "setTimeout(()=>{Promise.resolve().then(()=>process.stdout.write('p\\n'));process.exit(0)},0);42",
    '-p',
  ),
  evalRow(
    'nexttick-non-function',
    "try{process.nextTick(5)}catch(e){process.stdout.write(e.code+' '+e.message+'\\n')}",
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
