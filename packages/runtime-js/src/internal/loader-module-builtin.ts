import type { RuntimeRequire } from './worker-globals.ts';

function cloneBuiltinRecord(
  source: Record<string, unknown>,
  replacements: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const descriptors = Object.getOwnPropertyDescriptors(source);
  for (const [key, value] of Object.entries(replacements)) {
    const current = descriptors[key];
    descriptors[key] = {
      configurable: current?.configurable ?? true,
      enumerable: current?.enumerable ?? true,
      writable: true,
      value,
    };
  }
  return Object.create(Object.getPrototypeOf(source), descriptors) as Record<string, unknown>;
}

/** Bind both createRequire entry points without changing the shared module or its getters. */
export function bindModuleCreateRequire(
  source: Record<string, unknown>,
  createRequire: (from: string | URL) => RuntimeRequire,
): Record<string, unknown> {
  const sourceClass = source.Module;
  if (sourceClass === null || typeof sourceClass !== 'object') {
    throw new Error('node:module builtin has no Module object');
  }
  const moduleClass = cloneBuiltinRecord(sourceClass as Record<string, unknown>, { createRequire });
  return cloneBuiltinRecord(source, {
    createRequire,
    Module: moduleClass,
    ...(source.default === sourceClass ? { default: moduleClass } : {}),
  });
}
