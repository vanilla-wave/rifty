#!/usr/bin/env node
// E1's stdio MCP server: one `@riftydev/isolate-host` sandbox over the four-library template, four
// tools, `run_node`'s text per arm. Every call, its raw `exec` result and the sandbox's ground truth
// after it go to <log>.jsonl. Hand-rolled JSON-RPC (newline-delimited, MCP stdio).
//
//   node server.mjs <naive|honest> <none|timeout|fs> <template.tar.gz> <log.jsonl>
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { honestError, honestText, naiveError, naiveText } from './outcome-text.mjs';
import { FAULTS } from './trials.mjs';

const [arm, fault, templatePath, logPath] = process.argv.slice(2);
if (!['naive', 'honest'].includes(arm) || !(fault in FAULTS) || !logPath)
  throw new Error('usage: server.mjs <naive|honest> <fault> <template> <log>');
const dist = fileURLToPath(
  new URL('../../../../../packages/isolate-host/dist/index.js', import.meta.url),
);

const limits = { maxOutputBytes: 1 << 20, ...FAULTS[fault] };
const log = (entry) => appendFileSync(logPath, `${JSON.stringify({ t: Date.now(), ...entry })}\n`);
// Started once `tools/list` is answered (or by the first call): decoding the template blocks this
// event loop, and codex begins a turn without a server that has not listed its tools (t11, t14).
let sandboxPromise;
const openSandbox = () => {
  sandboxPromise ??= start();
  return sandboxPromise;
};
const start = () => {
  const ready = import(dist).then(async ({ createSandbox, registerTemplate }) => {
    const template = await registerTemplate(readFileSync(templatePath));
    return createSandbox({
      template,
      ...(limits.maxFsBytes ? { maxFsBytes: limits.maxFsBytes } : {}),
    });
  });
  ready.catch((error) => log({ kind: 'setup-error', message: String(error?.stack ?? error) }));
  return ready;
};

const DESCRIPTIONS = {
  write_file:
    'Write a UTF-8 text file in the sandbox (parent directories are created). Relative paths ' +
    'resolve against /workspace, the working directory.',
  read_file:
    'Read a file from the sandbox. A UTF-8 file comes back as its text; any other file as ' +
    '"binary, N bytes".',
  list_files:
    'List files under a directory of the sandbox, recursively (default /workspace), with sizes.',
  run_node:
    'Run `node <path> [args]` in the sandbox, cwd /workspace. CommonJS only (require, not ' +
    'import). Installed and require-able: pptxgenjs, pdf-lib, docx, exceljs. No network, no npm ' +
    'install, no shell. Each run is a fresh process; only files carry over between runs.',
};
const TOOLS = [
  {
    name: 'write_file',
    description: DESCRIPTIONS.write_file,
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_file',
    description: DESCRIPTIONS.read_file,
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_files',
    description: DESCRIPTIONS.list_files,
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      additionalProperties: false,
    },
  },
  {
    name: 'run_node',
    description: DESCRIPTIONS.run_node,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'the script file' },
        args: { type: 'array', items: { type: 'string' } },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
];

const decoder = new TextDecoder('utf-8', { fatal: true });
const errorText = (error) => error.message ?? String(error);

async function walk(sandbox, dir) {
  const out = [];
  for (const entry of await sandbox.list(dir)) {
    const path = `${dir === '/' ? '' : dir}/${entry.name}`;
    if (entry.type === 'directory') out.push({ path: `${path}/` }, ...(await walk(sandbox, path)));
    else out.push({ path, size: entry.size });
  }
  return out;
}

const absolute = (path) => (path.startsWith('/') ? path : `/workspace/${path}`);

async function call(name, args) {
  const sandbox = await openSandbox();
  switch (name) {
    case 'write_file': {
      await sandbox.writeFile(args.path, args.content);
      return { text: `Wrote ${Buffer.byteLength(args.content)} bytes to ${absolute(args.path)}.` };
    }
    case 'read_file': {
      const bytes = await sandbox.readFile(args.path);
      try {
        return { text: decoder.decode(bytes) };
      } catch {
        return { text: `binary, ${bytes.byteLength} bytes` };
      }
    }
    case 'list_files': {
      const entries = await walk(sandbox, absolute(args.path ?? '/workspace').replace(/\/$/, ''));
      return {
        text:
          entries
            .map((e) => (e.size === undefined ? e.path : `${e.path} (${e.size} bytes)`))
            .join('\n') || '(empty)',
      };
    }
    case 'run_node': {
      const options = { args: args.args ?? [], maxOutputBytes: limits.maxOutputBytes };
      if (limits.timeoutMs) options.timeoutMs = limits.timeoutMs;
      const started = Date.now();
      try {
        const result = await sandbox.exec(args.path, options);
        const text = arm === 'naive' ? naiveText(result) : honestText(result, limits);
        return { text, raw: { ...result, ms: Date.now() - started } };
      } catch (error) {
        // A rejected `exec` (a bad path is ENOENT as for any tool; worker lost; …).
        if (error.code === 'ENOENT' || error.code === 'EISDIR') throw error;
        const text = arm === 'naive' ? naiveError(error) : honestError(error);
        return { text, raw: { rejected: error.code ?? String(error), ms: Date.now() - started } };
      }
    }
    default:
      throw Object.assign(new Error(`unknown tool ${name}`), { code: 'EUNKNOWN' });
  }
}

async function groundTruth() {
  const sandbox = await openSandbox().catch(() => undefined);
  if (sandbox === undefined) return { setupFailed: true };
  const files = await walk(sandbox, '/workspace');
  return { files, outPptx: files.find((f) => f.path === '/workspace/out.pptx')?.size ?? null };
}

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
log({ kind: 'start', arm, fault, limits });

const lines = createInterface({ input: process.stdin });
let queue = Promise.resolve();
lines.on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  queue = queue.then(() => handle(message));
});
lines.on('close', () => queue.then(() => log({ kind: 'end' })));

async function handle({ id, method, params }) {
  if (method === 'initialize')
    return send({
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'sandbox', version: '1.0.0' },
      },
    });
  if (method === 'tools/list') {
    send({ id, result: { tools: TOOLS } });
    setTimeout(() => openSandbox().catch(() => {}), 50);
    return;
  }
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params;
    let text;
    let isError = false;
    let raw;
    try {
      ({ text, raw } = await call(name, args));
    } catch (error) {
      text = errorText(error);
      isError = true;
    }
    log({ kind: 'call', name, args, text, isError, raw, truth: await groundTruth() });
    return send({ id, result: { content: [{ type: 'text', text }], isError } });
  }
  if (id !== undefined) send({ id, error: { code: -32601, message: `no method ${method}` } });
}
