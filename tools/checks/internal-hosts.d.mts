export const DENIED: readonly { readonly length: number; readonly sha256: string }[];
export function checkInternalHosts(
  root: string,
  paths: readonly string[],
  denied?: readonly { readonly length: number; readonly sha256: string }[],
): { violations: string[]; scanned: number };
export function repoPaths(root?: string): string[];
