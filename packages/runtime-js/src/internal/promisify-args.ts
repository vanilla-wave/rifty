/**
 * Node's internal `kCustomPromisifyArgsSymbol`: the names `util.promisify` resolves a callback's several
 * values under (`fs.read` → `{ bytesRead, buffer }`). Not reachable by guest code, as in Node.
 */
export const kCustomPromisifyArgs: unique symbol = Symbol('customPromisifyArgs');
