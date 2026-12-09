/**
 * This machine's one login account (its passwd entry). `os.userInfo()`, the
 * `process.getuid()` family and a host's login environment (`USER`, `HOME`,
 * `SHELL`) read this record, so they cannot disagree.
 */
export const RIFTY_ACCOUNT = Object.freeze({
  username: 'rifty',
  uid: 1000,
  gid: 1000,
  shell: '/bin/sh',
  homedir: '/home/rifty',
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
