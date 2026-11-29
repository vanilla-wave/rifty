import { parentPort, workerData } from 'node:worker_threads';
import { RUN_STDOUT, runInRiftyInCurrentRealm } from './run-in-rifty.ts';
import type {
  NodeCliEvalBootstrapFault,
  NodeCliEvalPreEntryFault,
  NodeCliEvalPreviewProbe,
  NodeCliEvalVfsProbe,
  PhysicalStdioDeliveryFault,
} from './run-in-rifty.ts';
import type { ParityCase } from './types.ts';

interface WorkerRequest {
  readonly testCase: ParityCase;
  readonly stdinTimeoutMs: number;
  readonly nodeCliEvalVfsProbe?: NodeCliEvalVfsProbe;
  readonly nodeCliEvalPreviewProbe?: NodeCliEvalPreviewProbe;
  readonly nodeCliEvalBootstrapFault?: NodeCliEvalBootstrapFault;
  readonly nodeCliEvalPreEntryFault?: NodeCliEvalPreEntryFault;
  readonly physicalStdioDeliveryFault?: PhysicalStdioDeliveryFault;
}

function serializeError(error: unknown): {
  name: string;
  message: string;
  stack?: string;
  stdout?: string;
} {
  if (error instanceof Error) {
    const stdout = (error as { [RUN_STDOUT]?: unknown })[RUN_STDOUT];
    return {
      name: error.name,
      message: error.message,
      ...(error.stack === undefined ? {} : { stack: error.stack }),
      ...(typeof stdout === 'string' ? { stdout } : {}),
    };
  }
  return { name: 'Error', message: String(error) };
}

if (parentPort === null) throw new Error('rifty parity Worker has no parent port');
const request = workerData as WorkerRequest;

try {
  const stdout = await runInRiftyInCurrentRealm(request.testCase, {
    stdinTimeoutMs: request.stdinTimeoutMs,
    nodeCliEvalVfsProbe: request.nodeCliEvalVfsProbe,
    nodeCliEvalPreviewProbe: request.nodeCliEvalPreviewProbe,
    nodeCliEvalBootstrapFault: request.nodeCliEvalBootstrapFault,
    nodeCliEvalPreEntryFault: request.nodeCliEvalPreEntryFault,
    physicalStdioDeliveryFault: request.physicalStdioDeliveryFault,
  });
  parentPort.postMessage({ ok: true, stdout });
} catch (error) {
  parentPort.postMessage({ ok: false, error: serializeError(error) });
}
