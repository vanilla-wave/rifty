// npm 11 oracle: install from a complete lock on an EMPTY cache with the
// registry reachable (and not). Loopback registries only; every request logged.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';

const execFileAsync = promisify(execFile);
const outputPath = process.argv[2] ?? join(tmpdir(), 'rifty-cold-cache-lock-replay-probe.json');

function tarHeader(path, size) {
  const header = Buffer.alloc(512);
  header.write(path, 0);
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.fill(0x20, 148, 156);
  header[156] = '0'.charCodeAt(0);
  header.write('ustar\0', 257);
  header.write('00', 263);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return header;
}

function tarball(manifest) {
  const bytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  const padding = Buffer.alloc((512 - (bytes.length % 512)) % 512);
  return gzipSync(
    Buffer.concat([
      tarHeader('package/package.json', bytes.length),
      bytes,
      padding,
      Buffer.alloc(1024),
    ]),
    { level: 9, mtime: 0 },
  );
}

const sri = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
const archive = tarball({ name: 'pinned', version: '1.0.0' });
const archivePath = '/pinned/-/pinned-1.0.0.tgz';

/** mode: 'ok' | 'html' (200, not a tarball) | 'truncated' (half body, then reset). */
async function startRegistry(mode = 'ok') {
  const requests = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    requests.push(path);
    if (path !== archivePath) {
      // A packument read would land here: answer it, so a read is visible, not fatal.
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          name: 'pinned',
          'dist-tags': { latest: '1.0.0' },
          versions: {
            '1.0.0': {
              name: 'pinned',
              version: '1.0.0',
              dist: { tarball: '', integrity: sri(archive) },
            },
          },
        }),
      );
      return;
    }
    if (mode === 'html') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html>not a tarball</html>');
      return;
    }
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': archive.length,
    });
    if (mode === 'truncated') {
      response.write(archive.subarray(0, archive.length >> 1), () => response.socket?.destroy());
      return;
    }
    response.end(archive);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => server.close(),
  };
}

function cacheContentFiles(cacheDir) {
  const root = join(cacheDir, '_cacache', 'content-v2');
  if (!existsSync(root)) return 0;
  let count = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else count += 1;
    }
  };
  walk(root);
  return count;
}

async function runCase({ command, resolved, integrity = sri(archive), registry, extra = [] }) {
  const root = mkdtempSync(join(tmpdir(), 'rifty-cold-lock-'));
  const cacheDir = join(root, '.npm-cache');
  try {
    writeFileSync(
      join(root, 'package.json'),
      `${JSON.stringify({ name: 'cold', version: '1.0.0', private: true, dependencies: { pinned: '1.0.0' } })}\n`,
    );
    const lock = `${JSON.stringify(
      {
        name: 'cold',
        version: '1.0.0',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': { name: 'cold', version: '1.0.0', dependencies: { pinned: '1.0.0' } },
          'node_modules/pinned': { version: '1.0.0', resolved, integrity },
        },
      },
      null,
      2,
    )}\n`;
    writeFileSync(join(root, 'package-lock.json'), lock);
    let exit = 0;
    let stderr = '';
    try {
      const result = await execFileAsync(
        'npm',
        [
          command,
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--no-update-notifier',
          '--fetch-retries=0',
          '--loglevel=error',
          `--cache=${cacheDir}`,
          `--registry=${registry}`,
          ...extra,
        ],
        { cwd: root, encoding: 'utf8', timeout: 60_000 },
      );
      stderr = result.stderr;
    } catch (error) {
      exit = typeof error.code === 'number' ? error.code : -1;
      stderr = error.stderr ?? '';
    }
    const code = /npm error code (\S+)/.exec(stderr)?.[1] ?? null;
    return {
      exit,
      code,
      installed: existsSync(join(root, 'node_modules/pinned/package.json')),
      lockUnchanged: readFileSync(join(root, 'package-lock.json'), 'utf8') === lock,
      cacheContentFiles: cacheContentFiles(cacheDir),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const out = { node: process.version, cases: {} };
out.npm = (await execFileAsync('npm', ['--version'], { encoding: 'utf8' })).stdout.trim();
for (const command of ['ci', 'install']) {
  const registry = await startRegistry();
  const foreign = await startRegistry();
  const html = await startRegistry('html');
  const truncated = await startRegistry('truncated');
  const record = async (name, spec, servers) => {
    for (const server of servers) server.requests.length = 0;
    const result = await runCase({ command, ...spec });
    out.cases[`${command}:${name}`] = {
      ...result,
      requests: Object.fromEntries(servers.map((server) => [server.label, [...server.requests]])),
    };
  };
  registry.label = 'registry';
  foreign.label = 'foreign';
  html.label = 'html';
  truncated.label = 'truncated';
  // Lock resolved on the configured registry.
  await record(
    'plain',
    { resolved: `${registry.origin}${archivePath}`, registry: registry.origin },
    [registry],
  );
  // Lock written against the public registry (npm's replace-registry-host default).
  await record(
    'npmjs-resolved',
    { resolved: `https://registry.npmjs.org${archivePath}`, registry: registry.origin },
    [registry],
  );
  // Lock resolved on another origin than the configured registry.
  await record(
    'foreign-origin',
    { resolved: `${foreign.origin}${archivePath}`, registry: registry.origin },
    [registry, foreign],
  );
  await record(
    'integrity-mismatch',
    {
      resolved: `${registry.origin}${archivePath}`,
      integrity: sri(Buffer.from('other')),
      registry: registry.origin,
    },
    [registry],
  );
  await record('non-tarball', { resolved: `${html.origin}${archivePath}`, registry: html.origin }, [
    html,
  ]);
  await record(
    'truncated',
    { resolved: `${truncated.origin}${archivePath}`, registry: truncated.origin },
    [truncated],
  );
  await record(
    'offline',
    {
      resolved: `${registry.origin}${archivePath}`,
      registry: registry.origin,
      extra: ['--offline'],
    },
    [registry],
  );
  for (const server of [registry, foreign, html, truncated]) server.close();
}
writeFileSync(outputPath, `${JSON.stringify(out, null, 2)}\n`);
