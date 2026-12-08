// lightningcss parity probe: the same file runs on native lightningcss (Node 24) and in rifty.
const { readFileSync, writeFileSync } = require('node:fs');
const css = require('lightningcss');

// chrome 80, safari 13.1, firefox 78 (lightningcss target encoding: major << 16 | minor << 8)
const targets = { chrome: 80 << 16, safari: (13 << 16) | (1 << 8), firefox: 78 << 16 };
const text = (bytes) => Buffer.from(bytes).toString('utf8');

(async () => {
  const transformed = css.transform({
    filename: 'src/plain.css',
    code: readFileSync('src/plain.css'),
    minify: true,
    targets,
  });
  const bundled = await css.bundleAsync({
    filename: 'src/entry.module.css',
    cssModules: true,
    minify: false,
    targets,
    resolver: { read: (file) => readFileSync(file, 'utf8') },
  });
  const result = {
    transform: { code: text(transformed.code), warnings: transformed.warnings },
    bundleAsync: {
      code: text(bundled.code),
      exports: bundled.exports,
      references: bundled.references,
      warnings: bundled.warnings,
    },
  };
  writeFileSync('lightningcss-result.json', `${JSON.stringify(result, null, 2)}\n`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
