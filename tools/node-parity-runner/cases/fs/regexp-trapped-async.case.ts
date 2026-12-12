import { linkWalkAsync } from './link-walk-async.ts';
import { regexpTrapped } from './regexp-trapped.ts';

/** `link-walk-async-dir`'s cells (callback, promise, streams), each op call under the traps. */
export default {
  ...regexpTrapped(linkWalkAsync('dir'), 'OPS[op](FORMS[form],p,d,form)'),
  // Long generated async matrix in a cold disposable Worker (`patchesSharedRealm`, #724).
  drainCapMs: 10_000,
};
