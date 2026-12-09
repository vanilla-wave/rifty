import type { ParityCase } from '../../src/types.ts';

// v8.getHeapStatistics() has Node's fields as numbers (the harness host
// installs node:v8's reading; a Worker without one throws, compat process.md).
const c: ParityCase = {
  code: `
    const v8 = require('node:v8');
    const heap = v8.getHeapStatistics();
    console.log(Object.keys(heap).join(','));
    console.log(Object.values(heap).every((v) => typeof v === 'number'));
    console.log(heap.used_heap_size <= heap.total_heap_size, heap.total_heap_size <= heap.heap_size_limit);
  `,
};

export default c;
