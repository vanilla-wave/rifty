const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const thenable = {
  then(resolve) {
    log('then');
    process.nextTick(() => log('t'));
    resolve();
  },
};
Promise.resolve(thenable).then(() => log('a'));
Promise.resolve()
  .then(() => log('p1'))
  .then(() => log('p2'))
  .then(() => log('p3'));
