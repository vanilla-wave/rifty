// No listener: Node exits 1 after the checkpoint, before the immediate and the timer.
Promise.reject(new Error('x'));
setImmediate(() => console.log('imm'));
setTimeout(() => console.log('timer'), 0);
