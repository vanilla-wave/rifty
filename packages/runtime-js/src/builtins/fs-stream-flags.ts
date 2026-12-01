import { NotImplementedError } from '@riftydev/io';

export interface ParsedStreamFlags {
  readonly append: boolean;
  readonly exclusive: boolean;
  readonly truncate: boolean;
  readonly mustExist: boolean;
}

export function parseWriteFlags(flags: string, surface: string): ParsedStreamFlags {
  switch (flags) {
    case 'w':
    case 'w+':
      return { append: false, exclusive: false, truncate: true, mustExist: false };
    case 'wx':
    case 'xw':
    case 'wx+':
    case 'xw+':
      return { append: false, exclusive: true, truncate: true, mustExist: false };
    case 'a':
    case 'a+':
      return { append: true, exclusive: false, truncate: false, mustExist: false };
    case 'ax':
    case 'xa':
    case 'ax+':
    case 'xa+':
      return { append: true, exclusive: true, truncate: false, mustExist: false };
    case 'r+':
      return { append: false, exclusive: false, truncate: false, mustExist: true };
    default:
      throw new NotImplementedError(`${surface}.flags:'${flags}'`);
  }
}
