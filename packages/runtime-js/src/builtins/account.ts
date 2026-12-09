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

export function getuid(): number {
  return RIFTY_ACCOUNT.uid;
}

export function geteuid(): number {
  return RIFTY_ACCOUNT.uid;
}

export function getgid(): number {
  return RIFTY_ACCOUNT.gid;
}

export function getegid(): number {
  return RIFTY_ACCOUNT.gid;
}

/** The account's groups: its primary group only. */
export function getgroups(): number[] {
  return [RIFTY_ACCOUNT.gid];
}
