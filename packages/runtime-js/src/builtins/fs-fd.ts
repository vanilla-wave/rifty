/** The realm's fd table. An fd is a path, an offset and its open mode: no open-file handle (ADR-0576). */

export interface FdRecord {
  path: string;
  readable: boolean;
  writable: boolean;
  append: boolean;
  position: number;
}

export const fdTable = new Map<number, FdRecord>();
