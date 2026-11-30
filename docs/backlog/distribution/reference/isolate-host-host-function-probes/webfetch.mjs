const { runCode } = await import(process.argv[2]);
const guest = String.raw`for (const c of ['new Response("x")', 'new Request("https://a/")', 'new Headers()', 'new ReadableStream()']) { try { eval(c); console.log(c, 'ok'); } catch (e) { console.log(c, '→', e.message); } }`;
const r = await runCode(guest);
console.log(r.stdout, r.stderr);
