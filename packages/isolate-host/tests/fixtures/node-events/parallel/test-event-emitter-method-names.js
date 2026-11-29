
require('../common');
const assert = require('assert');
const events = require('events');

const E = events.EventEmitter.prototype;
assert.strictEqual(E.constructor.name, 'EventEmitter');
assert.strictEqual(E.on, E.addListener);  // Same method.
assert.strictEqual(E.off, E.removeListener);  // Same method.
for (const name of Object.getOwnPropertyNames(E)) {
  if (name === 'constructor' || name === 'on' || name === 'off') return;
  if (typeof E[name] !== 'function') return;
  assert.strictEqual(E[name].name, name);
}
