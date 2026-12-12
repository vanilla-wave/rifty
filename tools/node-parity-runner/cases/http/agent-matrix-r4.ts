import type { Cell } from './agent-matrix.ts';

export function round4Cells(): Cell[] {
  const cells: Cell[] = [];
  function add(name: string, code: string): void {
    cells.push({ id: `request/loopback/${name}`, route: 'loopback', code });
  }
  const proxy = `
    const proxyEnv = { HTTP_PROXY:'http://u:p@127.0.0.1:' + ctx.other };
    const a = new ctx.http.Agent({proxyEnv});
    const key = Object.getOwnPropertySymbols(a).find(k => k.description === 'kProxyConfig');
  `;
  add(
    'proxy-property',
    `${proxy}
    const d = Object.getOwnPropertyDescriptor(a,key);
    const empty = new ctx.http.Agent({proxyEnv:{}});
    return JSON.stringify([d.enumerable,d.writable,d.configurable,d.value,key in empty,empty[key],key in new ctx.http.Agent()]);
  `,
  );
  for (const [name, expression] of Object.entries({
    wrapped: 'new Proxy(a,{})',
    inherited: 'Object.create(a)',
    shadow: 'Object.assign(Object.create(a),{[key]:null})',
    deleted: '(delete a[key], a)',
    getter: 'a',
    noHeaders: 'a',
  })) {
    add(
      `proxy-owner/${name}`,
      `${proxy}
      const saved = ctx.http.globalAgent;
      const agent = ${expression};
      try {
        const q = ctx.http.get({...ctx.base,path:'/echo?q=1',${name === 'noHeaders' ? 'setDefaultHeaders:false,' : ''}get agent(){
          ${name === 'getter' ? 'ctx.http.globalAgent = agent; return undefined;' : 'return agent;'}
        }});
        const state = [q.agent === agent,q.path,q.getHeader('proxy-connection'),q.getHeader('proxy-authorization')];
        const result = await new Promise(resolve=>{
          q.on('response',r=>{
            const peer=r.socket?.remotePort===ctx.other?'proxy':'target';
            let b='';r.on('data',c=>b+=c);
            r.on('end',()=>resolve(peer+' '+r.statusCode+' '+JSON.stringify(b)));
          });
          q.on('error',e=>resolve(e.feature||e.code));
        });
        return JSON.stringify(state) + ' || ' + result;
      } finally { ctx.http.globalAgent = saved; a.destroy(); }
    `,
    );
  }
  for (const scheme of ['http', 'https']) {
    add(
      `agent-getter/${scheme}`,
      `
      const mod = ctx.${scheme}, saved=mod.globalAgent;
      const agent = new ctx.http.Agent({protocol:'${scheme}:'});
      const log=[];
      const url = new URL('${scheme}://' + ctx.base.host + ':' + ctx.base.port + '/');
      Object.defineProperty(url,'agent',{enumerable:true,get(){log.push('url');return undefined}});
      try {
        const q=mod.get(url,{get agent(){log.push('options');mod.globalAgent=agent;return undefined}});
        log.push(q.agent===agent);
        await new Promise(resolve=>{
          q.on('response',r=>{log.push('response');r.resume();r.on('end',resolve)});
          q.on('error',e=>{log.push(e.feature||e.code);resolve()});
        });
        return log.join(' ');
      }finally{mod.globalAgent=saved;agent.destroy()}
    `,
    );
  }
  add(
    'option-getter/second-object',
    `
    const log=[];
    try {
      const q=ctx.http.get({...ctx.base},{get agent(){log.push('read second');return false}});
      q.on('error',e=>log.push(e.code));q.on('response',r=>r.resume());
      await new Promise(resolve=>q.on('close',resolve));
    } catch(e){log.push(e.code)}
    return log.join(' ');
  `,
  );
  for (const scheme of ['http', 'https']) {
    add(
      `module-getter/${scheme}`,
      `
      const mod=ctx.${scheme};
      const descriptor=Object.getOwnPropertyDescriptor(mod,'globalAgent');
      const current=mod.globalAgent, order=[];
      try {
        Object.defineProperty(mod,'globalAgent',{configurable:true,get(){order.push('global');return current}});
        const q=mod.get({host:ctx.base.host,port:ctx.dead,get agent(){order.push('agent');return undefined}});
        q.on('error',()=>{});
        await new Promise(resolve=>q.on('close',resolve));
        return order.join(' ');
      } finally {Object.defineProperty(mod,'globalAgent',descriptor)}
    `,
    );
  }
  for (const [key, options] of Object.entries({
    'key-object': "key:{pem:'x'}",
    'pfx-null': 'pfx:[null]',
    'session-order': 'session:true,timeout:-1',
    'alpn-buffer': 'ALPNProtocols:[Buffer.alloc(256)]',
  })) {
    add(
      `invalid-tls/${key}`,
      `
      const agent=new ctx.https.Agent({${options}});
      return ctx.get({mod:ctx.https,agent,port:ctx.dead},{brief:true});
    `,
    );
  }
  for (const port of ['omitted', 'invalid']) {
    add(
      `wrapped-tls/${port}`,
      `
      const socket=new (require('stream').PassThrough)();
      class A extends ctx.https.Agent {
        createConnection(){return super.createConnection({socket,${port === 'invalid' ? 'port:-1' : ''}})}
      }
      try{return await ctx.get({mod:ctx.https,agent:new A(),port:ctx.dead},{brief:true});}
      finally{socket.destroy();}
    `,
    );
  }
  add(
    'tls-http-protocol',
    `${proxy}
    return ctx.get({agent:new ctx.https.Agent({protocol:'http:',proxyEnv}),port:ctx.dead},{brief:true});
  `,
  );
  for (const mode of ['only', 'return', 'abort', 'delayed', 'callback-error', 'event-error']) {
    add(
      `connect-event/${mode}`,
      `
      const log=[];
      class A extends ctx.http.Agent {
        createConnection(o,done) {
          const s=super.createConnection(o${mode === 'callback-error' ? ',()=>done(null,s)' : ''});
          log.push('listeners='+s.listenerCount('error'));
          s.once('connect',function(...args){
            log.push('connect '+(this===s)+'/'+args.length);
            ${mode === 'delayed' ? '' : 'done(null,s)'}
          });
          s.once('error',()=>{log.push('wrap');done(Object.assign(new Error('wrapped'),{code:'EWRAPPED'}))});
          ${mode === 'return' ? 'return s;' : mode === 'delayed' ? "setTimeout(()=>{log.push('delayed');done(null,s)},80);" : ''}
        }
      }
      const agent=new A(${mode === 'event-error' ? "{localAddress:'127.0.0.1'}" : '{}'});
      const done=new Promise(resolve=>{
        const q=ctx.http.get({host:ctx.base.host,port:${mode.endsWith('-error') ? 'ctx.dead' : 'ctx.base.port'},agent},r=>{
          log.push('response');r.resume();
        });
        log.push('created');
        q.on('socket',()=>log.push('socket'));
        q.on('error',e=>log.push(e.code||e.feature));
        q.on('close',()=>{log.push('close');resolve()});
        ${mode === 'abort' ? 'q.abort();' : ''}
      });
      await Promise.race([done,ctx.wait(1800).then(()=>log.push('no answer'))]);
      await ctx.wait(20);agent.destroy();
      return log.join(' ')+' total='+agent.totalSocketCount;
    `,
    );
  }
  return cells;
}
