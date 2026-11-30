import { deferTick } from '../deferral.ts';
import { getDefaultHighWaterMark } from './default-highwatermark.ts';
import { createNodeFlow } from './node-flowing.ts';
import { touch } from './once-exiting.ts';
import type { Readable, ReadableOptions, ReadableState } from './readable.ts';
import type { Writable, WritableOptions, WritableState, WriteChunk } from './writable.ts';

interface StreamImplementation<Instance extends object, Options> {
  new (options?: Options): Instance;
  readonly prototype: Instance;
}

export type CallableStreamConstructor<
  Implementation extends StreamImplementation<Instance, Options>,
  Instance extends object,
  Options,
> = Implementation & {
  (options?: Options): Instance;
  (this: Instance, options?: Options): void;
};

/** Publish one class implementation through Node's callable constructor ABI. */
export function makeCallableStreamConstructor<
  Instance extends object,
  Options,
  Implementation extends StreamImplementation<Instance, Options>,
>(
  name: string,
  implementation: Implementation,
  initializeReceiver: (receiver: Instance, options?: Options) => void,
  /** Prototype values Node shares by identity (`Duplex.prototype._write`), enumerable like Node's; a thunk, so an unused stream class still tree-shakes. */
  prototypeValues: () => Readonly<Record<string, unknown>> = () => ({}),
): CallableStreamConstructor<Implementation, Instance, Options> {
  for (const [key, value] of Object.entries(prototypeValues())) {
    Object.defineProperty(implementation.prototype, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  }
  const callable = function publishedConstructor(
    this: Instance | undefined,
    options?: Options,
  ): Instance | undefined {
    if (!(this instanceof publishedConstructor)) {
      return Reflect.construct(publishedConstructor, [options]) as Instance;
    }
    initializeReceiver(this, options);
  };

  callable.prototype = implementation.prototype;
  Object.defineProperty(implementation.prototype, 'constructor', {
    configurable: true,
    value: callable,
    writable: true,
  });
  for (const key of Reflect.ownKeys(implementation)) {
    if (key === 'length' || key === 'name' || key === 'prototype') continue;
    const descriptor = Object.getOwnPropertyDescriptor(implementation, key);
    if (descriptor) Object.defineProperty(callable, key, descriptor);
  }
  Object.setPrototypeOf(callable, Object.getPrototypeOf(implementation));
  Object.defineProperty(callable, 'name', { configurable: true, value: name });

  return callable as CallableStreamConstructor<Implementation, Instance, Options>;
}

interface ReadableInitializationTarget {
  _readableState: ReadableState;
  readMoreScheduled: boolean;
  readableScheduled: boolean;
  endScheduled: boolean;
  encodingState: unknown;
  pipeCleanups: Map<unknown, () => void>;
  _read: NonNullable<ReadableOptions['read']>;
  on(event: 'newListener', listener: (event: string | symbol) => void): unknown;
  rawListeners(event: 'newListener'): Array<(event: string | symbol) => void>;
  setEncoding(encoding: string): unknown;
  listenerCount(event: 'data'): number;
  scheduleFlow(resumed?: boolean): void;
  scheduleReadable(): void;
  maybeRead(): void;
}

/** A listener joins the idle iterators' own, whose `'data'` rifty already flows for. */
const listensBesideIdle = (stream: ReadableInitializationTarget): boolean =>
  stream._readableState.idleIterators > 0 &&
  stream.listenerCount('data') >= stream._readableState.idleIterators;

function handleReadableNewListener(
  this: ReadableInitializationTarget,
  event: string | symbol,
): void {
  // Node: `'data'` resumes (`resume_`), `'readable'` reads (`nReadingNextTick`), both on a tick.
  if (event === 'data' && this._readableState.flowing === null) {
    this._readableState.flowing = true;
    this.scheduleFlow(true);
  } else if (event === 'data' && this._readableState.flowing && listensBesideIdle(this)) {
    touch(this._readableState);
  } else if (event === 'readable' && !this._readableState.endEmitted) {
    const told = this._readableState.eofTold;
    deferTick(() => {
      const state = this._readableState;
      if (state.destroyed || state.endEmitted || state.eofTold !== told) return;
      if (state.buffer.length > 0 || state.ended) this.scheduleReadable();
      if (!state.ended) this.maybeRead();
    });
  }
}

export function initializeReadable(receiver: Readable, options: ReadableOptions = {}): void {
  const target = receiver as unknown as ReadableInitializationTarget;
  const objectMode = options.objectMode ?? false;
  target._readableState = {
    buffer: [],
    length: 0,
    highWaterMark: options.highWaterMark ?? getDefaultHighWaterMark(objectMode),
    objectMode,
    flowing: null,
    ended: false,
    endEmitted: false,
    reading: false,
    destroyed: false,
    errored: null,
    disturbed: false,
    flowScheduled: false,
    sync: true,
    iterators: 0,
    idleIterators: 0,
    eofTold: false,
    node: createNodeFlow(),
  };
  target.readMoreScheduled = false;
  target.readableScheduled = false;
  target.endScheduled = false;
  target.encodingState = null;
  target.pipeCleanups = new Map();
  if (options.read !== undefined) target._read = options.read;
  if (options.encoding) target.setEncoding(options.encoding);
  if (!target.rawListeners('newListener').includes(handleReadableNewListener)) {
    target.on('newListener', handleReadableNewListener);
  }
}

type WriteImplementation = (
  this: Writable,
  chunk: unknown,
  encoding: string,
  callback: (error?: Error | null) => void,
) => void;
type WritevImplementation = (
  this: Writable,
  chunks: WriteChunk[],
  callback: (error?: Error | null) => void,
) => void;
type FinalImplementation = (this: Writable, callback: (error?: Error | null) => void) => void;

interface WritableInitializationTarget {
  _writableState: WritableState;
  _write?: WriteImplementation;
  _writev?: WritevImplementation;
  _final?: FinalImplementation;
  endCallbacks: Array<(error?: Error | null) => void>;
}

export function initializeWritable(receiver: Writable, options: WritableOptions = {}): void {
  const target = receiver as unknown as WritableInitializationTarget;
  const objectMode = options.objectMode ?? false;
  target._writableState = {
    buffered: [],
    bufferedIndex: 0,
    length: 0,
    highWaterMark: options.highWaterMark ?? getDefaultHighWaterMark(objectMode),
    objectMode,
    decodeStrings: options.decodeStrings !== false,
    writing: false,
    finalizing: false,
    ending: false,
    finished: false,
    destroyed: false,
    closed: false,
    errored: null,
    needDrain: false,
    corked: 0,
    drainScheduled: false,
    writevBatch: false,
  };
  if (typeof options.write === 'function') target._write = options.write;
  if (typeof options.writev === 'function') target._writev = options.writev;
  if (typeof options.final === 'function') target._final = options.final;
  target.endCallbacks = [];
}
