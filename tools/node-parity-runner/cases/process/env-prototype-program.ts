/**
 * `process.env`'s prototype chain (PR #482 review round 2, S1): the program of parity
 * `process/env-prototype` and of the `node-file-parity` row `process-env-prototype` (isolate,
 * Workbench, SDK); `node` is live Node v24.16.0's stdout, stable over 20 runs.
 */
export const envPrototype = {
  code: "const util = require('util');\nconst e = process.env;\nfor (const k of Object.keys(e)) delete e[k];\ne.FOO = 'bar';\nconsole.log(e);\nconsole.log(util.inspect({ env: e }));\nconst p = Object.getPrototypeOf(e);\nconsole.log(p === Object.prototype, Object.getPrototypeOf(p) === Object.prototype, Reflect.ownKeys(p).join(','));\nconst d = Object.getOwnPropertyDescriptor(p, 'constructor');\nconsole.log(typeof d.value, JSON.stringify(d.value.name), d.value.length, d.writable, d.enumerable, d.configurable, d.value.prototype === p);\nconsole.log(typeof e.hasOwnProperty, e.hasOwnProperty('FOO'), Object.prototype.toString.call(e), e instanceof Object);\nconsole.log(util.inspect(p), JSON.stringify(e));\n",
  node: '{ FOO: \'bar\' }\n{ env: { FOO: \'bar\' } }\nfalse true constructor\nfunction "" 0 true false true true\nfunction true [object Object] true\n{} {"FOO":"bar"}\n',
};
