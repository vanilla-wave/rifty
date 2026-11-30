// A Proxy past `depth` never makes inspect throw (PR #482, the manager's condition): revoked, and
// with a trap that throws. Node inspects the target and runs no trap.
const { inspect } = require('node:util');
const revoked = (target) => {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
};
const row = (name, f) => {
  try {
    console.log(name, f());
  } catch (e) {
    console.log(name, 'throws', e.message);
  }
};
const throwing = (trap) =>
  new Proxy(
    { x: 1 },
    {
      [trap]() {
        throw new Error(trap);
      },
    },
  );
row('revoked, depth -1:', () => inspect(revoked({}), { depth: -1 }));
row('revoked past depth:', () => inspect({ a: revoked({}) }, { depth: 0 }));
row('revoked function past depth:', () => inspect({ a: revoked(() => {}) }, { depth: 0 }));
row('revoked:', () => inspect(revoked([])));
for (const trap of ['ownKeys', 'getOwnPropertyDescriptor']) {
  row(`${trap} throws, depth -1:`, () => inspect(throwing(trap), { depth: -1 }));
  row(`${trap} throws, past depth:`, () => inspect({ a: throwing(trap) }, { depth: 0 }));
}
console.log(revoked({}));
