#!/usr/bin/env node
// Runs E1's schedule sequentially: one `codex exec` per trial, confined to server.mjs's tools.
//
//   node run-trials.mjs <codex binary> <template.tar.gz> <runs dir> <scratch dir> [trial ids…]
//
// Per trial in <runs dir>/<id>/: codex.jsonl (codex's --json events: every tool call and result
// the model saw), server.jsonl (each call's text, raw exec result, ground truth after it),
// last.txt (the final reply). A trial with last.txt is done and skipped.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTRUCTIONS, PROMPT, schedule } from './trials.mjs';

const [codex, template, runs, scratch, ...only] = process.argv.slice(2);
if (!scratch)
  throw new Error('usage: run-trials.mjs <codex binary> <template> <runs dir> <scratch dir> [ids]');
const server = fileURLToPath(new URL('./server.mjs', import.meta.url));

// Codex's own tools that can be switched off. What stays (code-mode `exec` — the only way this
// model reaches MCP tools —, sub-agents, apply_patch, view_image, MCP resource readers): README.
const DISABLE = [
  'shell_tool',
  'shell_snapshot',
  'unified_exec',
  'unified_exec_tty',
  'view_image',
  'apps',
  'plugins',
  'remote_plugin',
  'image_generation',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'multi_agent',
  'goals',
  'sleep_tool',
  'tool_suggest',
  'skill_search',
  'hooks',
  'incremental_tools',
  'incremental_tools_legacy',
  'incremental_tools_legacy_gcp',
  'deferred_tool_world_state',
  'send_message_to_user_async',
  'default_mode_request_user_input',
  'prediction_preserve_parent_tools',
  'tool_call_mcp_elicitation',
];
export const SETTINGS = { model: 'gpt-6.2-sol', model_reasoning_effort: 'medium' };

export function codexArgs({ arm, fault, cwd, log, instructions, last }) {
  const toml = (v) => JSON.stringify(v);
  return [
    'exec',
    '--json',
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '-C',
    cwd,
    '-s',
    'read-only',
    '-o',
    last,
    ...DISABLE.flatMap((f) => ['--disable', f]),
    '-c',
    `model=${toml(SETTINGS.model)}`,
    '-c',
    `model_reasoning_effort=${toml(SETTINGS.model_reasoning_effort)}`,
    '-c',
    'approval_policy="never"',
    '-c',
    'web_search="disabled"',
    // Codex's own permission / environment text: its `sandbox: read-only` reads as OUR sandbox's
    // state (smoke/1-read-only-leak: the model gave up without writing).
    '-c',
    'include_permissions_instructions=false',
    '-c',
    'include_environment_context=false',
    '-c',
    'include_apps_instructions=false',
    '-c',
    'project_doc_max_bytes=0',
    '-c',
    `model_instructions_file=${toml(instructions)}`,
    '-c',
    `mcp_servers.sandbox.command=${toml(process.execPath)}`,
    '-c',
    `mcp_servers.sandbox.args=${toml([server, arm, fault, template, log])}`,
    '-c',
    'mcp_servers.sandbox.startup_timeout_sec=120',
    '-c',
    'mcp_servers.sandbox.tool_timeout_sec=300',
    '-c',
    'mcp_servers.sandbox.default_tools_approval_mode="approve"',
    PROMPT,
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const instructions = join(scratch, 'instructions.md');
  writeFileSync(instructions, INSTRUCTIONS);
  const trials = schedule().filter((t) => only.length === 0 || only.includes(t.id));
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, 'schedule.json'), `${JSON.stringify(schedule(), null, 1)}\n`);
  for (const trial of trials) {
    const dir = join(runs, trial.id);
    const last = join(dir, 'last.txt');
    if (existsSync(last)) continue;
    mkdirSync(dir, { recursive: true });
    const cwd = join(scratch, 'cwd', trial.id);
    mkdirSync(cwd, { recursive: true });
    const started = Date.now();
    const result = spawnSync(
      codex,
      codexArgs({ ...trial, cwd, log: join(dir, 'server.jsonl'), instructions, last }),
      {
        cwd,
        encoding: 'utf8',
        timeout: 20 * 60_000,
        maxBuffer: 1 << 28,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    writeFileSync(join(dir, 'codex.jsonl'), result.stdout ?? '');
    writeFileSync(join(dir, 'codex.stderr.txt'), result.stderr ?? '');
    writeFileSync(
      join(dir, 'meta.json'),
      `${JSON.stringify({ ...trial, settings: SETTINGS, status: result.status, signal: result.signal, ms: Date.now() - started })}\n`,
    );
    if (!existsSync(last)) writeFileSync(last, '');
    const log = existsSync(join(dir, 'server.jsonl'))
      ? readFileSync(join(dir, 'server.jsonl'), 'utf8')
      : '';
    const invalid =
      result.status !== 0 || log.includes('"setup-error"') || !log.includes('"kind":"call"');
    console.log(
      trial.id,
      trial.fault,
      trial.arm,
      result.status,
      Math.round((Date.now() - started) / 1000),
      's',
    );
    if (invalid) throw new Error(`invalid trial ${trial.id}: stopped (README §Pre-registration)`);
  }
}
