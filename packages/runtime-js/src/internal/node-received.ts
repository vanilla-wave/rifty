import { primordials } from '@riftydev/io';
import { inspect } from '../repl/inspect.ts';
import { withCode } from './primordial-error.ts';

/** On io's `primordials`: `nextTick` describes its argument while a guest may have replaced intrinsics. */
/** Node's `ERR_INVALID_ARG_TYPE` "Received …" tail (`internal/errors` determineSpecificType). */
export function describeReceived(value: unknown): string {
  if (value === null) return 'Received null';
  if (value === undefined) return 'Received undefined';
  switch (typeof value) {
    case 'bigint':
      return `Received type bigint (${primordials.String(value)}n)`;
    case 'number':
      return `Received type number (${value === 0 && 1 / value < 0 ? '-0' : `${value}`})`;
    case 'boolean':
    case 'symbol':
      return `Received type ${typeof value} (${primordials.String(value)})`;
    case 'function':
      return `Received function ${(value as { name: string }).name}`;
    case 'string': {
      const shown =
        value.length > 28 ? `${primordials.StringPrototypeSlice(value, 0, 25)}...` : value;
      return `Received type string (${primordials.StringPrototypeIncludes(shown, "'") ? primordials.JSONStringify(shown) : `'${shown}'`})`;
    }
    default: {
      const constructor = (value as { constructor?: { name?: unknown } }).constructor;
      if (constructor && 'name' in constructor)
        return `Received an instance of ${constructor.name}`;
      return `Received ${inspect(value, { depth: -1 })}`;
    }
  }
}

/** Node's `validateFunction(callback, 'callback')` error. */
export function invalidCallback(value: unknown): TypeError {
  return withCode(
    new primordials.TypeError(
      `The "callback" argument must be of type function. ${describeReceived(value)}`,
    ),
    'ERR_INVALID_ARG_TYPE',
  );
}

const KTYPES = [
  'string',
  'function',
  'number',
  'object',
  'Function',
  'Object',
  'boolean',
  'bigint',
  'symbol',
];
const formatList = (list: string[]): string =>
  list.length < 3
    ? list.join(' or ')
    : `${list.slice(0, -1).join(', ')}, or ${list[list.length - 1]}`;

/** Node v24.16.0 `internal/errors` `ERR_INVALID_ARG_TYPE` message. */
export function invalidArgTypeMessage(
  name: string,
  expected: string | string[],
  actual: unknown,
): string {
  let msg = name.endsWith(' argument')
    ? `The ${name} must be `
    : `The "${name}" ${name.includes('.') ? 'property' : 'argument'} must be `;
  const types: string[] = [];
  const instances: string[] = [];
  const other: string[] = [];
  for (const value of Array.isArray(expected) ? expected : [expected]) {
    if (KTYPES.includes(value)) types.push(value.toLowerCase());
    else if (/^[A-Z][a-zA-Z0-9]*$/.test(value)) instances.push(value);
    else other.push(value);
  }
  if (instances.length > 0 && types.includes('object')) {
    types.splice(types.indexOf('object'), 1);
    instances.push('Object');
  }
  if (types.length > 0) {
    msg += `${types.length > 1 ? 'one of type' : 'of type'} ${formatList(types)}`;
    if (instances.length > 0 || other.length > 0) msg += ' or ';
  }
  if (instances.length > 0) {
    msg += `an instance of ${formatList(instances)}`;
    if (other.length > 0) msg += ' or ';
  }
  if (other.length > 1) msg += `one of ${formatList(other)}`;
  else if (other.length === 1)
    msg += `${(other[0] as string).toLowerCase() !== other[0] ? 'an ' : ''}${other[0]}`;
  return `${msg}. ${describeReceived(actual)}`;
}

/** `TypeError` with Node's `ERR_INVALID_ARG_TYPE` code and message. */
export function invalidArgType(what: string, expected: string, value: unknown): TypeError {
  return Object.assign(
    new TypeError(`The ${what} must be ${expected}. ${describeReceived(value)}`),
    { code: 'ERR_INVALID_ARG_TYPE' },
  );
}

/** `TypeError` with Node's `ERR_INVALID_ARG_VALUE` code and message (`reason`: "must be …"). */
export function invalidArgValue(name: string, value: unknown, reason: string): TypeError {
  const what = name.includes('.') ? 'property' : 'argument';
  const inspected = inspect(value);
  const shown = inspected.length > 128 ? `${inspected.slice(0, 128)}...` : inspected;
  return Object.assign(new TypeError(`The ${what} '${name}' ${reason}. Received ${shown}`), {
    code: 'ERR_INVALID_ARG_VALUE',
  });
}

/** `RangeError` with Node's `ERR_OUT_OF_RANGE` code and message for a number or bigint. */
export function outOfRange(name: string, range: string, value: number | bigint): RangeError {
  const received =
    typeof value === 'bigint'
      ? `${value > 2n ** 32n || value < -(2n ** 32n) ? addNumericalSeparator(String(value)) : String(value)}n`
      : Number.isInteger(value) && Math.abs(value) > 2 ** 32
        ? addNumericalSeparator(String(value))
        : Object.is(value, -0)
          ? '-0'
          : String(value);
  return Object.assign(
    new RangeError(
      `The value of "${name}" is out of range. It must be ${range}. Received ${received}`,
    ),
    { code: 'ERR_OUT_OF_RANGE' },
  );
}

/** Node's `addNumericalSeparator` (`8_589_934_592`). */
function addNumericalSeparator(value: string): string {
  let result = '';
  let index = value.length;
  const start = value[0] === '-' ? 1 : 0;
  for (; index >= start + 4; index -= 3) result = `_${value.slice(index - 3, index)}${result}`;
  return `${value.slice(0, index)}${result}`;
}
