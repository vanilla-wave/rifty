import { type LinkMount, type LinkViewOptions, mountedLinkRealm } from '@riftydev/vfs/internal';
import type { GuestLayout } from './guest-layout.ts';

/** `layout`'s mounts as link realm mounts: the project's top-level `.rifty` is not in the guest namespace (ADR-0280). */
export function linkMounts(layout: GuestLayout): readonly LinkMount[] {
  return layout.mounts.map(({ guest, owner, area }) =>
    area === 'project' ? { guest, owner, reserved: ['.rifty'] } : { guest, owner },
  );
}

/**
 * Owner-side link following (ADR-0596 §2): a link under a mount was written by the guest, so its
 * target is a guest path — read in the guest namespace of `layout` (the active project's; `null`:
 * none, the store's own namespace) and mapped back through its mounts.
 */
export function ownerLinkRealm(layout: () => GuestLayout | null): LinkViewOptions['realm'] {
  return (directory) => {
    const current = layout();
    return current === null ? null : mountedLinkRealm(linkMounts(current))(directory);
  };
}
