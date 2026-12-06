// Every function reachable from `require('stream')` (depth 4): its name, `length` and text.
const seen = new Set();
const walk = (path, v, depth) => {
  if (v === null || !/^(?:object|function)$/.test(typeof v) || seen.has(v) || depth < 0) return;
  seen.add(v);
  if (typeof v === 'function')
    console.log(`${path} => ${JSON.stringify([v.name, v.length, String(v)])}`);
  for (const key of Reflect.ownKeys(v)) {
    if (key === 'caller' || key === 'arguments') continue;
    const d = Object.getOwnPropertyDescriptor(v, key);
    for (const part of ['value', 'get', 'set'])
      if (d[part] !== undefined)
        walk(`${path}.${String(key)}${part === 'value' ? '' : `:${part}`}`, d[part], depth - 1);
  }
};
walk('stream', require('node:stream'), 4);
