/// <reference lib="webworker" />

import { registerNetBuiltins } from '@riftydev/net/register-builtins';
import { registerSqliteBuiltin } from '@riftydev/net/sqlite/register-builtins';
import { setProcessCwd } from '@riftydev/runtime-js/builtins/process';
import { runWorkbenchOwner } from './workbench-owner-runtime.ts';
import { assertSingleRuntimeRealm, installRuntimeGlobals } from './worker-runtime-globals.ts';

assertSingleRuntimeRealm();
registerNetBuiltins();
registerSqliteBuiltin();

const ipc = installRuntimeGlobals();
setProcessCwd('/');
await runWorkbenchOwner(ipc);
