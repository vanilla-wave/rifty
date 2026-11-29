/**
 * The realm's one `primordials` object: Node v24.16.0's own `lib/internal/per_context/primordials.js`
 * (`generated/primordials.js`, unedited, ADR-0580) run on a fresh object when io evaluates — before
 * guest code, so a guest's later `Array.prototype.push = …` reaches none of it. Every Node-source
 * module set of io takes this object (`events/bindings.ts`; PR #471's stream core next).
 */
import nodePrimordials from './generated/primordials.js';

type Bag = Record<string, unknown>;

function build(): Readonly<Bag> {
  const p: Bag = {};
  // The one rifty addition (declared, ADR-0580 portability): an engine without `Symbol.dispose`
  // (Chromium < 125; the ADR-0469 floor is 108) gets Node v20's own rule for it
  // (`lib/internal/util.js` at v20.19.0: `SymbolDispose = Symbol.dispose ?? SymbolFor('nodejs.dispose')`),
  // seeded only where Node's file finds no `Symbol.dispose` to copy: nothing it builds is replaced.
  if ((Symbol as { dispose?: symbol }).dispose === undefined)
    p.SymbolDispose = Symbol.for('nodejs.dispose');
  nodePrimordials(undefined, p);
  return p;
}

/** Node's primordials of this realm: null prototype, frozen (by Node's file). */
export const primordials: Readonly<Bag> = /* @__PURE__ */ build();
