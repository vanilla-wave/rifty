import { primordials } from '@riftydev/io';
import { readActiveNodeProcess } from './process-bootstrap-identity.ts';
import { NodeProcess, riftyProcess } from './process.ts';

// On the paths Node's generated `events` reaches (its `process` binding): primordials only
// (`tools/checks/primordials-only.mjs`); the global object captured at load.
const { ObjectPrototypeIsPrototypeOf } = primordials;
const realm = globalThis as { process?: unknown };
const NodeProcessPrototype: object = NodeProcess.prototype;

/** The realm's `node:process`: the active bootstrap, a live NodeProcess global, else the default. */
export function publicNodeProcess(): object {
  const active = readActiveNodeProcess();
  if (active !== null) return active;
  const live = realm.process;
  return ObjectPrototypeIsPrototypeOf(NodeProcessPrototype, live) ? (live as object) : riftyProcess;
}
