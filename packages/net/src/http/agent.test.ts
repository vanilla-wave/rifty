/**
 * Rifty contract beside parity (ADR-0600): `http.Agent` constructs and carries
 * a request over the transport (behaviour vs Node: generated parity
 * `http/agent-matrix`). Its methods run by dispatch, a subclass's too; the base
 * `createConnection` decides, on the options Node would connect with.
 */
import { describe, expect, it } from 'vitest';
import https from '../https.ts';
import { createNetBuiltinOverrides } from '../register-builtins.ts';
import http from './index.ts';

const notImplemented = (feature: string) =>
  expect.objectContaining({ name: 'NotImplementedError', feature });

describe('node:http.Agent', () => {
  it('constructs, called with or without new, and subclassed', () => {
    class Pooled extends http.Agent {}
    const callable = http.Agent as unknown as (o: object) => InstanceType<typeof http.Agent>;
    for (const agent of [
      new http.Agent(),
      new Pooled({ keepAlive: true }),
      callable({ maxSockets: 1 }),
    ])
      expect(agent).toBeInstanceOf(http.Agent);
  });

  it('a request through a base agent is taken by it', () => {
    let taken = 0;
    class Counting extends http.Agent {
      override addRequest(...args: Parameters<InstanceType<typeof http.Agent>['addRequest']>) {
        taken++;
        return super.addRequest(...args);
      }
    }
    const req = http.request({ hostname: 'example.com', agent: new Counting() });
    req.on('error', () => {});
    req.destroy();
    expect(taken).toBe(1);
  });

  it('an override of createConnection runs, and super.createConnection carries the request', () => {
    const seen: unknown[] = [];
    class Own extends http.Agent {
      override createConnection(...args: unknown[]) {
        seen.push((args[0] as { port: unknown }).port);
        return super.createConnection(...args);
      }
    }
    const req = http.request({ hostname: 'example.com', port: 8080, agent: new Own() });
    req.on('error', () => {});
    req.destroy();
    expect(seen).toEqual([8080]);
  });

  it('a connect elsewhere than the request target is the request error, named', async () => {
    class Moved extends http.Agent {
      override addRequest(req: never, o: Record<string, unknown>) {
        return super.addRequest(req, { ...o, port: 9 });
      }
    }
    const req = http.request({ hostname: 'example.com', agent: new Moved() });
    const error = new Promise((resolve) => req.on('error', resolve));
    req.end();
    expect(await error).toEqual(notImplemented('http.Agent.port'));
  });

  it('http.globalAgent is an Agent, assignable, and a request without agent uses the current one', async () => {
    const saved = http.globalAgent;
    expect(saved).toBeInstanceOf(http.Agent);
    const local = createNetBuiltinOverrides(Symbol('loader')).get('node:http') as typeof http;
    const moved = new http.Agent({ port: 9 });
    local.globalAgent = moved;
    try {
      expect(http.globalAgent).toBe(moved);
      const req = http.request({ hostname: 'example.com' });
      const error = new Promise((resolve) => req.on('error', resolve));
      req.end();
      expect(await error).toEqual(notImplemented('http.Agent.port'));
    } finally {
      http.globalAgent = saved;
    }
  });

  it('the base connection creation called outside a request is loud', () => {
    expect(() => new http.Agent().createConnection({})).toThrow(
      notImplemented('http.Agent.createConnection'),
    );
    expect(() => new https.Agent().createConnection({})).toThrow(
      notImplemented('https.Agent.createConnection'),
    );
  });

  it('the loader-local node:http carries the same Agent', () => {
    const local = createNetBuiltinOverrides(Symbol('loader')).get('node:http') as typeof http;
    expect(local.Agent).toBe(http.Agent);
  });
});
