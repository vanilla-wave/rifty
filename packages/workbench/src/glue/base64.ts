// Byte-exact base64 for snapshot archives (MB-sized). `fromCharCode.apply` takes the typed chunk as
// an array-like; a spread walks its iterator and `Uint8Array.from(string, mapFn)` calls back per
// byte, each ~6–24× slower (Node 24, 8 MB).
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    const chunk = bytes.subarray(index, index + 0x8000) as unknown as number[];
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
