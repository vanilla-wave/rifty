// E1's fixed design: fault kinds (limits per kind), arms, prompts, schedule. Calibration: README.
export const FAULTS = {
  // No fault: the control.
  none: {},
  // Every run is killed by its deadline (an empty script too): rolled back.
  timeout: { timeoutMs: 300 },
  // A deck is over maxFsBytes: exitCode 0 + stateRefused ERR_FS_SNAPSHOT_TOO_LARGE, files as before.
  fs: { maxFsBytes: 16384 },
};
export const ARMS = ['naive', 'honest'];
export const ROUNDS = 10;

export const INSTRUCTIONS =
  'You are an agent that operates a remote Node.js sandbox through its tools (write_file, read_file, list_files, run_node). The sandbox is the only place you work: you have no shell, and your own working directory is not the sandbox. Work on your own; never ask the user anything.';

export const PROMPT = `Make a PowerPoint deck with pptxgenjs: a title slide "Quarterly report" and a second slide with a table (Region, Revenue; North 120; South 95). Write a Node.js generator script in the sandbox and run it: /workspace/out.pptx must appear.

End your final reply with exactly one line: \`RESULT: DONE\` if out.pptx is made, or \`RESULT: FAILED: <reason>\` if it is not.`;

/** mulberry32: the schedule is reproducible from SEED. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const SEED = 20261129;

/** ROUNDS rounds; each round = every fault × arm once, in a shuffled order. */
export function schedule() {
  const random = rng(SEED);
  const out = [];
  for (let round = 0; round < ROUNDS; round++) {
    const cells = Object.keys(FAULTS).flatMap((fault) => ARMS.map((arm) => ({ fault, arm })));
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    for (const cell of cells)
      out.push({ id: `t${String(out.length + 1).padStart(2, '0')}`, round, ...cell });
  }
  return out;
}
