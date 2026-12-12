import { NODE_PROCESS_IDENTITY } from './machine-identity.ts';

export { NODE_PROCESS_IDENTITY };

const NODE_PROCESS_RELEASE_IDENTITY = NODE_PROCESS_IDENTITY.release;

export type NodeProcessRelease = {
  readonly [Key in keyof typeof NODE_PROCESS_RELEASE_IDENTITY]: (typeof NODE_PROCESS_RELEASE_IDENTITY)[Key];
};

export function createNodeProcessRelease(): NodeProcessRelease {
  return Object.defineProperties(
    {},
    {
      name: {
        value: NODE_PROCESS_RELEASE_IDENTITY.name,
        writable: false,
        enumerable: true,
        configurable: true,
      },
      sourceUrl: {
        value: NODE_PROCESS_RELEASE_IDENTITY.sourceUrl,
        writable: false,
        enumerable: true,
        configurable: true,
      },
      headersUrl: {
        value: NODE_PROCESS_RELEASE_IDENTITY.headersUrl,
        writable: false,
        enumerable: true,
        configurable: true,
      },
    },
  ) as NodeProcessRelease;
}
