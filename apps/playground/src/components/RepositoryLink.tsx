/**
 * Header "rifty on GitHub" link. Target is deploy config (D-004:
 * `VITE_RIFTY_REPOSITORY_URL`, set in netlify.toml), never a baked literal:
 * absent (local dev, tests) → no link; malformed → loud throw.
 */
import { Icon } from './icons.tsx';

export function resolveRepositoryUrl(raw: unknown): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  let url: URL | undefined;
  try {
    url = new URL(String(raw));
  } catch {}
  if (!url || !/^https?:$/.test(url.protocol) || url.pathname === '/' || url.username) {
    throw new Error('VITE_RIFTY_REPOSITORY_URL must be an absolute http(s) repository URL');
  }
  return url.href;
}

export function RepositoryLink(props: { url: string | undefined }) {
  if (!props.url) return null;
  return (
    <a
      class="rf-iconbtn"
      href={props.url}
      target="_blank"
      rel="noopener noreferrer"
      title="rifty on GitHub"
      aria-label="rifty on GitHub"
    >
      <Icon name="github" size={16} />
    </a>
  );
}
