// Keep login data in the process identity entry's data-only chunk. The SDK reads it
// before boot and must not initialize the guest process or its streams.
/**
 * This machine's one login account (its passwd entry). `os.userInfo()`, the
 * `process.getuid()` family and a host's login environment (`USER`, `HOME`,
 * `SHELL`) read this record, so they cannot disagree.
 */
// Node's `os.userInfo()` key order.
export const RIFTY_ACCOUNT = Object.freeze({
  uid: 1000,
  gid: 1000,
  username: 'rifty',
  homedir: '/home/rifty',
  shell: '/bin/sh',
});

/**
 * A login session's environment on this machine: what a process started
 * without an explicit `env` inherits (the Workbench terminal, an SDK run).
 */
export const RIFTY_LOGIN_ENV: Readonly<Record<string, string>> = Object.freeze({
  HOME: RIFTY_ACCOUNT.homedir,
  USER: RIFTY_ACCOUNT.username,
  SHELL: RIFTY_ACCOUNT.shell,
  PATH: '/usr/local/bin:/usr/bin:/bin',
});

// TODO(backlog: runtime-js/process-versions-node-honesty) — version still impersonates Node.
const NODE_PROCESS_RELEASE_IDENTITY = Object.freeze({
  name: 'node',
  sourceUrl: 'https://nodejs.org/download/release/v24.0.0/node-v24.0.0.tar.gz',
  headersUrl: 'https://nodejs.org/download/release/v24.0.0/node-v24.0.0-headers.tar.gz',
} as const);

export const NODE_PROCESS_IDENTITY = Object.freeze({
  argv0: 'rifty',
  execPath: '/usr/local/bin/rifty',
  platform: 'rifty',
  arch: 'wasm32',
  version: 'v24.0.0',
  versions: Object.freeze({ node: '24.0.0', v8: '13.6.0', rifty: '0.0.0' }),
  release: NODE_PROCESS_RELEASE_IDENTITY,
  title: 'rifty',
} as const);
