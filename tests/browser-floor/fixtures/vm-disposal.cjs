const fs = require('node:fs');
const vm = require('node:vm');

module.exports = async function vmDisposal() {
  const resource = fs.mkdtempDisposableSync('/tmp/vm-');
  const asyncResource = await fs.promises.mkdtempDisposable('/tmp/vma-');
  const ac = new AbortController();
  let calls = 0;
  const subscription = require('node:events').addAbortListener(ac.signal, () => ++calls);
  const receiver = {
    count: 0,
    [Symbol.dispose](callback) {
      this.count++;
      if (callback) callback();
    },
  };
  const context = vm.createContext({
    holder: null,
    receiver,
    subscription,
    resource,
    asyncResource,
    syncKey: Symbol.dispose,
    asyncKey: Symbol.asyncDispose,
  });
  const run = (code) => vm.runInContext(code, context);
  const result = {
    sync: run('Symbol.dispose') === Symbol.dispose,
    async: run('Symbol.asyncDispose') === Symbol.asyncDispose,
    repeated: new vm.Script(
      'Symbol.dispose === syncKey && Symbol.asyncDispose === asyncKey',
    ).runInContext(context),
    fresh: vm.runInNewContext('Symbol.asyncDispose') === Symbol.asyncDispose,
    shape: run(`['dispose', 'asyncDispose'].every(name => {
      const d = Object.getOwnPropertyDescriptor(Symbol, name);
      return d && d.value === Symbol[name] && !d.writable && !d.configurable && !d.enumerable;
    })`),
    keyFor: run(`typeof Symbol.dispose === 'symbol' && typeof Symbol.asyncDispose === 'symbol' &&
      JSON.stringify([Symbol.keyFor(Symbol.dispose), Symbol.keyFor(Symbol.asyncDispose)])`),
    syncMethod: run('typeof resource[Symbol.dispose]'),
    asyncMethod: run('typeof asyncResource[Symbol.asyncDispose]'),
  };
  if (result.syncMethod === 'function') run('resource[Symbol.dispose]()');
  if (run('typeof subscription[Symbol.dispose]') === 'function')
    run('subscription[Symbol.dispose]()');
  ac.abort();
  run('receiver.count = 3; receiver[Symbol.dispose]()');
  const first = receiver.count;
  run('receiver[Symbol.dispose]()');
  const second = receiver.count;
  const increment = run('() => { receiver.count += 2 }');
  receiver.count = 10;
  increment();
  const retained = receiver.count;
  run('receiver[Symbol.dispose](() => { receiver.count += 3 })');
  const nested = receiver.count;
  context.holder = { receiver };
  delete receiver[Symbol.dispose];
  receiver.count = 20;
  const removedMethod = run(
    'holder.receiver === receiver && !Object.hasOwn(receiver, Symbol.dispose) && receiver.count',
  );
  return {
    ...result,
    first,
    second,
    retained,
    nested,
    removedMethod,
    calls,
    removed: !fs.existsSync(resource.path),
  };
};
