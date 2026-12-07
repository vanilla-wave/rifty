/**
 * Two copies of this Worker race one shared SAB transition. The attempt barrier
 * holds the winner in WRITING/HANDLING until the loser has observed that claim.
 */
import { parentPort, workerData } from 'node:worker_threads';

if (!parentPort) throw new Error('sab-ring-contender: must run inside a Worker');

const {
  role,
  sab,
  payloadCapacity,
  protocolVersion,
  startSab,
  attemptsSab,
  admissionGateSab,
  gatedMarker,
  barrierGateSab,
  marker,
} = workerData;
const HEADER_BYTES = 20;
const VERSION_INDEX = 0;
const REQ_STATE_INDEX = 1;
const REP_STATE_INDEX = 2;
const REQ_LEN_INDEX = 3;
const REP_LEN_INDEX = 4;
const STATE_IDLE = 0;
const STATE_READY = 1;
const STATE_HANDLING = 2;
const STATE_WRITING = 3;
const i32 = new Int32Array(sab, 0, HEADER_BYTES >> 2);
const bytes = new Uint8Array(sab);
const start = new Int32Array(startSab);
const attempts = new Int32Array(attemptsSab);
const reqPayloadOffset = HEADER_BYTES;
const repPayloadOffset = HEADER_BYTES + payloadCapacity;

function recordAttempt() {
  Atomics.add(attempts, 0, 1);
  Atomics.notify(attempts, 0);
}

/** Test seam (#624): park once between reading the attempt count and waiting on it. */
function holdAfterCountRead() {
  if (barrierGateSab === undefined) return;
  const barrierGate = new Int32Array(barrierGateSab);
  if (Atomics.load(barrierGate, 0) !== STATE_IDLE) return;
  parentPort.postMessage({ type: 'barrier-held', role, marker });
  while (Atomics.load(barrierGate, 0) === STATE_IDLE) {
    Atomics.wait(barrierGate, 0, STATE_IDLE);
  }
}

/** Parks on the count the loop checked: a re-read would sleep through a notify sent in between (#624). */
function waitForBothAttempts() {
  for (let seen = Atomics.load(attempts, 0); seen < 2; seen = Atomics.load(attempts, 0)) {
    holdAfterCountRead();
    Atomics.wait(attempts, 0, seen);
  }
}

parentPort.postMessage({ type: 'ready' });
Atomics.wait(start, 0, STATE_IDLE);
if (admissionGateSab !== undefined && marker === gatedMarker) {
  const admissionGate = new Int32Array(admissionGateSab);
  parentPort.postMessage({ type: 'admission-blocked', role, marker });
  while (Atomics.load(admissionGate, 0) === STATE_IDLE) {
    Atomics.wait(admissionGate, 0, STATE_IDLE);
  }
}

if (role === 'caller') {
  const seen = Atomics.compareExchange(i32, REQ_STATE_INDEX, STATE_IDLE, STATE_WRITING);
  recordAttempt();
  parentPort.postMessage({ type: 'attempted', role, marker, state: seen });
  if (seen !== STATE_IDLE) {
    parentPort.postMessage({ type: 'lost', role, marker, state: seen });
  } else {
    waitForBothAttempts();
    bytes[reqPayloadOffset] = marker;
    Atomics.store(i32, REQ_LEN_INDEX, 1);
    Atomics.store(i32, VERSION_INDEX, protocolVersion);
    Atomics.store(i32, REQ_STATE_INDEX, STATE_READY);
    Atomics.notify(i32, REQ_STATE_INDEX);
    parentPort.postMessage({ type: 'request-published', role, marker });

    Atomics.wait(i32, REP_STATE_INDEX, STATE_IDLE);
    const reply = bytes[repPayloadOffset];
    Atomics.store(i32, REP_LEN_INDEX, 0);
    Atomics.store(i32, REP_STATE_INDEX, STATE_IDLE);
    const released = Atomics.compareExchange(i32, REQ_STATE_INDEX, STATE_HANDLING, STATE_IDLE);
    if (released !== STATE_HANDLING) {
      throw new Error(`caller contender release found state ${released}`);
    }
    Atomics.notify(i32, REQ_STATE_INDEX);
    parentPort.postMessage({ type: 'done', role, marker, reply });
  }
} else if (role === 'responder') {
  const seen = Atomics.compareExchange(i32, REQ_STATE_INDEX, STATE_READY, STATE_HANDLING);
  recordAttempt();
  parentPort.postMessage({ type: 'attempted', role, marker, state: seen });
  if (seen !== STATE_READY) {
    parentPort.postMessage({ type: 'lost', role, marker, state: seen });
  } else {
    waitForBothAttempts();
    const len = Atomics.load(i32, REQ_LEN_INDEX);
    const request = bytes[reqPayloadOffset];
    Atomics.store(i32, REQ_LEN_INDEX, 0);
    bytes[repPayloadOffset] = request + 10;
    Atomics.store(i32, REP_LEN_INDEX, len);
    Atomics.store(i32, VERSION_INDEX, protocolVersion);
    Atomics.store(i32, REP_STATE_INDEX, STATE_READY);
    Atomics.notify(i32, REP_STATE_INDEX);
    parentPort.postMessage({ type: 'done', role, marker, request });
  }
} else {
  throw new Error(`sab-ring-contender: unknown role ${role}`);
}
