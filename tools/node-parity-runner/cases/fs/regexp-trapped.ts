import type { ParityCase } from '../../src/types.ts';

/**
 * A link-walk case with each op call run while the guest has replaced `RegExp.prototype`'s
 * `exec`, `@@match`, `@@matchAll`, `@@replace`, `@@search`, `@@split` by throwers (restored before
 * the cell prints): Node's fs never reads them (primordials), so a row that differs is a rifty path
 * cut through a guest-reachable RegExp method.
 */
const TRAP = `const RX=RegExp.prototype;
const KEYS=['exec',Symbol.match,Symbol.matchAll,Symbol.replace,Symbol.search,Symbol.split];
const saved=KEYS.map((k)=>Object.getOwnPropertyDescriptor(RX,k));
const trap=()=>{for(const k of KEYS)Object.defineProperty(RX,k,{value(){throw new Error('RegExp trap '+String(k));},configurable:true,writable:true});};
const untrap=()=>KEYS.forEach((k,i)=>Object.defineProperty(RX,k,saved[i]));
const trapped=(f)=>{trap();let v;try{v=f();}catch(e){untrap();throw e;}
 if(v&&typeof v.then==='function')return v.then((x)=>{untrap();return x;},(e)=>{untrap();throw e;});untrap();return v;};
const C=fs.constants;`;

/** `base` with `call` (its op call, exactly as written there) run trapped. */
export function regexpTrapped(base: ParityCase, call: string): ParityCase {
  const anchor = 'const C=fs.constants;';
  if (!base.code.includes(anchor) || base.code.split(call).length !== 2)
    throw new Error('regexpTrapped: the base case no longer has its anchors');
  return {
    ...base,
    // Patched intrinsics: the native oracle runs first (`patchesSharedRealm`).
    patchesSharedRealm: true,
    code: base.code.replace(anchor, TRAP).replace(call, `trapped(()=>${call})`),
  };
}
