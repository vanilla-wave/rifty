/**
 * Host process-control failure: terminal ownership is lost, so no exit can be invented.
 * Own module: a host that only names this class does not load the Shell (child-commands.ts).
 */
export class ShellCommandLifecycleError extends Error {
  override readonly name = 'ShellCommandLifecycleError';
}
