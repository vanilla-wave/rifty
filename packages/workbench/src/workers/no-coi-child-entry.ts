/// <reference lib="webworker" />
import { registerNetBuiltins } from '@riftydev/net/register-builtins';
import { installFetchKeepalive, installHostAsyncKeepalive } from '@riftydev/runtime-js';
import {
  installChildCommandExecutor,
  installNoCoiChildWorker,
} from '@riftydev/runtime-js/internal';
import { createShellChildCommands } from '@riftydev/shell/child-commands';

export function startNoCoiChildWorker(): void {
  registerNetBuiltins();
  // Child `/bin/sh` is the rifty shell over the child's sync mirror (ADR-0595).
  installChildCommandExecutor(createShellChildCommands());
  installNoCoiChildWorker({
    installKeepalive() {
      installFetchKeepalive();
      installHostAsyncKeepalive();
    },
  });
}
