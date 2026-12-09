import type { ParityCase } from '../../src/types.ts';

/**
 * `node:path/win32` / bare `path/win32` (execa imports the subpath) and `path.win32`'s Windows
 * semantics on a POSIX host, from Node's own `lib/path.js`. `resolve` of a relative path reads
 * the cwd, so only its rooted forms are printed.
 */
const c: ParityCase = {
  code: `
    const path = require('node:path');
    const mod = require('node:module');
    function probe(label, fn) {
      try {
        console.log(label, JSON.stringify(fn()));
      } catch (error) {
        console.log(label, 'threw', error.code ?? error.name, error.message);
      }
    }
    const w = path.win32;
    probe('node:path/win32', () => require('node:path/win32') === w);
    probe('path/win32', () => require('path/win32') === w);
    probe('identity', () => [w === path.posix, w.win32 === w, w.posix === path.posix]);
    probe('isBuiltin', () => [mod.isBuiltin('node:path/win32'), mod.isBuiltin('path/win32')]);
    probe('builtinModules', () => mod.builtinModules.includes('path/win32'));
    probe('sep', () => [w.sep, w.delimiter]);
    probe('join', () => [w.join('a', 'b'), w.join('C:\\\\x', '..', 'y/z'), w.join('//server/share', 'f')]);
    probe('normalize', () => [w.normalize('C:/a//b\\\\..\\\\c/'), w.normalize('\\\\\\\\?\\\\C:\\\\x'), w.normalize('C:')]);
    probe('resolve', () => [w.resolve('C:\\\\a', 'b', '..\\\\c'), w.resolve('D:\\\\', 'x'), w.resolve('\\\\\\\\srv\\\\sh\\\\d', 'e')]);
    probe('isAbsolute', () => ['C:\\\\', 'C:', '\\\\x', 'x/y', '//s/h'].map((p) => w.isAbsolute(p)));
    probe('relative', () => [w.relative('C:\\\\a\\\\b', 'C:\\\\a\\\\c\\\\d'), w.relative('C:\\\\a', 'D:\\\\b')]);
    probe('dirname', () => ['C:\\\\a\\\\b', 'C:\\\\', '\\\\\\\\srv\\\\sh\\\\x', 'a/b/'].map((p) => w.dirname(p)));
    probe('basename', () => [w.basename('C:\\\\a\\\\b.txt'), w.basename('C:\\\\a\\\\b.txt', '.txt'), w.basename('a/b/')]);
    probe('extname', () => ['a.b.c', 'C:\\\\x\\\\.rc', 'y.'].map((p) => w.extname(p)));
    probe('parse', () => w.parse('C:\\\\dir\\\\file.ext'));
    probe('format', () => w.format({ root: 'C:\\\\', dir: 'C:\\\\d', name: 'f', ext: 'e' }));
    probe('toNamespacedPath', () => [w.toNamespacedPath('C:\\\\a'), w.toNamespacedPath('\\\\\\\\s\\\\h\\\\x'), w._makeLong === w.toNamespacedPath]);
    probe('reserved', () => [w.normalize('CON:x'), w.join('COM1:', 'y')]);
    probe('join-arg', () => w.join('a', 1));
    probe('format-arg', () => w.format(null));
    probe('matchesGlob-type', () => typeof w.matchesGlob);
  `,
  expected: [
    'node:path/win32 true',
    'path/win32 true',
    'identity [false,true,true]',
    'isBuiltin [true,true]',
    'builtinModules true',
    'sep ["\\\\",";"]',
    'join ["a\\\\b","C:\\\\y\\\\z","\\\\\\\\server\\\\share\\\\f"]',
    'normalize ["C:\\\\a\\\\c\\\\","\\\\\\\\?\\\\C:\\\\x","C:."]',
    'resolve ["C:\\\\a\\\\c","D:\\\\x","\\\\\\\\srv\\\\sh\\\\d\\\\e"]',
    'isAbsolute [true,false,true,false,true]',
    'relative ["..\\\\c\\\\d","D:\\\\b"]',
    'dirname ["C:\\\\a","C:\\\\","\\\\\\\\srv\\\\sh\\\\","a"]',
    'basename ["b.txt","b","b"]',
    'extname [".c","","."]',
    'parse {"root":"C:\\\\","dir":"C:\\\\dir","base":"file.ext","ext":".ext","name":"file"}',
    'format "C:\\\\d\\\\f.e"',
    'toNamespacedPath ["\\\\\\\\?\\\\C:\\\\a","\\\\\\\\?\\\\UNC\\\\s\\\\h\\\\x",true]',
    'reserved [".\\\\CON:x","COM1:\\\\y"]',
    'join-arg threw ERR_INVALID_ARG_TYPE The "path" argument must be of type string. Received type number (1)',
    'format-arg threw ERR_INVALID_ARG_TYPE The "pathObject" argument must be of type object. Received null',
    'matchesGlob-type "function"',
  ].join('\n'),
};

export default c;
