import { describe, expect, it } from 'vitest';
import { finished, pipeline, pipelinePromise } from './pipeline.ts';
import { Readable } from './readable.ts';
import { Transform } from './transform.ts';
import { Writable } from './writable.ts';

describe('pipeline()', () => {
  it('chains Readable -> Transform -> Writable end-to-end', async () => {
    const src = Readable.from(['a', 'b', 'c']);
    const upper = new Transform({
      objectMode: true,
      transform(chunk, _enc, cb) {
        cb(null, String(chunk).toUpperCase());
      },
    });
    const seen: unknown[] = [];
    const sink = new Writable({
      objectMode: true,
      write(chunk, _enc, cb) {
        seen.push(chunk);
        cb();
      },
    });
    await pipeline(src, upper, sink);
    expect(seen).toEqual(['A', 'B', 'C']);
  });

  it('propagates errors from a source stream and rejects the promise', async () => {
    const src = new Readable({ objectMode: true });
    const passthrough = new Transform({
      objectMode: true,
      transform(chunk, _enc, cb) {
        cb(null, chunk);
      },
    });
    const sink = new Writable({
      objectMode: true,
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    // Swallow the `error` event so the EE throw-on-no-listener doesn't fire
    // before pipeline attaches; pipeline attaches synchronously, so this is
    // belt-and-braces.
    src.on('error', () => {});
    queueMicrotask(() => src.emit('error', new Error('boom')));
    await expect(pipeline(src, passthrough, sink)).rejects.toThrow(/boom/);
  });

  it('propagates errors from a Writable sink and rejects the promise', async () => {
    const src = Readable.from(['x']);
    const sink = new Writable({
      objectMode: true,
      write(_chunk, _enc, cb) {
        cb(new Error('sink-fail'));
      },
    });
    sink.on('error', () => {}); // belt-and-braces
    await expect(pipeline(src, sink)).rejects.toThrow(/sink-fail/);
  });

  it('throws TypeError synchronously when an argument is not a stream', () => {
    const src = Readable.from(['x']);
    const notAStream: unknown = {};
    // pipeline must reject the bad argument BEFORE any pipe wiring runs, so
    // callers don't get a cryptic `dest.write is not a function` later. The
    // error names the offending argument's position.
    expect(() => pipeline(src, notAStream)).toThrow(TypeError);
    expect(() => pipeline(src, notAStream)).toThrow(/stream/i);
    expect(() => pipeline(src, notAStream)).toThrow(/index 1/);
  });

  it('throws TypeError when the first argument is not a stream', () => {
    const sink = new Writable({
      objectMode: true,
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    expect(() => pipeline('not-a-stream' as unknown, sink)).toThrow(TypeError);
    expect(() => pipeline('not-a-stream' as unknown, sink)).toThrow(/index 0/);
  });

  it('accepts a trailing callback (does not treat it as a stream)', async () => {
    const src = Readable.from(['x']);
    const sink = new Writable({
      objectMode: true,
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    await new Promise<void>((resolve, reject) => {
      pipeline(src, sink, (err?: Error | null) => (err ? reject(err) : resolve()));
    });
  });

  // Node's `stream/promises.pipeline` takes no callback: a trailing function is a stage (an
  // async sink), refused here as every function stage (compat streams.md `pipeline`), never called.
  it('stream/promises form: a trailing function is a stage, not a callback', async () => {
    let called = false;
    const sinkFn = async (): Promise<void> => {
      called = true;
    };
    await expect(pipelinePromise(Readable.from(['x']), sinkFn)).rejects.toThrow(
      'pipeline: argument must be a stream (index 1 received a non-stream value)',
    );
    expect(called).toBe(false);
  });

  it('a TransformStream stage is the declared web-stream gap, not a non-stream TypeError', () => {
    const sink = new Writable({ write: (_c, _e, cb) => cb() });
    expect(() => pipeline(Readable.from(['x']), new TransformStream(), sink, () => {})).toThrow(
      'Not implemented: stream.pipeline.webStream',
    );
  });

  // Node's promise form rejects what it refuses; it never throws at the call.
  it('stream/promises form rejects a refused argument', async () => {
    const src = (): Readable => Readable.from(['x']);
    const sink = (): Writable => new Writable({ write: (_c, _e, cb) => cb() });
    await expect(pipelinePromise(src(), 5)).rejects.toThrow('index 1');
    await expect(pipelinePromise(src(), new WritableStream())).rejects.toThrow(
      'Not implemented: stream.pipeline.webStream',
    );
    // A trailing options object (`{ signal, end }`) is Node's, not a stage.
    await expect(pipelinePromise(src(), sink(), { end: true })).rejects.toThrow(
      'Not implemented: stream/promises.pipeline.options',
    );
  });
});

describe('finished()', () => {
  it('resolves when the stream emits `end`', async () => {
    const r = Readable.from([1, 2, 3]);
    const seen: unknown[] = [];
    r.on('data', (chunk) => seen.push(chunk));
    await finished(r);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('rejects when the stream emits `error`', async () => {
    const r = new Readable();
    r.on('error', () => {}); // suppress throw-on-no-listener
    const p = finished(r);
    queueMicrotask(() => r.emit('error', new Error('nope')));
    await expect(p).rejects.toThrow(/nope/);
  });

  it('with a callback returns the cleanup function; called, the callback never runs', () => {
    const r = Readable.from(['x']);
    let ran = false;
    const cleanup = finished(r, () => {
      ran = true;
    });
    expect(typeof cleanup).toBe('function');
    cleanup();
    r.resume();
    return new Promise<void>((done) =>
      setTimeout(() => {
        expect(ran).toBe(false);
        done();
      }, 20),
    );
  });

  // Node's `finished(stream, options, cb)` / `stream/promises.finished(stream, options)`.
  it('an options object is the declared gap', async () => {
    const r = Readable.from(['x']);
    expect(() => finished(r, { readable: true }, () => {})).toThrow(
      'Not implemented: stream.finished.options',
    );
    await expect(finished(r, { cleanup: true })).rejects.toThrow(
      'Not implemented: stream.finished.options',
    );
    // `null`/`undefined` options are no options, as Node's.
    expect(typeof finished(r, null, () => {})).toBe('function');
  });
});
