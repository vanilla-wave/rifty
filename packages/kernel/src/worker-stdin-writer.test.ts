import { Buffer } from '@riftydev/io';
import { expect, it } from 'vitest';
import { bindPortAsWritable } from './worker-stdin-writer.ts';

it('a pooled Buffer written to a child stdin crosses as its own bytes, not the parent slab', async () => {
  const { port1, port2 } = new MessageChannel();
  const got = new Promise<Uint8Array>((resolve) => {
    port2.onmessage = (event) => resolve(event.data as Uint8Array);
  });
  const secret = Buffer.from('parent-secret');
  const chunk = Buffer.from('hi');
  expect(chunk.buffer).toBe(secret.buffer);
  bindPortAsWritable(port1).write(chunk);
  const data = await got;
  port1.close();
  port2.close();
  expect([...data]).toEqual([0x68, 0x69]);
  expect(data.buffer.byteLength).toBe(2);
});
