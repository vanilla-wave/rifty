/**
 * `env [-i] [-u NAME]… [NAME=value]… [command [args]]` (GNU coreutils): run
 * `command` with the changed environment, found on that environment's `PATH`;
 * with no command, print the environment. Any other option is a named refusal.
 */

import { NotImplementedError } from '@riftydev/io';
import type { CommandContext, ShellCommand, ShellCommandResult } from '../types.ts';

/** Run `name args` as this shell would, in `ctx` (its env decides the lookup). */
export type RunCommand = (
  name: string,
  args: string[],
  ctx: CommandContext,
) => Promise<ShellCommandResult>;

export function envCmd(run: RunCommand): ShellCommand {
  return async (args, ctx) => {
    let env: Record<string, string> = { ...ctx.env };
    let i = 0;
    for (; i < args.length; i++) {
      const arg = args[i]!;
      if (arg === '--') {
        i++;
        break;
      }
      if (arg === '-i' || arg === '-' || arg === '--ignore-environment') {
        env = {};
      } else if (arg === '-u' || arg === '--unset') {
        const name = args[++i];
        if (name === undefined) {
          ctx.stderr.write(`env: option requires an argument -- 'u'\n`);
          return 125;
        }
        delete env[name];
      } else if (arg.startsWith('--unset=')) {
        delete env[arg.slice('--unset='.length)];
      } else if (/^-u./u.test(arg)) {
        delete env[arg.slice(2)];
      } else if (arg.startsWith('-')) {
        throw new NotImplementedError(
          'shell.env.option',
          `env ${arg}: rifty's env takes -i, -u NAME, NAME=value and a command only`,
        );
      } else {
        break;
      }
    }
    for (; i < args.length; i++) {
      const eq = args[i]!.indexOf('=');
      if (eq <= 0) break;
      env[args[i]!.slice(0, eq)] = args[i]!.slice(eq + 1);
    }
    const name = args[i];
    if (name === undefined) {
      for (const [k, v] of Object.entries(env)) ctx.stdout.write(`${k}=${v}\n`);
      return 0;
    }
    return run(name, args.slice(i + 1), { ...ctx, env });
  };
}
