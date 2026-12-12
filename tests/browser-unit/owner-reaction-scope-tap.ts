/**
 * Page-boundary tap over owner→page frames: counts Project VFS state frames and
 * SCM frames as the page receives them. Observes delivery only; installed before
 * the Workbench opens so every owner port listener is seen.
 */
declare global {
  interface Window {
    __ownerFrames?: OwnerFrameTap;
  }
}

export interface OwnerFrameTap {
  readonly counts: Record<string, number>;
  /** Digest of the last `workbench:project-vfs-state` frame, revisions removed. */
  lastStateDigest: string | null;
  /** Digests of state frames seen since `mark()`. */
  stateDigests: string[];
  mark(): void;
}

export function installOwnerFrameTap(): void {
  const tap: OwnerFrameTap = {
    counts: {},
    lastStateDigest: null,
    stateDigests: [],
    mark() {
      for (const key of Object.keys(this.counts)) delete this.counts[key];
      this.stateDigests = [];
    },
  };
  window.__ownerFrames = tap;
  const digest = (value: unknown): string =>
    JSON.stringify(value, (key, inner) => {
      if (key === 'treeRevision' || key === 'fromTreeRevision') return undefined;
      return inner instanceof Uint8Array ? Array.from(inner) : inner;
    });
  const seen = new WeakSet<object>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > 4 || typeof value !== 'object' || value === null || seen.has(value)) return;
    seen.add(value);
    const type = (value as { readonly type?: unknown }).type;
    if (typeof type === 'string' && type.startsWith('workbench:')) {
      tap.counts[type] = (tap.counts[type] ?? 0) + 1;
      if (type === 'workbench:project-vfs-state') {
        const state = digest(value);
        tap.lastStateDigest = state;
        tap.stateDigests.push(state);
      }
      if (type === 'workbench:project-vfs-snapshot') {
        tap.lastStateDigest = digest({
          type: 'workbench:project-vfs-state',
          mutations: [],
          frame: (value as { readonly frame?: unknown }).frame,
        });
      }
    }
    for (const inner of Object.values(value)) visit(inner, depth + 1);
  };
  const onMessage = (event: Event): void => {
    if (event instanceof MessageEvent) visit(event.data, 0);
  };
  const original = EventTarget.prototype.addEventListener;
  const tapped = new WeakSet<EventTarget>();
  const attach = (target: EventTarget): void => {
    if (tapped.has(target)) return;
    tapped.add(target);
    original.call(target, 'message', onMessage);
  };
  EventTarget.prototype.addEventListener = function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === 'message' && (this instanceof MessagePort || this instanceof Worker)) {
      attach(this);
    }
    return original.call(this, type, listener, options);
  };
  for (const proto of [MessagePort.prototype, Worker.prototype]) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'onmessage');
    if (descriptor?.set === undefined) continue;
    const set = descriptor.set;
    Object.defineProperty(proto, 'onmessage', {
      ...descriptor,
      set(this: EventTarget, handler: unknown) {
        attach(this);
        set.call(this, handler);
      },
    });
  }
}
