// The gate when it fires: `scheduler.postTask` made to lose to rifty's next turn (a 20 ms timer), so
// the immediate's gate drains the waiting tick. usage: node proto/gate-lose.cjs proto/gate-prog.cjs
globalThis.scheduler = { postTask: (f) => setTimeout(f, 20) };
require('./run.cjs');
