import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Links + permission bits a project gains from a plain node program (ADR-0596), npm/pnpm-shaped.
 * Programs hold no `'` so each runs as one single-quoted `node -e` word in any tier's shell;
 * markers are split in source so a command echo never matches its output.
 */
const CLI_SOURCE = String.raw`#!/usr/bin/env node\nconsole.log(\"x-cli-\"+\"ran:\"+process.argv.slice(2).join(\",\"))\n`;

export const LINKS_SETUP_JS = [
  'const fs=require("fs");',
  'fs.mkdirSync("node_modules/x",{recursive:true});',
  'fs.mkdirSync("node_modules/.bin",{recursive:true});',
  'fs.mkdirSync("node_modules/.pnpm/foo@1.0.0/node_modules/foo",{recursive:true});',
  `fs.writeFileSync("node_modules/x/cli.js","${CLI_SOURCE}",{mode:0o755});`,
  'fs.writeFileSync("node_modules/.pnpm/foo@1.0.0/node_modules/foo/index.js","module.exports=\\"foo-real\\"\\n");',
  'fs.symlinkSync("../x/cli.js","node_modules/.bin/x");',
  'fs.symlinkSync(".pnpm/foo@1.0.0/node_modules/foo","node_modules/foo","dir");',
  'fs.writeFileSync("secret.txt","secret-body\\n",{mode:0o600});',
  'fs.writeFileSync("chmodded.txt","c\\n");',
  'fs.chmodSync("chmodded.txt",0o640);',
  'fs.symlinkSync("missing-target.txt","dangling");',
  // Renames of a link, of a directory holding one, of a link over a file (replica records).
  'fs.symlinkSync("secret.txt","to-rename");',
  'fs.renameSync("to-rename","renamed-link");',
  'fs.mkdirSync("bundle/.bin",{recursive:true});',
  'fs.symlinkSync("../../node_modules/x/cli.js","bundle/.bin/run");',
  'fs.renameSync("bundle","moved-bundle");',
  'fs.writeFileSync("replaced.txt","old\\n");',
  'fs.symlinkSync("secret.txt","over");',
  'fs.renameSync("over","replaced.txt");',
  'console.log("SETUP-"+"DONE");',
].join('');

export const LINKS_CHECK_JS = [
  'const fs=require("fs"),path=require("path");',
  'const m=p=>(fs.statSync(p).mode&0o777).toString(8);',
  'const r={',
  'bin:fs.readlinkSync("node_modules/.bin/x"),',
  'binIsLink:fs.lstatSync("node_modules/.bin/x").isSymbolicLink(),',
  'binMode:m("node_modules/.bin/x"),',
  'cliMode:m("node_modules/x/cli.js"),',
  'dir:fs.readlinkSync("node_modules/foo"),',
  'dirIsLink:fs.lstatSync("node_modules/foo").isSymbolicLink(),',
  'dirIsDir:fs.statSync("node_modules/foo").isDirectory(),',
  'dirReal:path.relative(process.cwd(),fs.realpathSync("node_modules/foo")),',
  'foo:require(path.resolve("node_modules/foo")),',
  'secretMode:m("secret.txt"),',
  'chmodMode:m("chmodded.txt"),',
  'dangling:fs.readlinkSync("dangling"),',
  'danglingIsLink:fs.lstatSync("dangling").isSymbolicLink(),',
  'danglingExists:fs.existsSync("dangling"),',
  'renamed:fs.readlinkSync("renamed-link"),',
  'movedBin:fs.readlinkSync("moved-bundle/.bin/run"),',
  'replaced:fs.readlinkSync("replaced.txt"),',
  'renamedGone:fs.existsSync("to-rename")||fs.existsSync("bundle")||fs.existsSync("over")',
  '};',
  'console.log("LINKS-"+"BEGIN"+JSON.stringify(r)+"LINKS-"+"END");',
].join('');

for (const program of [LINKS_SETUP_JS, LINKS_CHECK_JS])
  if (program.includes("'")) throw new Error('scenario program must stay single-quote free');

export const LINKS_SETUP_LINE = `node -e '${LINKS_SETUP_JS}'`;
export const LINKS_CHECK_LINE = `node -e '${LINKS_CHECK_JS}'`;
/** The `.bin` link run as a bare command, as a shell resolves an installed bin. */
export const LINKS_BIN_LINE = 'x a b';
export const LINKS_SETUP_MARKER = 'SETUP-DONE';
export const LINKS_BIN_OUTPUT = 'x-cli-ran:a,b';

/** What Linux + Node answer; the oracle run below must agree before rifty is judged. */
export const LINKS_EXPECTED = Object.freeze({
  bin: '../x/cli.js',
  binIsLink: true,
  binMode: '755',
  cliMode: '755',
  dir: '.pnpm/foo@1.0.0/node_modules/foo',
  dirIsLink: true,
  dirIsDir: true,
  dirReal: 'node_modules/.pnpm/foo@1.0.0/node_modules/foo',
  foo: 'foo-real',
  secretMode: '600',
  chmodMode: '640',
  dangling: 'missing-target.txt',
  danglingIsLink: true,
  danglingExists: false,
  renamed: 'secret.txt',
  movedBin: '../../node_modules/x/cli.js',
  replaced: 'secret.txt',
  renamedGone: false,
});

/** The check program's JSON out of terminal/stdout text (wrapping newlines dropped). */
export function parseLinksResult(text: string): unknown {
  const start = text.lastIndexOf('LINKS-BEGIN');
  const end = start < 0 ? -1 : text.indexOf('LINKS-END', start);
  if (start < 0 || end < 0) return null;
  return JSON.parse(text.slice(start + 'LINKS-BEGIN'.length, end).replace(/\r?\n/gu, ''));
}

/** Real Node on the host under umask 022: the same programs, the bin run by sh via PATH. */
export function runLinksOracle(): { readonly check: unknown; readonly bin: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rifty-links-oracle-'));
  try {
    const sh = (line: string) =>
      execFileSync('sh', ['-c', `umask 022 && ${line}`], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${join(dir, 'node_modules/.bin')}:${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
        },
      });
    if (!sh(LINKS_SETUP_LINE).includes(LINKS_SETUP_MARKER)) throw new Error('oracle setup failed');
    return { check: parseLinksResult(sh(LINKS_CHECK_LINE)), bin: sh(LINKS_BIN_LINE).trim() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
