/**
 * The one parser of a `node …` argv (ADR-0155, ADR-0595): the terminal's `node`
 * command and `child_process.spawn('node', …)` classify the same tokens the
 * same way; each launcher then maps a kind to what it can start or a named
 * refusal. Only a non-flag argument becomes an entry path.
 */

/**
 * Classification of a `node …` argv (ADR-0155 + frictionless-first-poke). The
 * old handler absolutized `args[0]` blindly, so `node --version` and every
 * `node -e "…"` became `/workspace/--version` → MODULE_NOT_FOUND. Now a leading
 * flag is parsed first: only a non-flag arg becomes an entry path.
 */
export type NodeInvocation =
  | { readonly kind: 'missing' }
  | { readonly kind: 'version' }
  | { readonly kind: 'usageError'; readonly message: string }
  | { readonly kind: 'badOption'; readonly flag: string }
  | { readonly kind: 'evalModule' }
  | { readonly kind: 'evalModulePrintError' }
  | { readonly kind: 'evalTypeScript' }
  | { readonly kind: 'preloadContext' }
  | { readonly kind: 'printProgram' }
  | {
      readonly kind: 'eval';
      readonly source: string;
      readonly print: boolean;
      /** `-p` with no source: Node reads the program from stdin (`source` is ''). */
      readonly fromStdin?: true;
      readonly execArgv: readonly string[];
      readonly scriptArgs: readonly string[];
    }
  | {
      readonly kind: 'entry';
      readonly arg: string;
      readonly scriptArgs: readonly string[];
      /** Leading `-r`/`--require`/`-C`/`--conditions` tokens (ADR-0449); absent when none. */
      readonly execArgv?: readonly string[];
    };

function isEvalOption(arg: string | undefined): boolean {
  return (
    arg === '-e' ||
    arg === '--eval' ||
    arg === '-p' ||
    arg === '--print' ||
    arg === '-pe' ||
    arg?.startsWith('--eval=') === true ||
    arg?.startsWith('--print=') === true
  );
}

function argsAfterOptionalTerminator(args: readonly string[], start: number): readonly string[] {
  return args.slice(args[start] === '--' ? start + 1 : start);
}

/** Node keeps parsing options after the eval source until `--` or a non-option. */
function optionAfterSource(args: readonly string[], start: number): NodeInvocation | null {
  const next = args[start];
  if (next === undefined || next === '--' || next === '-' || !next.startsWith('-')) return null;
  return { kind: 'badOption', flag: next };
}

function evalUsageError(option: '-e' | '--eval' | '--eval=' | '-pe'): NodeInvocation {
  const reported = option === '-pe' ? '--eval' : option;
  return { kind: 'usageError', message: `node: ${reported} requires an argument\n` };
}

/**
 * Classify a `node` invocation from its argv (the args after `node`). Pure — the
 * handler maps each kind to an action (print version / run eval / bad-option /
 * spawn entry). Only a leading NON-flag arg is treated as an entry path.
 */
export function classifyNodeInvocation(args: readonly string[]): NodeInvocation {
  const startup: string[] = [];
  let index = 0;
  for (;;) {
    const token = args[index];
    if (token === '-r' || token === '--require' || token === '-C' || token === '--conditions') {
      const operand = args[index + 1];
      // An empty or missing operand keeps the classification below (usage / context gap).
      if (operand === undefined || operand === '') break;
      startup.push(token, operand);
      index += 2;
    } else if (
      (token?.startsWith('--require=') === true || token?.startsWith('--conditions=') === true) &&
      !token.endsWith('=')
    ) {
      startup.push(token);
      index++;
    } else if (token === '--experimental-import-meta-resolve') {
      startup.push(token);
      index++;
    } else break;
  }
  if (startup.length === 0) return classifyAfterStartupOptions(args);
  const rest = classifyAfterStartupOptions(args.slice(index));
  if (rest.kind === 'entry') return { ...rest, execArgv: startup };
  // An eval launch carries no preloads; the bare REPL is the ceiling either way.
  if (rest.kind === 'eval' || rest.kind === 'printProgram') return { kind: 'preloadContext' };
  return rest;
}

