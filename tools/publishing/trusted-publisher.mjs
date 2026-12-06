#!/usr/bin/env node
// Does `npm trust list <pkg> --json` (stdin) hold the publish-capable config
// release.yml authenticates with? Exit 0 = yes, 1 = no. Used by
// setup-trusted-publishers.sh to skip already-trusted packages.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** npm ≥ 11.15 prints each config as its own `JSON.stringify(config, null, 2)`,
 *  blank-line separated — not one JSON document once a package has 2+ configs
 *  (npm/cli lib/trust-cmd.js `displayResponseBody`); no config → empty. */
export function parseTrustList(stdout) {
  const text = stdout.trim();
  if (text === '') return [];
  return JSON.parse(`[${text.replace(/^\}\n+\{$/gm, '},{')}]`);
}

/** Exactly the config release.yml uses: a staged-only publisher or an npm
 *  Environment binding cannot authenticate it. */
export function hasPublishTrust(configs, repository, file) {
  return configs.some(
    (entry) =>
      entry.type === 'github' &&
      entry.repository === repository &&
      entry.file === file &&
      !Object.hasOwn(entry, 'environment') &&
      Array.isArray(entry.permissions) &&
      entry.permissions.includes('createPackage'),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [repository, file] = process.argv.slice(2);
  process.exit(hasPublishTrust(parseTrustList(readFileSync(0, 'utf8')), repository, file) ? 0 : 1);
}
