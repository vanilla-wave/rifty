import type { ConsumerPin, Host, RowsOutcome } from './stream-consumers.ts';

type NodeOutcome = Required<Pick<RowsOutcome, 'exitCode' | 'stdout' | 'stderr' | 'output'>>;
export const CONSUMER_NODE: Readonly<Record<string, NodeOutcome>> = {};
export const CONSUMER_NODE_STDIN_IGNORE: Readonly<Record<string, NodeOutcome>> = {};
export const CONSUMER_PINS: Readonly<Record<Host, Readonly<Record<string, ConsumerPin>>>> = {
  inproc: {},
  isolate: {},
  workbench: {},
  sdk: {},
};
