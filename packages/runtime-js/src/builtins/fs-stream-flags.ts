import { NotImplementedError } from '@riftydev/io';
import { type ParsedOpenFlags, parseOpenFlags } from './fs-fd-sync.ts';

const WRITE_FLAGS = new Set([
  'w',
  'w+',
  'wx',
  'xw',
  'wx+',
  'xw+',
  'a',
  'a+',
  'ax',
  'xa',
  'ax+',
  'xa+',
  'r+',
]);

/** A write stream's flags: the supported set, parsed as `open` parses them. */
export function parseWriteFlags(flags: string, surface: string): ParsedOpenFlags {
  if (!WRITE_FLAGS.has(flags)) throw new NotImplementedError(`${surface}.flags:'${flags}'`);
  return parseOpenFlags(flags);
}
