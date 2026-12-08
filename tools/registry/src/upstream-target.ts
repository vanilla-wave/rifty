/**
 * The one way a server here turns a request path into an upstream URL: the
 * target stays on the upstream's origin (no userinfo of its own) and under its
 * base path, or there is none. The check reads the parsed target, so a path the
 * WHATWG parser normalizes (`//x` → `/x` against a root upstream) stays in
 * bounds; one that resolves off the origin or above the base is refused.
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
