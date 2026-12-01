import { primordials } from '@riftydev/io';

// Own properties of an error the runtime builds while guest code may have replaced `Object.assign`.
/** Define an own data property; a null-prototype descriptor reads nothing a guest put on `Object.prototype`. */
export function defineData(target: object, key: PropertyKey, value: unknown, open = true): void {
  primordials.ObjectDefineProperty(target, key, {
    __proto__: null,
    value,
    writable: open,
    enumerable: open,
    configurable: open,
  } as PropertyDescriptor);
}

/** `error` with Node's `code`. */
export function withCode<E extends Error>(error: E, code: string): E {
  defineData(error, 'code', code);
  return error;
}
