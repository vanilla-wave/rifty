import type { ParityCase } from '../../src/types.ts';

/**
 * `stream.finished` over WHATWG streams (undici's fetchFinale; probe finished-web.mjs): a readable
 * read to its end, one already closed, one errored, one cancelled; a writable closed and aborted;
 * a TransformStream's sides. Callback and promise forms. Not a `.case.ts`: rifty refuses it loudly
 * (`finished-web-stream.test.ts`, backlog runtime-js/stream-web-streams-in-finished-pipeline).
 */
const c: ParityCase = {
  code: `
    const { finished } = require('node:stream');
    const promises = require('node:stream/promises');
    const kinds = (args) => JSON.stringify([...args].map((a) => a === undefined ? 'undef' : a === null ? 'null' : a instanceof Error ? 'Error:' + a.message : String(a)));
    const watch = (label, stream) => {
      try {
        finished(stream, function () { console.log(label, 'cb', arguments.length, kinds(arguments)); });
      } catch (e) { console.log(label, 'throws', e.code, e.message); }
    };
    (async () => {
      const read = new ReadableStream({ start(c) { c.enqueue('x'); c.close(); } });
      watch('readable read', read);
      for await (const chunk of read) console.log('chunk', chunk);
      await new Promise((r) => setTimeout(r, 5));

      const closed = new ReadableStream({ start(c) { c.close(); } });
      await closed.getReader().read();
      watch('readable closed', closed);
      await new Promise((r) => setTimeout(r, 5));

      const errored = new ReadableStream({ start(c) { c.error(new Error('bad')); } });
      watch('readable errored', errored);
      await new Promise((r) => setTimeout(r, 5));

      const cancelled = new ReadableStream({ pull() {} });
      watch('readable cancelled', cancelled);
      await cancelled.cancel('stop');
      await new Promise((r) => setTimeout(r, 5));

      const writable = new WritableStream({ write() {} });
      watch('writable closed', writable);
      await writable.getWriter().close();
      await new Promise((r) => setTimeout(r, 5));

      const aborted = new WritableStream({ write() {} });
      watch('writable aborted', aborted);
      await aborted.abort(new Error('gone'));
      await new Promise((r) => setTimeout(r, 5));

      const t = new TransformStream();
      watch('transform readable', t.readable);
      watch('transform writable', t.writable);
      const w = t.writable.getWriter();
      w.write('t');
      w.close();
      for await (const chunk of t.readable) console.log('transform chunk', chunk);
      await new Promise((r) => setTimeout(r, 5));

      const p = new ReadableStream({ start(c) { c.close(); } });
      const done = promises.finished(p);
      await p.getReader().read();
      await done.then((v) => console.log('promise', v), (e) => console.log('promise rejected', e.message));
      const pe = new ReadableStream({ start(c) { c.error(new Error('perr')); } });
      await promises.finished(pe).then(() => console.log('promise resolved'), (e) => console.log('promise rejected', e.message));
    })();
  `,
};

export default c;
