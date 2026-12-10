/**
 * `targetOf` (the isolate guest's `structuredClone` text of a Proxy, ADR-0598) keeps no target alive:
 * V8 drops a revoked Proxy's `[[ProxyTarget]]`, so the target of a revoked Proxy held alive is
 * collectable, as in live Node v24.16.0 with `--expose-gc`. The identity runs in a fresh context: it
 * replaces that realm's `Proxy`.
 */
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { type ProxyIdentity, createProxyIdentity } from './proxy-identity.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

const realm = () => {
  const sandbox: { identity?: ProxyIdentity } = {};
  runInNewContext(`identity = (${createProxyIdentity.toString()})()`, sandbox);
  return {
    identity: sandbox.identity as ProxyIdentity,
    run: (code: string) => runInNewContext(code, sandbox),
  };
};

describe('proxy identity: targetOf', () => {
  it('a live Proxy: its target; revoked: null; anything else: undefined', () => {
    const { identity, run } = realm();
    const [target, live, pair] = run(
      'const t = {}; [t, new Proxy(t, {}), Proxy.revocable({}, {})]',
    ) as [object, object, { proxy: object; revoke: () => void }];
    expect(identity.targetOf(live)).toBe(target);
    pair.revoke();
    expect(identity.targetOf(pair.proxy)).toBeNull();
    expect(identity.targetOf({})).toBeUndefined();
  });

  it('a revoked Proxy kept alive does not keep its target (V8 drops [[ProxyTarget]])', async () => {
    const { identity, run } = realm();
    const { proxy, ref } = run(
      '(() => { const t = {}; const p = Proxy.revocable(t, {}); p.revoke(); return { proxy: p.proxy, ref: new WeakRef(t) }; })()',
    ) as { proxy: object; ref: WeakRef<object> };
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    expect(ref.deref()).toBeUndefined();
    expect(identity.targetOf(proxy)).toBeNull();
  });
});
