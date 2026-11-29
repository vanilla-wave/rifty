const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const then = Promise.prototype.then;
log(`ownPrototype=${Object.hasOwn(then, 'prototype')}`);
try {
  new then();
} catch (e) {
  log(`new=${e.constructor.name}:${e.message}`);
}
