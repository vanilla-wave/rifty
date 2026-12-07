// The pinned wasm toolchain shared by the wasm generators (ADR-0573: generate-zlib-wasm.mjs;
// ADR-0590: generate-ada-wasm.mjs): sha256-checked downloads into one cache, unpacked once per
// member set, wasi-sdk's clang and binaryen's wasm-opt.js. Pins are each generator's sources.json.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// wasi-libc (pinned by wasi-sdk's VERSION) is linked in: malloc/calloc/free (dlmalloc, CC0) and
// memcpy/memset (musl, MIT). Its LICENSE and musl's COPYRIGHT (MIT part) at wasi-libc 2e6fb9d8ee0c;
// the toolchain tarball carries neither.
export const WASI_LIBC_LICENSE = `wasi-libc as a whole is multi-licensed under the
Apache License v2.0 with LLVM Exceptions, the Apache License v2.0, and
the MIT License. See the LICENSE-APACHE-LLVM, LICENSE-APACHE and LICENSE-MIT
files, respectively, for details.

Portions of this software are derived from third-party works covered by
their own licenses:

dlmalloc/                     - CC0; see the notice in malloc.c for details
emmalloc/                     - MIT; see the notice in emmalloc.c for details
libc-bottom-half/cloudlibc/   - BSD-2-Clause; see the LICENSE file for details
libc-top-half/musl/           - MIT; see the COPYRIGHT file for details
fts/musl-fts/                 - BSD-3-Clause; see the COPYING file for details

wasi-libc's changes to these files are multi-licensed under the
Apache License v2.0 with LLVM Exceptions, the Apache License v2.0,
the MIT License, and the original licenses of the third-party works.

musl as a whole is licensed under the following standard MIT license:

----------------------------------------------------------------------
Copyright © 2005-2020 Rich Felker, et al.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
----------------------------------------------------------------------
`;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const sh = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: 'pipe', ...opts });

function fileSha(path) {
  return new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('end', () => res(h.digest('hex')))
      .on('error', rej);
  });
}

/** wasi-sdk's VERSION file → one line (release, llvm, wasi-libc commits). */
function describe(text) {
  const [release, ...rest] = text.trim().split('\n');
  const f = Object.fromEntries(rest.map((l) => l.split(': ')));
  return `wasi-sdk ${release} (llvm ${f['llvm-version']} ${f.llvm}, wasi-libc ${f['wasi-libc']})`;
}

/** `label` names errors; `cache` holds `dl/` (archives) and `x/` (unpacked trees). */
export function wasmToolchain({ cache, pins, label }) {
  /** Download once into the cache; the sha256 is checked before anything reads the file. */
  async function fetchPinned({ url, sha256: want }) {
    const name = url.slice(url.lastIndexOf('/') + 1);
    const file = join(cache, 'dl', `${want}-${name}`);
    if (!existsSync(file)) {
      await mkdir(dirname(file), { recursive: true });
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${label}: ${url} → HTTP ${res.status}`);
      const part = `${file}.part`;
      await writeFile(part, Buffer.from(await res.arrayBuffer()));
      await rename(part, file);
    }
    const got = await fileSha(file);
    if (got !== want) {
      await rm(file, { force: true });
      throw new Error(`${label}: ${name} sha256 ${got}, pinned ${want}`);
    }
    return file;
  }

  /** `key` names the unpacked tree: one per archive and member set. */
  async function unpackOnce(tarball, key, members) {
    const dir = join(cache, 'x', key);
    if (!existsSync(join(dir, '.done'))) {
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      sh('tar', ['xf', tarball, '-C', dir, ...members]);
      await writeFile(join(dir, '.done'), '');
    }
    return dir;
  }

  async function toolchain() {
    const host = `${process.platform}-${process.arch}`;
    const pin = pins.toolchain.hosts[host];
    if (!pin) throw new Error(`${label}: no pinned ${pins.toolchain.release} for ${host}`);
    const dir = await unpackOnce(await fetchPinned(pin), pin.sha256, []);
    const [root] = (await readdir(dir)).filter((n) => n.startsWith('wasi-sdk-'));
    return {
      clang: join(dir, root, 'bin/clang'),
      clangxx: join(dir, root, 'bin/clang++'),
      sysroot: join(dir, root, 'share/wasi-sysroot'),
      version: describe(await readFile(join(dir, root, 'VERSION'), 'utf8')),
    };
  }

  async function binaryen() {
    const dir = await unpackOnce(await fetchPinned(pins.binaryen), pins.binaryen.sha256, []);
    const wasmOpt = join(dir, `binaryen-${pins.binaryen.release}`, 'wasm-opt.js');
    const version = sh(process.execPath, [wasmOpt, '--version'], { env: {} }).toString().trim();
    return { wasmOpt, version };
  }

  return { fetchPinned, unpackOnce, toolchain, binaryen };
}
