import { type MessagePort, parentPort, workerData } from 'node:worker_threads';
import { runInRiftyInCurrentRealm } from './run-in-rifty.ts';
import type {
  NodeCliEvalBootstrapFault,
  NodeCliEvalPreEntryFault,
  NodeCliEvalPreviewProbe,
  NodeCliEvalVfsProbe,
  PhysicalStdioDeliveryFault,
} from './run-in-rifty.ts';
import { tapWorkerStdout } from './run-stdout.ts';
import type { ParityCase } from './types.ts';

interface WorkerRequest {
  /** The kernel Worker bundle (`kernel-worker-bundle.ts`), for a physical Worker case. */
  readonly kernelWorkerUrl?: string;
  readonly testCase: ParityCase;
  readonly stdinTimeoutMs: number;
  readonly nodeCliEvalVfsProbe?: NodeCliEvalVfsProbe;
  readonly nodeCliEvalPreviewProbe?: NodeCliEvalPreviewProbe;
  readonly nodeCliEvalBootstrapFault?: NodeCliEvalBootstrapFault;
  readonly nodeCliEvalPreEntryFault?: NodeCliEvalPreEntryFault;
  readonly physicalStdioDeliveryFault?: PhysicalStdioDeliveryFault;
  readonly opfsStore?: true;
  readonly stdoutPort?: MessagePort;
}

function serializeError(error: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack === undefined ? {} : { stack: error.stack }),
    };
  }
  return { name: 'Error', message: String(error) };
}

if (parentPort === null) throw new Error('rifty parity Worker has no parent port');
const request = workerData as WorkerRequest;
const port = parentPort;
tapWorkerStdout(request.stdoutPort);

try {
  const stdout = await runInRiftyInCurrentRealm(
    request.testCase,
    {
      stdinTimeoutMs: request.stdinTimeoutMs,
      nodeCliEvalVfsProbe: request.nodeCliEvalVfsProbe,
      nodeCliEvalPreviewProbe: request.nodeCliEvalPreviewProbe,
      nodeCliEvalBootstrapFault: request.nodeCliEvalBootstrapFault,
      nodeCliEvalPreEntryFault: request.nodeCliEvalPreEntryFault,
      physicalStdioDeliveryFault: request.physicalStdioDeliveryFault,
      opfsStore: request.opfsStore,
    },
    // Heartbeat: re-arms the parent's case deadline (case-bounds.ts).
    (progress) => port.postMessage(progress),
    request.kernelWorkerUrl,
  );
  parentPort.postMessage({ ok: true, stdout });
} catch (error) {
  parentPort.postMessage({ ok: false, error: serializeError(error) });
}
