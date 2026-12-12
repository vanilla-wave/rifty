import type { Cell } from './agent-matrix.ts';

/** The URL, the agent's options and the actual connection must agree. */
export function round3Cells(): Cell[] {
  const cells: Cell[] = [];
  const add = (name: string, code: string): void => {
    cells.push({ id: `request/loopback/${name}`, route: 'loopback', code });
  };
  add(
    'module-client-arity',
    'return [ctx.http.request,ctx.http.get,ctx.https.request,ctx.https.get].map(f=>f.length).join(" ");',
  );
  // Both schemes over loopback. An http.Agent speaking https: still uses net.connect.
  for (const scheme of ['http', 'https']) {
    for (const form of ['omitted', 'explicit', 'string', 'other']) {
      const port =
        form === 'string'
          ? 'String(ctx.base.port)'
          : form === 'other'
            ? 'ctx.other'
            : 'ctx.base.port';
      const explicit = form === 'explicit' || form === 'other';
      add(
        `global-default/${scheme}/${form}`,
        `
        const mod = ctx.${scheme}, saved = mod.globalAgent, log = [];
        class A extends ctx.http.Agent {
          addRequest(q, o) {
            log.push(typeof o.port, o.port, q.getHeader('host'));
            return super.addRequest(q, o);
          }
        }
        const a = mod.globalAgent = new A({ protocol: '${scheme}:', defaultPort: ${port} });
        const url = '${scheme}://' + ctx.base.host + ${explicit ? "':' + ctx.base.port + " : ''}'/echo?x=a%20b#ignored';
        try {
          return (await ctx.get({mod, omitAgent: true, url}, {brief: true})) + ' ' + log.join(' ');
        } finally { mod.globalAgent = saved; a.destroy(); }
      `,
      );
    }
  }
  for (const override of [false, true]) {
    add(
      `url-agent/${override ? 'override' : 'own'}`,
      `
      const url = new URL(ctx.url('/echo'));
      url.agent = new ctx.http.Agent({proxyEnv: {HTTP_PROXY: 'http://127.0.0.1:' + ctx.other}});
      return ctx.get({ url, ${override ? 'agent: new ctx.http.Agent()' : 'omitAgent: true'} }, {brief:true});
    `,
    );
  }
  add(
    'bracket-host/lookup',
    `
    const agent = new ctx.http.Agent({lookup(){ throw new Error('STOP'); }});
    return ctx.get({host:'[::1]', agent}, {brief:true});
  `,
  );
  add(
    'proxyEnv-invalid/credentials',
    `
    new ctx.http.Agent({proxyEnv: {HTTP_PROXY: 'http://u:%zz@127.0.0.1:' + ctx.other}});
    return 'constructed';
  `,
  );
  for (const hints of [128, -1, 16384.5]) {
    add(
      `invalid-hints/${hints}`,
      `
      const agent = new ctx.http.Agent({hints: ${hints}});
      return ctx.get({host:'localhost', agent}, {brief:true});
    `,
    );
  }
  for (const [name, opt] of Object.entries({
    'alpn-length': "ALPNProtocols:['h2','é'.repeat(128)]",
    'alpn-type': 'ALPNProtocols:[1]',
    session: 'session:true',
    'alpn-number': 'ALPNProtocols:1',
  })) {
    add(
      `invalid-tls/${name}`,
      `
      const agent = new ctx.https.Agent({${opt}});
      return ctx.get({mod:ctx.https, agent, port:ctx.dead}, {brief:true});
    `,
    );
  }
  add(
    'connect-overload/tls-options',
    `
    class A extends ctx.https.Agent {
      createConnection(o){return super.createConnection(o.port, o.host, {...o, rejectUnauthorized:false});}
    }
    return ctx.get({mod:ctx.https, agent:new A(), port:ctx.dead}, {brief:true});
  `,
  );
  add(
    'connect-overload/tls-invalid',
    `
    class A extends ctx.https.Agent {
      createConnection(o){return super.createConnection(o.port, {...o, minDHSize:null});}
    }
    return ctx.get({mod:ctx.https, agent:new A(), port:ctx.dead}, {brief:true});
  `,
  );
  add(
    'connect-overload/ipc',
    `
    class A extends ctx.http.Agent {
      createConnection(){return super.createConnection('missing-agent.sock');}
    }
    return ctx.get({agent:new A()}, {brief:true});
  `,
  );
  add(
    'onSocket/stream-error',
    `
    class A extends ctx.http.Agent {
      addRequest(q) {
        q.onSocket(new (require('stream').PassThrough)(), Object.assign(new Error('denied'), {code:'EREJECT'}));
      }
    }
    return ctx.get({agent:new A()}, {brief:true, events:true});
  `,
  );
  for (const returns of [true, false]) {
    for (const kind of ['connect', 'abort', 'refused', 'dead', ...(returns ? [] : ['unhandled'])]) {
      add(
        `connect-callback/${returns ? 'return/' : 'only/'}${kind}`,
        `
        const log = [];
        class A extends ctx.http.Agent {
          createConnection(o, cb) {
            const socket = super.createConnection(o, function(...args) {
              log.push('connected ' + (this === socket) + '/' + args.length);
              cb(null, socket);
            });
            ${returns ? 'return socket;' : kind === 'unhandled' ? '' : "socket.once('error', cb);"}
          }
        }
        const agent = new A(${kind === 'refused' || kind === 'unhandled' ? "{localAddress:'127.0.0.1'}" : '{}'});
        const done = new Promise(resolve => {
          const q = ctx.http.get({host:ctx.base.host, port:${kind === 'dead' ? 'ctx.dead' : 'ctx.base.port'}, agent}, res => {
            log.push('response'); res.resume();
          });
          log.push('created');
          q.on('socket', () => log.push('socket'));
          q.on('error', e => log.push('error ' + (e.code || e.name + ':' + e.message)));
          q.on('close', () => { log.push('close'); resolve(); });
          ${kind === 'abort' ? 'q.abort();' : ''}
        });
        await Promise.race([done, ctx.wait(3000).then(() => log.push('no answer'))]);
        await ctx.wait(20);
        agent.destroy();
        return log.join(' || ') + ' || total=' + agent.totalSocketCount;
      `,
      );
    }
  }
  return cells;
}
