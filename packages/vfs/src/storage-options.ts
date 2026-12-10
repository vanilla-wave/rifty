/** Pure VFS storage option validation — zero backend/OPFS imports so main-thread SDK bundles stay lean. */

export interface VfsStorageOptions {
  readonly namespace?: string;
  readonly persistence?: 'required' | 'preferred' | 'ephemeral';
}

/** One literal native component; omission keeps the historical origin root. */
export function validateStorageNamespace(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    /[\0/\\]/.test(value) ||
    value === '.' ||
    value === '..'
  )
    throw new TypeError('storage.namespace must be one non-empty literal OPFS directory component');
  return value;
}

export function captureVfsStorageOptions(value: unknown): VfsStorageOptions | undefined {
  if (value === undefined) return undefined;
  if (
    value === null ||
    typeof value !== 'object' ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw new TypeError('storage must be a plain object');
  const fields = Object.getOwnPropertyDescriptors(value);
  if (
    Reflect.ownKeys(fields).some((key) => key !== 'namespace' && key !== 'persistence') ||
    Object.values(fields).some((field) => !('value' in field))
  )
    throw new TypeError('storage has unsupported fields');
  const namespace = validateStorageNamespace(fields.namespace?.value);
  const persistence: unknown =
    fields.persistence?.value === undefined ? 'preferred' : fields.persistence.value;
  if (persistence !== 'required' && persistence !== 'preferred' && persistence !== 'ephemeral')
    throw new TypeError('storage.persistence must be required, preferred or ephemeral');
  return Object.freeze({ persistence, ...(namespace === undefined ? {} : { namespace }) });
}
