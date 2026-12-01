// `m5-writestream`'s row of this name, without that fixture's 3 s verdict per row: the differential runs
// beside other files, where 16 MiB in the rifty column (1.1 s alone) says how busy the machine is
// (PR #471 review round 6, S1). The run's own limit is the harness's.
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const f = path.join(__dirname, 'w0.txt');
  let ticks = 0;
  const t = setInterval(() => {
    ticks++;
  }, 0);
  const chunk = Buffer.alloc(65536, 0x62);
  const ws = fs.createWriteStream(f);
  try {
    for (let i = 0; i < 256; i++)
      if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r));
    await new Promise((r) => ws.end(r));
  } finally {
    clearInterval(t);
  }
  console.log(
    `timers run while a WriteStream writes 16 MiB in 64 KiB chunks => bytes=${fs.statSync(f).size},ticks>0=${ticks > 0}`,
  );
})();
