/**
 * Node's `makeNodeErrorWithCode` (`ERR_INVALID_ARG_TYPE`) and `internal/validators` members the
 * generated Node-source modules read (url-legacy, path-node; ADR-0574).
 */
import { kIsNodeError } from '@riftydev/io/errors';
import { invalidArgTypeMessage } from './node-received.ts';

const objectCreate = Object.create;
const objectAssign = Object.assign;
const reflectDefineProperty = Reflect.defineProperty;
const reflectDeleteProperty = Reflect.deleteProperty;

/**
 * Node's `makeNodeErrorWithCode` shape: own `code`, `constructor` → the base, the realm's
 * `kIsNodeError` (its `Name [CODE]` stack header, ADR-0581), coded `toString`.
 */
export function nodeError<A extends unknown[]>(
  Base: TypeErrorConstructor | URIErrorConstructor,
  key: string,
  message: (self: Error, ...args: A) => string,
) {
  const Parent: ErrorConstructor = Base;
  return class NodeError extends Parent {
    code = key;
    constructor(...args: A) {
      // The message goes to `super` (V8 without Node's callback keeps the construction-time
      // message in its own format, ADR-0581); then Node's key order: `stack`, `code`, what the
      // message function sets, `message`.
      const fields = objectCreate(null) as Error;
      const text = message(fields, ...args);
      super(text);
      reflectDeleteProperty(this, 'message');
      objectAssign(this, fields);
      reflectDefineProperty(this, 'message', {
        value: text,
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }
    // Node's NodeError: `constructor` reads the base. A class cannot name an accessor `constructor`.
    // biome-ignore lint/complexity/useLiteralKeys: see above
    override get ['constructor']() {
      return Base;
    }
    get [kIsNodeError]() {
      return true;
    }
    override toString(): string {
      return `${this.name} [${key}]: ${this.message}`;
    }
  };
}

export const ERR_INVALID_ARG_TYPE = nodeError(
  TypeError,
  'ERR_INVALID_ARG_TYPE',
  (_: Error, name: string, expected: string | string[], actual: unknown) =>
    invalidArgTypeMessage(name, expected, actual),
);
export const validators = {
  validateString(value: unknown, name: string): void {
    if (typeof value !== 'string') throw new ERR_INVALID_ARG_TYPE(name, 'string', value);
  },
  /** Node's `validateObject` with its default options. */
  validateObject(value: unknown, name: string): void {
    if (value === null || Array.isArray(value) || typeof value !== 'object')
      throw new ERR_INVALID_ARG_TYPE(name, 'Object', value);
  },
};
