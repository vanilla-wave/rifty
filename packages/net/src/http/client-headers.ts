/**
 * Outgoing header store of the client `ClientRequest` — Node's `OutgoingMessage`
 * header members (`setHeader`…`setHeaders`) with Node 24's validation and error
 * codes/messages. Values keep their original type (numbers, arrays); the wire
 * form is derived once, when the headers are sent.
 */

export type OutgoingHeaderValue = string | number | readonly (string | number)[];

// Node `checkIsHttpToken` / `checkInvalidHeaderChar` (`_http_common.js`).
const TOKEN = /^[\^_`a-zA-Z\-0-9!#$%&'*+.|~]+$/;
const INVALID_HEADER_CHAR = /[^\t\x20-\x7e\x80-\xff]/;

export function received(value: unknown): string {
  if (value === null || value === undefined) return `Received ${String(value)}`;
  if (typeof value === 'function') return `Received function ${value.name}`;
  if (typeof value === 'object') {
    const name = (value as { constructor?: { name?: string } }).constructor?.name;
    return name ? `Received an instance of ${name}` : 'Received [object Object]';
  }
  let shown =
    typeof value === 'string'
      ? `'${value}'`
      : typeof value === 'bigint'
        ? `${value}n`
        : Object.is(value, -0)
          ? '-0'
          : String(value);
  if (shown.length > 28) shown = `${shown.slice(0, 25)}...`;
  return `Received type ${typeof value} (${shown})`;
}

export function nodeError<E extends Error>(error: E, code: string): E & { code: string } {
  return Object.assign(error, { code });
}

export function invalidArgType(name: string, expected: string, value: unknown): TypeError {
  return nodeError(
    // Node: a dotted name is a "property".
    new TypeError(
      `The "${name}" ${name.includes('.') ? 'property' : 'argument'} must be ${expected}. ${received(value)}`,
    ),
    'ERR_INVALID_ARG_TYPE',
  );
}

export function outOfRange(name: string, range: string, value: unknown): RangeError {
  return nodeError(
    new RangeError(
      `The value of "${name}" is out of range. It must be ${range}. Received ${String(value)}`,
    ),
    'ERR_OUT_OF_RANGE',
  );
}

export function invalidHttpToken(label: string, name: unknown): TypeError {
  return nodeError(
    new TypeError(`${label} must be a valid HTTP token ["${String(name)}"]`),
    'ERR_INVALID_HTTP_TOKEN',
  );
}

export function isHttpToken(value: string): boolean {
  return TOKEN.test(value);
}

function headersSent(verb: 'set' | 'remove' | 'append'): Error {
  return nodeError(
    new Error(`Cannot ${verb} headers after they are sent to the client`),
    'ERR_HTTP_HEADERS_SENT',
  );
}

function validateName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !name || !TOKEN.test(name)) {
    throw invalidHttpToken('Header name', name);
  }
}

function validateValue(name: string, value: unknown): void {
  if (value === undefined) {
    throw nodeError(
      new TypeError(`Invalid value "undefined" for header "${name}"`),
      'ERR_HTTP_INVALID_HEADER_VALUE',
    );
  }
  if (INVALID_HEADER_CHAR.test(String(value))) {
    throw nodeError(
      new TypeError(`Invalid character in header content ["${name}"]`),
      'ERR_INVALID_CHAR',
    );
  }
}

function validateString(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string') throw invalidArgType(name, 'of type string', value);
}

/** Lowercased name → [name as given, value], insertion-ordered (Node's `kOutHeaders`). */
export class OutgoingHeaders {
  private readonly entries = new Map<string, [string, OutgoingHeaderValue]>();
  /** Set once the headers are sent; every mutation then throws `ERR_HTTP_HEADERS_SENT`. */
  sent = false;

  set(name: unknown, value: unknown): void {
    if (this.sent) throw headersSent('set');
    validateName(name);
    validateValue(name, value);
    this.entries.set(name.toLowerCase(), [name, value as OutgoingHeaderValue]);
  }

  append(name: unknown, value: unknown): void {
    if (this.sent) throw headersSent('append');
    validateName(name);
    validateValue(name, value);
    const entry = this.entries.get(name.toLowerCase());
    if (entry === undefined) {
      this.entries.set(name.toLowerCase(), [name, value as OutgoingHeaderValue]);
      return;
    }
    // Node turns the stored value into an array and pushes onto it in place.
    if (!Array.isArray(entry[1])) entry[1] = [entry[1] as string | number];
    const values = entry[1] as (string | number)[];
    if (Array.isArray(value)) values.push(...(value as (string | number)[]));
    else values.push(value as string | number);
  }

  /** Node `setHeaders(Headers | Map)`: `set-cookie` entries are collected into one array. */
  setAll(headers: unknown): void {
    if (this.sent) throw headersSent('set');
    const like = headers as { keys?: unknown; get?: unknown } | null | undefined;
    if (
      !like ||
      Array.isArray(like) ||
      typeof like.keys !== 'function' ||
      typeof like.get !== 'function'
    ) {
      throw invalidArgType('headers', 'an instance of Headers or Map', headers);
    }
    const cookies: unknown[] = [];
    for (const [key, value] of headers as Iterable<[string, unknown]>) {
      if (key === 'set-cookie') {
        if (Array.isArray(value)) cookies.push(...(value as unknown[]));
        else cookies.push(value);
        continue;
      }
      this.set(key, value);
    }
    if (cookies.length > 0) this.set('set-cookie', cookies);
  }

  get(name: unknown): OutgoingHeaderValue | undefined {
    validateString(name, 'name');
    return this.entries.get(name.toLowerCase())?.[1];
  }

  has(name: unknown): boolean {
    validateString(name, 'name');
    return this.entries.has(name.toLowerCase());
  }

  remove(name: unknown): void {
    validateString(name, 'name');
    if (this.sent) throw headersSent('remove');
    this.entries.delete(name.toLowerCase());
  }

  /** Null-prototype object; array values shared by reference, as Node's `getHeaders()`. */
  toObject(): Record<string, OutgoingHeaderValue> {
    const out: Record<string, OutgoingHeaderValue> = Object.create(null);
    for (const [key, [, value]] of this.entries) out[key] = value;
    return out;
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  rawNames(): string[] {
    return [...this.entries.values()].map(([name]) => name);
  }

  /** Wire pairs: one pair per array element, values stringified (what Node writes). */
  wire(): [string, string][] {
    const pairs: [string, string][] = [];
    for (const [name, value] of this.entries.values()) {
      if (Array.isArray(value)) for (const v of value) pairs.push([name, String(v)]);
      else pairs.push([name, String(value)]);
    }
    return pairs;
  }
}
