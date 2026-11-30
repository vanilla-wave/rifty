/** Own properties of an error the runtime builds while guest code may have replaced `Object.assign`. */
const defineProperty = Object.defineProperty;

/** Define an own data property whatever sits on the prototypes. */
export function defineData(target: object, key: string, value: unknown): void {
  defineProperty(target, key, {
    // Null prototype: no descriptor field a guest put on `Object.prototype`.
    __proto__: null,
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  } as PropertyDescriptor);
}

/** `error` with Node's `code`. */
export function withCode<E extends Error>(error: E, code: string): E {
  defineData(error, 'code', code);
  return error;
}
