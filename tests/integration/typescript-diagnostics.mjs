// A TypeScript type check in a child process. `ts.createProgram` is sync: in-process it blocks the
// row's timer, which Vitest arms only after the body's sync prefix (`Promise.race([fn(), timer])`),
// so a slow or hung compile stays green past its bound. Awaiting the child keeps the timer live;
// `afterEach(killTypeChecks)` kills a timed-out row's child.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const self = fileURLToPath(import.meta.url);
const children = new Set();

export function killTypeChecks() {
  for (const child of children) child.kill('SIGKILL');
  children.clear();
}

export async function typeCheckInChild(spec) {
  const child = spawn(process.execPath, [self], { stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(child);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (s) => {
    stdout += s;
  });
  child.stderr.setEncoding('utf8').on('data', (s) => {
    stderr += s;
  });
  child.stdin.end(JSON.stringify(spec));
  try {
    const [code] = await once(child, 'close');
    if (code !== 0) throw new Error(`type check exited ${String(code)}: ${stderr}`);
  } finally {
    children.delete(child);
  }
  return JSON.parse(stdout);
}

function typeCheck({ rootNames, options, sources = {} }) {
  const virtual = new Map(Object.entries(sources).map(([file, text]) => [resolve(file), text]));
  const host = ts.createCompilerHost(options);
  const { readFile, fileExists, getSourceFile } = host;
  host.readFile = (file) => virtual.get(resolve(file)) ?? readFile.call(host, file);
  host.fileExists = (file) => virtual.has(resolve(file)) || fileExists.call(host, file);
  host.getSourceFile = (file, version, ...rest) => {
    const text = virtual.get(resolve(file));
    return text === undefined
      ? getSourceFile.call(host, file, version, ...rest)
      : ts.createSourceFile(file, text, version, true);
  };
  const program = ts.createProgram({ rootNames, options, host });
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => ({
    code: diagnostic.code,
    file: diagnostic.file?.fileName,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
  }));
}

if (process.argv[1] === self) {
  let input = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
  process.stdout.write(JSON.stringify(typeCheck(JSON.parse(input))));
}
