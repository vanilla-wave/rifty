const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
module.exports = async function check(esbuild = require('esbuild')) {
  const tr = await esbuild.transform('const x: number = 1 + 2; export default x;', {
    loader: 'ts',
  });
  const bld = await esbuild.build({
    entryPoints: ['entry.ts'],
    bundle: true,
    write: false,
    format: 'esm',
  });
  const fm = await esbuild.formatMessages(
    [
      {
        text: 'bad token',
        location: { file: 'a.js', line: 1, column: 2, length: 3, lineText: 'const = ;' },
      },
    ],
    { kind: 'error', color: false },
  );
  const ctx = await esbuild.context({
    entryPoints: ['entry.ts'],
    bundle: true,
    write: false,
    format: 'esm',
  });
  const ctxRes = await ctx.rebuild();
  await ctx.dispose();
  let badErr = null;
  try {
    await esbuild.transform('const = ;', { loader: 'js' });
  } catch (e) {
    badErr = {
      name: e.name,
      hasErrorsArray: Array.isArray(e.errors),
      errorCount: e.errors?.length,
      firstText: e.errors?.[0]?.text,
    };
  }
  let syncErr;
  try {
    esbuild.transformSync('const y: number = 7;', { loader: 'ts' });
  } catch (error) {
    syncErr = { name: error.name, feature: error.feature };
  }
  const resolved = require.resolve('esbuild');
  const cr = createRequire(path.join(process.cwd(), 'entry.ts'));
  const crResolved = cr.resolve('esbuild');
  // fs.readFileSync(require.resolve('esbuild')) + new Function
  const src = fs.readFileSync(resolved, 'utf8');
  const m = { exports: {} };
  const req2 = createRequire(resolved);
  new Function('exports', 'require', 'module', '__filename', '__dirname', src)(
    m.exports,
    req2,
    m,
    resolved,
    path.dirname(resolved),
  );
  const evalTr = await m.exports.transform('const z: string = "ok";', { loader: 'ts' });
  await m.exports.stop();
  await esbuild.stop();
  console.log(
    JSON.stringify({
      version: esbuild.version,
      transformSha: sha(tr.code),
      buildSha: sha(bld.outputFiles[0].text),
      formatMessagesSha: sha(fm.join('\n')),
      contextRebuildSha: sha(ctxRes.outputFiles[0].text),
      badErr,
      syncErr,
      resolved,
      createRequireMatch: crResolved === resolved,
      readFileEvalSha: sha(evalTr.code),
    }),
  );
};
