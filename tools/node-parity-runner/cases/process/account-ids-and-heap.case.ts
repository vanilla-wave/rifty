import type { ParityCase } from '../../src/types.ts';

// The uid family and os.userInfo() read one account; v8.getHeapStatistics()
// has Node's fields as numbers (the harness host installs node:v8's reading).
const c: ParityCase = {
  code: `
    const os = require('node:os');
    const v8 = require('node:v8');
    const user = os.userInfo();
    console.log(process.getuid() === user.uid, process.geteuid() === user.uid);
    console.log(process.getgid() === user.gid, process.getegid() === user.gid);
    const groups = process.getgroups();
    console.log(Array.isArray(groups), groups.includes(process.getgid()));
    const heap = v8.getHeapStatistics();
    console.log(Object.keys(heap).join(','));
    console.log(Object.values(heap).every((v) => typeof v === 'number'));
    console.log(heap.used_heap_size <= heap.total_heap_size, heap.total_heap_size <= heap.heap_size_limit);
  `,
};

export default c;
