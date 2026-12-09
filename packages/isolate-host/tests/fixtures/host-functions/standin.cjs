// Live Node's side of a host-function parity row: `node -r <preload> …` where the preload calls
// `install(functions)`. `require('rifty:host')` then answers as rifty's module does — the
// external boundary (the consumer's service) stood in, nothing of the guest's Node: each call is an
// outstanding I/O request (`fs.stat`) whose completion runs the function and settles the call with
// fresh values (`Uint8Array` as its own range) or rifty's error shape (message and `code`, no frame).
const Module = require('node:module');
const { stat } = require('node:fs');
const { isNativeError } = require('node:util').types;

function fresh(value) {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value)) return value.map(fresh);
  if (typeof value === 'object' && value !== null) {
    const out = {};
    for (const key of Object.keys(value))
      Object.defineProperty(out, key, {
        value: fresh(value[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    return out;
  }
  return value;
}

function hostError(name, thrown) {
  let message;
  let code;
  try {
    if (isNativeError(thrown) && typeof thrown.message === 'string') message = thrown.message;
  } catch {}
  if (message === undefined) return frameless(`The host function "${name}" failed`);
  try {
    const c = thrown.code;
    if (typeof c === 'string' || typeof c === 'number') code = c;
  } catch {}
  const error = frameless(message);
  if (code !== undefined) error.code = code;
  return error;
}

function frameless(message) {
  const error = new Error(message);
  error.stack = `Error: ${message}`;
  return error;
}

exports.install = (functions) => {
  const host = Object.create(null);
  for (const name of Object.keys(functions)) {
    const fn = functions[name];
    host[name] = {
      [name](value) {
        const arg = fresh(value);
        return new Promise((resolve, reject) => {
          stat(__filename, () => {
            Promise.resolve()
              .then(() => fn(arg, { signal: new AbortController().signal }))
              .then(
                (result) => resolve(fresh(result)),
                (thrown) => reject(hostError(name, thrown)),
              );
          });
        });
      },
    }[name];
  }
  Object.freeze(host);
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return request === 'rifty:host' ? host : Reflect.apply(load, this, [request, ...rest]);
  };
};
