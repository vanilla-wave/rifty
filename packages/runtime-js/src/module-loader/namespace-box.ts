/** A module namespace carried through a promise (Node's ModuleJob: `{ __proto__: null, module }`). */
export interface NamespaceBox {
  readonly namespace: Record<string, unknown>;
}

/**
 * Resolving a promise with the namespace itself calls its `then` export: a static import or
 * a program entry would run it (a hang if it never calls back). Only `import()` hands the
 * namespace to a promise, as Node does.
 */
export function boxNamespace(namespace: Record<string, unknown>): NamespaceBox {
  const box = Object.create(null) as { namespace: Record<string, unknown> };
  box.namespace = namespace;
  return box;
}
