import { publicNodeProcess } from '../builtins/process-public.ts';
import { riftyProcess } from '../builtins/process.ts';

type Env = typeof riftyProcess.env;

// An invocation may replace process.env. Retained modules must follow that
// replacement until the host restores the shared process for another command.
function binding() {
  let source: { env: Env } = riftyProcess;
  let last = source.env;
  return {
    read() {
      last = source.env;
      return last;
    },
    suspend: () => {
      source = { env: source.env };
    },
    resume: () => {
      source = riftyProcess;
    },
    detach: () => {
      source = { env: last };
    },
  };
}

let invocation: ReturnType<typeof binding> | undefined;
let standalone: ReturnType<typeof binding> | undefined;

/** Workbench brackets its env swap with the existing no-COI invocation scope. */
export function captureInvocationEnvironment(): () => void {
  const previous = invocation ?? standalone;
  previous?.suspend();
  const outer = invocation;
  const own = binding();
  invocation = own;
  return () => {
    own.suspend();
    invocation = outer;
    previous?.resume();
  };
}

export function loaderEnvironment(): () => Env {
  const process = publicNodeProcess() as { env: Env };
  if (process !== riftyProcess) return () => process.env;
  if (invocation) return invocation.read;
  // A standalone loader has no end hook. The next loader starts with a
  // freshly seeded env, so the previous one keeps its last observed object.
  standalone?.detach();
  standalone = binding();
  return standalone.read;
}
