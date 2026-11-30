const t = performance.now();
let x = 0;
for (let i = 0; i < 1.5e8; i++) x = (x * 31 + i) | 0;
globalThis.x = x;
console.log((performance.now() - t).toFixed(0));
