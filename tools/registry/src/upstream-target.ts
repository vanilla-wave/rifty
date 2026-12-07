/**
 * The one way a server here turns a request path into an upstream URL: the
 * target stays on the upstream's origin (no userinfo of its own) and under its
 * base path, or there is none. An absolute, scheme-relative (`//h`, `\\h`) or
 * dot-climbing path is refused, never normalized into something else.
 */
export function upstreamTarget(path: string, upstream: URL): URL | undefined {
  let target: URL;
  try {
    target = new URL(path.replace(/^\//, ''), upstream);
  } catch {
    return undefined;
  }
  const confined =
    target.origin === upstream.origin &&
    target.username === upstream.username &&
    target.password === upstream.password &&
    target.pathname.startsWith(upstream.pathname);
  return confined ? target : undefined;
}
