import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { hasPublishTrust, parseTrustList } from '../publishing/trusted-publisher.mjs';

// External boundary: `npm trust list --json` needs an npm login, so its stdout
// is rebuilt here exactly as npm 11.15 prints it (lib/trust-cmd.js
// displayResponseBody + logOptions; lib/commands/trust/github.js bodyToOptions).
type RegistryConfig = {
  id: string;
  claims: { repository: string; workflow_ref: { file: string }; environment?: string };
  permissions: string[];
};
function npmTrustListJson(body: RegistryConfig[]): string {
  return `${body
    .map(({ id, claims, permissions }) => {
      const values = {
        id,
        type: 'github',
        file: claims.workflow_ref.file,
        repository: claims.repository,
        ...(claims.environment && { environment: claims.environment }),
        permissions,
      };
      return `\n${JSON.stringify(values, null, 2)}\n`;
    })
    .join('')}${body.length > 0 ? '\n' : ''}`;
}
const config = (repository: string, extra: Partial<RegistryConfig['claims']> = {}) => ({
  id: `id-${repository}`,
  claims: { repository, workflow_ref: { file: 'release.yml' }, ...extra },
  permissions: ['createPackage'],
});

describe('trusted-publisher: npm trust list --json', () => {
  it('finds the new owner beside the old one after a repository transfer', () => {
    const out = npmTrustListJson([config('vanilla-wave/rifty'), config('rifty-labs/rifty')]);
    expect(parseTrustList(out)).toHaveLength(2);
    expect(hasPublishTrust(parseTrustList(out), 'rifty-labs/rifty', 'release.yml')).toBe(true);
  });

  it('a package trusting only the old owner is not skipped', () => {
    const out = npmTrustListJson([config('vanilla-wave/rifty')]);
    expect(hasPublishTrust(parseTrustList(out), 'rifty-labs/rifty', 'release.yml')).toBe(false);
  });

  it('no config, an Environment binding or a staged-only publisher is not a match', () => {
    expect(parseTrustList(npmTrustListJson([]))).toEqual([]);
    const env = npmTrustListJson([config('rifty-labs/rifty', { environment: 'npm' })]);
    expect(hasPublishTrust(parseTrustList(env), 'rifty-labs/rifty', 'release.yml')).toBe(false);
    const staged = npmTrustListJson([{ ...config('rifty-labs/rifty'), permissions: [] }]);
    expect(hasPublishTrust(parseTrustList(staged), 'rifty-labs/rifty', 'release.yml')).toBe(false);
  });

  it('the CLI the script pipes into exits 0 only on a match', () => {
    const run = (stdin: string) => {
      try {
        execFileSync(
          'node',
          ['tools/publishing/trusted-publisher.mjs', 'rifty-labs/rifty', 'release.yml'],
          { input: stdin, stdio: ['pipe', 'ignore', 'ignore'] },
        );
        return 0;
      } catch (error) {
        return (error as { status: number }).status;
      }
    };
    expect(run(npmTrustListJson([config('vanilla-wave/rifty'), config('rifty-labs/rifty')]))).toBe(
      0,
    );
    expect(run(npmTrustListJson([config('vanilla-wave/rifty')]))).toBe(1);
    expect(run('')).toBe(1);
  });
});
