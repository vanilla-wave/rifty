const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const then = Promise.prototype.then;
const d = Object.getOwnPropertyDescriptor(Promise.prototype, 'then');
log(`name=${then.name}`);
log(`length=${then.length}`);
log(`native=${/\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(then))}`);
log(`desc=${[d.writable, d.enumerable, d.configurable].join('/')}`);
class Sub extends Promise {}
log(`species=${Sub.resolve(1).then(() => {}) instanceof Sub}`);
try {
  then.call({}, () => {});
} catch (e) {
  log(`receiver=${e.constructor.name}:${e.message}`);
}
let frames = '';
Promise.resolve().then(function cbFrame() {
  frames = new Error().stack
    .split('\n')
    .slice(1, 3)
    .filter((l) => !l.includes('(node:'))
    .map((l) => l.trim().split(' ')[1])
    .join('>');
});
setTimeout(() => log(`frames=${frames}`), 0);