function classifyAfterStartupOptions(args: readonly string[]): NodeInvocation {
  const first = args[0];
  if (first === undefined || first === '') return { kind: 'missing' };
  if (first === '--') {
    const entry = args[1];
    if (entry === undefined || entry === '') return { kind: 'missing' };
    return { kind: 'entry', arg: entry, scriptArgs: args.slice(2) };
  }
  if (first === '-v' || first === '--version') return { kind: 'version' };

  if (
    (first === '--input-type=commonjs' ||
      first === '--input-type=module' ||
      first === '--input-type=commonjs-typescript' ||
      first === '--input-type=module-typescript') &&
    isEvalOption(args[1])
  ) {
    const nested = classifyAfterStartupOptions(args.slice(1));
    if (
      nested.kind === 'printProgram' ||
      nested.kind === 'usageError' ||
      nested.kind === 'badOption'
    ) {
      return nested;
    }
    if (nested.kind !== 'eval') {
      throw new Error('node input-type eval classifier reached an impossible nested outcome');
    }
    if (first === '--input-type=commonjs') {
      return {
        ...nested,
        execArgv: [first, ...nested.execArgv],
      };
    }
    if (first !== '--input-type=commonjs-typescript' && nested.print) {
      return { kind: 'evalModulePrintError' };
    }
    return { kind: first === '--input-type=module' ? 'evalModule' : 'evalTypeScript' };
  }

  if (first === '-e' || first === '--eval' || first === '-pe') {
    const source = args[1];
    if (source === undefined || source === '--') return evalUsageError(first);
    const option = optionAfterSource(args, 2);
    if (option !== null) return option;
    return {
      kind: 'eval',
      source,
      print: first === '-pe',
      execArgv: [first, source],
      scriptArgs: argsAfterOptionalTerminator(args, 2),
    };
  }

  if (first.startsWith('--eval=')) {
    const source = first.slice('--eval='.length);
    if (source === '') return evalUsageError('--eval=');
    const option = optionAfterSource(args, 1);
    if (option !== null) return option;
    return {
      kind: 'eval',
      source,
      print: false,
      execArgv: [first],
      scriptArgs: argsAfterOptionalTerminator(args, 1),
    };
  }

  if (first === '-p' || first === '--print' || first.startsWith('--print=')) {
    // `--print` is a flag: the next token is its source unless it is an option.
    const source = args[1];
    const fromStdin = (scriptArgs: readonly string[]): NodeInvocation => ({
      kind: 'eval',
      source: '',
      print: true,
      fromStdin: true,
      execArgv: [first],
      scriptArgs,
    });
    if (source === undefined) return fromStdin([]);
    if (source === '--') {
      const entry = args[2];
      if (entry !== undefined && entry !== '') return { kind: 'printProgram' };
      return fromStdin(args.slice(2));
    }
    if (source === '' || source === '-') return fromStdin(args.slice(source === '' ? 1 : 2));
    if (source.startsWith('-')) {
      // `-p -e <src>`: the eval option's source, printed.
      if (isEvalOption(source)) {
        const nested = classifyAfterStartupOptions(args.slice(1));
        if (nested.kind !== 'eval') return nested;
        return { ...nested, print: true, execArgv: [first, ...nested.execArgv] };
      }
      return { kind: 'badOption', flag: source };
    }
    const option = optionAfterSource(args, 2);
    if (option !== null) return option;
    return {
      kind: 'eval',
      source,
      print: true,
      execArgv: [first, source],
      scriptArgs: argsAfterOptionalTerminator(args, 2),
    };
  }

  if (first === '-r' || first === '--require' || first === '--import') {
    // TODO(backlog: runtime-js/node-cli-preload-import-flags)
    if (args[1] === undefined) {
      return {
        kind: 'usageError',
        message: `node: ${first} requires an argument\n`,
      };
    }
    return { kind: 'preloadContext' };
  }

  if (first.startsWith('--require=') || first.startsWith('--import=')) {
    // TODO(backlog: runtime-js/node-cli-preload-import-flags)
    if (first.endsWith('=')) {
      return {
        kind: 'usageError',
        message: `node: ${first} requires an argument\n`,
      };
    }
    return { kind: 'preloadContext' };
  }

  // Any other leading-`-` arg is an unknown/unsupported node option — loud
  // `bad option`, never absolutized into a `/workspace/<flag>` module path.
  if (first.startsWith('-')) return { kind: 'badOption', flag: first };

  return { kind: 'entry', arg: first, scriptArgs: args.slice(1) };
}
