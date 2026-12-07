import type { ParityCase } from '../../src/types.ts';

/** Two exact one-axis resizes keep the native/rifty trace byte-identical (ADR-0338). */
const c: ParityCase = {
  kind: 'tty-resize',
  expected:
    '__RIFTY_TTY_RESULT__{"initial":"80x24","final":"132x43","window":[132,43],"events":["stdout:132x24","stderr:132x24","SIGWINCH:132x24","stdout:132x43","stderr:132x43","SIGWINCH:132x43"]}',
  code: `
    const process = require('node:process');
    const events = [];
    const size = (stream) => stream.columns + 'x' + stream.rows;
    const initial = size(process.stdout);
    // Printed once the second resize's six events are in, not after a window: the native side
    // runs stty between the two SIGWINCHes, a spawn a loaded host can stall past any fixed delay.
    // The interval only holds the loop open (a signal listener does not); it never prints.
    const hold = setInterval(() => {}, 1000);
    const record = (event) => {
      events.push(event);
      if (events.length !== 6) return;
      clearInterval(hold);
      console.log('__RIFTY_TTY_RESULT__' + JSON.stringify({
        initial,
        final: size(process.stdout),
        window: process.stdout.getWindowSize(),
        events,
      }));
    };
    process.stdout.on('resize', () => record('stdout:' + size(process.stdout)));
    process.stderr.on('resize', () => record('stderr:' + size(process.stderr)));
    process.on('SIGWINCH', () => record('SIGWINCH:' + size(process.stdout)));
    globalThis.__riftyTtyResize(132, 43);
  `,
};

export default c;
