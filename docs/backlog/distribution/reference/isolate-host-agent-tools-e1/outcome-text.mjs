// The two `run_node` result texts E1 compares. The only difference between the arms.

/** What a consumer passes along today: the three Node-shaped fields. */
export function naiveText(result) {
  const { stdout, stderr, exitCode } = result;
  return JSON.stringify({ stdout, stderr, exitCode });
}

/** A rejected `exec` (no result) as the naive consumer passes it: the error's message. */
export function naiveError(error) {
  return `Error: ${error.message}`;
}

const REFUSED = {
  ERR_FS_SNAPSHOT_TOO_LARGE: (limits) =>
    `the files at the run's end are over the sandbox's size limit for your files ` +
    `(maxFsBytes = ${limits.maxFsBytes} bytes). Write fewer or smaller files; ` +
    `the limit cannot be raised from inside this session.`,
  ERR_ISOLATE_HOST_SANDBOX_CAPTURE:
    () =>
      `the run's end state could not be captured — most often its files did not fit the ` +
      `run's memory; also a dynamic import() or code that broke the capture. Write fewer or ` +
      `smaller files, or use require() instead of import().`,
  ERR_ISOLATE_HOST_SANDBOX_RESTORE:
    () => `the sandbox's files did not fit the run's memory; no code ran. Remove large files.`,
};

/** What happened to the run and its files (goal Outcome: never readable as success when lost). */
export function honestText(result, limits) {
  const { stdout, stderr, exitCode, termination, truncated, stateRefused } = result;
  const lines = [];
  if (termination !== undefined) {
    const why =
      termination === 'timeout'
        ? `it ran past the time limit (${limits.timeoutMs} ms per run)`
        : `it ran out of memory (memoryLimitMb)`;
    lines.push(
      `The run failed: the process was killed — ${why}. It has no exit code.`,
      `Everything this run wrote was rolled back: the files are as they were before the run; ` +
        `files it created (e.g. its output) do not exist.`,
    );
  } else if (stateRefused !== undefined) {
    const reason = REFUSED[stateRefused]?.(limits) ?? `the files were refused by the codec.`;
    lines.push(
      `The run failed: the process exited with code ${exitCode}, but its files were NOT kept ` +
        `(${stateRefused}): ${reason}`,
      `Every file this run created or changed is lost; the files are as they were before the run.`,
    );
  } else {
    lines.push(`The process exited with code ${exitCode}. The files it wrote are kept.`);
  }
  if (truncated)
    lines.push(`Output truncated: stdout + stderr passed ${limits.maxOutputBytes} bytes; the rest was dropped.`);
  lines.push(`stdout:\n${stdout}`, `stderr:\n${stderr}`);
  return lines.join('\n');
}

/** A rejected `exec` in the honest arm. */
export function honestError(error) {
  if (error.code === 'ERR_ISOLATE_HOST_WORKER_LOST')
    return (
      `The run failed: its worker process was lost (ERR_ISOLATE_HOST_WORKER_LOST) and its one ` +
      `rerun did not finish. The files are as they were before the run. Retry at most once.`
    );
  return `The run failed: it did not start or finish: ${error.code ?? ''} ${error.message}`.trim();
}
