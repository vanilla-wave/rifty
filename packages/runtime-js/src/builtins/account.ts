import { RIFTY_ACCOUNT } from './machine-identity.ts';

export { RIFTY_ACCOUNT, RIFTY_LOGIN_ENV } from './machine-identity.ts';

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
