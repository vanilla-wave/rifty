/**
 * The realm's one owner of `Error.prepareStackTrace` (ADR-0581). A realm rifty
 * owns gets Node 24's default hook (`internal/bootstrap/realm`
 * `setupPrepareStackTrace`): a writable, non-enumerable data property holding
 * `ErrorPrepareStackTrace`, which V8 calls on a stack's first read, so the
 * header reads `name`/`message` then, and an error with the realm's
 * `kIsNodeError` reads `Name [CODE]: message`. A realm with the slot already
 * (Node's own: the in-process host) is left as it is.
 *
 * Once a `vm` offset script ran (ADR-0450) the slot becomes an accessor that
 * hands every hook projected CallSites; the ADR-0136 window reads and writes
 * the slot through {@link readPrepareStackTrace} / {@link writePrepareStackTrace}.
 *
 * Realm-wide, not module-wide: a production realm can load two bundles with a
 * copy of this module each (kernel worker + node-entry); the first copy's owner
 * is published under a registry symbol and every later copy delegates to it.
 */
import { kIsNodeError } from '@riftydev/io/errors';

type StackHook = (this: unknown, error: unknown, trace: unknown) => unknown;
type Projection = (trace: unknown) => unknown;

interface StackHookOwner {
  readonly install: () => void;
  readonly format: (error: object, trace: readonly unknown[]) => string;
  readonly read: () => unknown;
  readonly write: (value: unknown) => void;
  readonly installProjection: (projection: Projection) => boolean;
}

const OWNER = Symbol.for('rifty.runtime-js.error-stack-hook.v1');

const owner: StackHookOwner =
  (Reflect.get(globalThis, OWNER) as StackHookOwner | undefined) ?? publish(createOwner());

function publish(created: StackHookOwner): StackHookOwner {
  Reflect.defineProperty(globalThis, OWNER, {
    value: created,
    configurable: false,
    enumerable: false,
    writable: false,
  });
  return created;
}

/** Node's fallback where the slot holds no function (`prepareStackTraceCallback`). */
export function formatStackTrace(error: object, trace: readonly unknown[]): string {
  return owner.format(error, trace);
}

/** Before guest code in every realm rifty creates; idempotent, a realm with the slot keeps it. */
export function installRealmStackHook(): void {
  owner.install();
}

/** The hook as assigned (projection wrappers unwrapped). */
export function readPrepareStackTrace(): unknown {
  return owner.read();
}

/** Assign the hook (`undefined` clears it) without removing the accessor. */
export function writePrepareStackTrace(value: unknown): void {
  owner.write(value);
}

/**
 * (Re)install ADR-0450's accessor, keeping the hook the slot holds now; `false`
 * when `Error` refuses it (frozen). The realm default stays the value read back.
 */
export function installStackProjection(projection: Projection): boolean {
  return owner.installProjection(projection);
}

function createOwner(): StackHookOwner {
  const ErrorCtor = Error as unknown as { prepareStackTrace?: unknown };
  const apply = Reflect.apply;
  const defineProperty = Reflect.defineProperty;
  const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  const ErrorPrototypeToString = Error.prototype.toString;
  const ArrayPrototypeJoin = Array.prototype.join;

  /** ADR-0450's CallSite projection, set by the first offset script. */
  let project: Projection | undefined;

  /** Node v24.16.0 `lib/internal/errors.js` `defaultPrepareStackTrace` over projected CallSites. */
  function defaultPrepareStackTrace(error: object, rawTrace: readonly unknown[]): string {
    const trace = (project === undefined ? rawTrace : project(rawTrace)) as readonly unknown[];
    let errorString: string;
    if (kIsNodeError in error) {
      const { name, code, message } = error as unknown as Record<string, unknown>;
      errorString = `${name} [${code}]: ${message}`;
    } else {
      errorString = apply(ErrorPrototypeToString, error, []) as string;
    }
    if (trace.length === 0) {
      return errorString;
    }
    return `${errorString}\n    at ${apply(ArrayPrototypeJoin, trace, ['\n    at '])}`;
  }

  // Node's `ErrorPrepareStackTrace`, strict, its source text included (`String(fn)`): Node's
  // `internalPrepareStackTrace` is the default without source maps (named gap, ADR-0581).
  const ErrorPrepareStackTrace = new Function(
    'internalPrepareStackTrace',
    "'use strict'; return function ErrorPrepareStackTrace(error, trace) {\n  return internalPrepareStackTrace(error, trace);\n}",
  )(defaultPrepareStackTrace) as StackHook;

  // --- ADR-0450: the accessor an offset script installs ---
  /** Unwrapped value the guest last assigned (`undefined`: the default). */
  let assigned: unknown;
  const wrapperOf = new WeakMap<object, StackHook>();
  const hookOf = new WeakMap<object, unknown>();

  const getPrepareStackTrace = (): unknown =>
    typeof assigned === 'function' ? wrapperFor(assigned as StackHook) : ErrorPrepareStackTrace;
  const setPrepareStackTrace = (value: unknown): void => {
    assigned = unwrap(value);
  };
  const isAccessorInstalled = (): boolean =>
    getOwnPropertyDescriptor(ErrorCtor, 'prepareStackTrace')?.get === getPrepareStackTrace;

  function unwrap(value: unknown): unknown {
    if (value === ErrorPrepareStackTrace) return undefined;
    if (typeof value === 'function' && hookOf.has(value)) return hookOf.get(value);
    return value;
  }

  function wrapperFor(hook: StackHook): StackHook {
    let wrapper = wrapperOf.get(hook);
    if (!wrapper) {
      wrapper = function prepareStackTrace(this: unknown, error: unknown, trace: unknown) {
        return apply(hook, this, [error, project === undefined ? trace : project(trace)]);
      };
      wrapperOf.set(hook, wrapper);
      hookOf.set(wrapper, hook);
    }
    return wrapper;
  }

  return {
    format: defaultPrepareStackTrace,
    install() {
      if (getOwnPropertyDescriptor(ErrorCtor, 'prepareStackTrace') !== undefined) return;
      defineProperty(ErrorCtor, 'prepareStackTrace', {
        __proto__: null,
        writable: true,
        enumerable: false,
        configurable: true,
        value: ErrorPrepareStackTrace,
      } as PropertyDescriptor);
    },
    read: () => (isAccessorInstalled() ? assigned : ErrorCtor.prepareStackTrace),
    write(value) {
      if (isAccessorInstalled()) {
        assigned = value;
        return;
      }
      if (value === undefined) Reflect.deleteProperty(ErrorCtor, 'prepareStackTrace');
      else ErrorCtor.prepareStackTrace = value;
    },
    installProjection(projection) {
      if (isAccessorInstalled()) return true;
      const current = unwrap(ErrorCtor.prepareStackTrace);
      const installed = defineProperty(ErrorCtor, 'prepareStackTrace', {
        configurable: true,
        enumerable: false,
        get: getPrepareStackTrace,
        set: setPrepareStackTrace,
      });
      if (!installed) return false;
      assigned = current;
      project = projection;
      return true;
    },
  };
}
