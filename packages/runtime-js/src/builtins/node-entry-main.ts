import type { ModuleLoader } from '../module-loader/loader.ts';
import type { NamespaceBox } from '../module-loader/namespace-box.ts';
import type { CjsModule } from '../module-loader/registry.ts';

type NodeMainImport = (
  specifier: string,
  from: string,
  onMain: (module: CjsModule) => void,
  needNamespace?: boolean,
) => Promise<NamespaceBox>;
export const nodeMainImports = new WeakMap<ModuleLoader, NodeMainImport>();

/**
 * Node `executeUserEntryPoint`: import `specifier` as the process's main. A
 * CommonJS entry becomes Node's main module (`require.main`, `id` '.', parent
 * null; `onMain` publishes `process.mainModule` before it runs).
 */
export function importNodeMain(
  loader: ModuleLoader,
  specifier: string,
  from: string,
  onMain: (module: CjsModule) => void,
  needNamespace = false,
): Promise<NamespaceBox> {
  const run = nodeMainImports.get(loader);
  if (run === undefined) throw new TypeError('importNodeMain needs a createModuleLoader loader');
  return run(specifier, from, onMain, needNamespace);
}
