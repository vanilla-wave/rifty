/**
 * Rifty contract beside parity (ADR-0600): `http.Agent` constructs and carries
 * a request over the transport, its connection creation bypassed (behaviour vs
 * Node: generated parity `http/agent-matrix`). An agent creating its own
 * connections is refused on the request, by identity of its resolved
 * `createSocket`/`createConnection` — one decision point (`assertAgentRoute`).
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

  it.each([
    ['createConnection', http.Agent],
    ['createSocket', http.Agent],
    ['createConnection', https.Agent],
  ] as const)('an agent with its own %s is refused on the request, not taken', (method, Base) => {
    let called = false;
    const agent = new Base();
    Object.defineProperty(agent, method, {
      value: () => {
        called = true;
      },
    });
    const request = Base === https.Agent ? https.request : http.request;
    expect(() => request({ hostname: 'example.com', agent })).toThrow(
      notImplemented('http.request.agent'),
    );
    expect(called).toBe(false);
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
