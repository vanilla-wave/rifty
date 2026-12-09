import { type LinkViewOptions, mountedLinkRealm } from '@riftydev/vfs/internal';
import type { GuestLayout } from './guest-layout.ts';

/**
 * Owner-side link following (ADR-0596 §2): a link under a mount was written by the guest, so its
 * target is a guest path — read in the guest namespace of `layout` (the active project's; `null`:
 * none, the store's own namespace) and mapped back through its mounts.
 */
export function ownerLinkRealm(layout: () => GuestLayout | null): LinkViewOptions['realm'] {
  return (directory) => {
    const current = layout();
    return current === null ? null : mountedLinkRealm(current.mounts)(directory);
  };
}
