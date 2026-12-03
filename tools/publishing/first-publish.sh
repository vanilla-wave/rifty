#!/usr/bin/env bash
#
# One-time FIRST publish of the rifty packages with a token (the tag's 17: 16
# libs + the @riftydev/eddy service). Do not rerun the unfiltered command on a
# live scope. Pass --only <filter> for each newly added name, and for the
# isolate packages' hand draft (they are out of the unfiltered set).
#
# Why a token (just this once): npm OIDC trusted publishing cannot create a
# package name that does not exist yet (npm/cli#8544). After this initial
# publish, add a GitHub Actions trusted publisher to each package on npmjs.com
# (see docs/public/publishing.md) and every subsequent release is TOKENLESS via
# .github/workflows/release.yml on a `v*` tag.
#
# The publish set = release.yml's: ./packages/* minus @riftydev/isolate-* (15,
# incl. agent and the sdk umbrella), @riftydev/shadow-registry, and the
# @riftydev/eddy service (services/eddy). The isolate packages are a manual
# draft channel until their goal is release-ready (docs/public/publishing.md
# §Isolate packages). apps/playground + test fixtures stay private and are
# never matched by the filter.
#
# Usage:
#   NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh
#   NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --dry-run
#   NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/new-package
#   ... --only @riftydev/new-package --tag next   # dist-tag (pnpm's default is latest, also for a prerelease)
#
# The token needs publish rights to the @riftydev scope. Since these names don't
# exist yet, a granular token can't pre-select them — create it with
# "All packages" + Read and write + Bypass 2FA (npm removed classic/automation
# tokens in Nov 2025). It is read from $NPM_TOKEN and never written to disk: the
# throwaway npmrc holds the literal string `${NPM_TOKEN}`, which pnpm interpolates
# from the environment at read time. The temp file is removed on exit.

set -euo pipefail
cd "$(dirname "$0")/../.."

DRY=""
ONLY=""
TAG=()
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY="--dry-run"
      echo "▶ DRY RUN — packs and publishes nothing." ;;
    --only)
      shift
      ONLY="${1:-}"
      [ -n "$ONLY" ] || { echo "✗ --only needs a package filter, e.g. --only @riftydev/new-package" >&2; exit 2; } ;;
    --tag)
      shift
      [ -n "${1:-}" ] || { echo "✗ --tag needs a dist-tag, e.g. --tag next" >&2; exit 2; }
      TAG=(--tag "$1") ;;
    *)
      echo "✗ unknown argument: $1 (expected --dry-run, --only <filter>, --tag <dist-tag>)" >&2; exit 2 ;;
  esac
  shift
done

echo "▶ building libraries (tsup → dist/)…"
pnpm build:libs
pnpm check:third-party-notices

echo "▶ bundling LICENSE into each package…"
for d in packages/*/ tools/shadow-registry/ services/eddy/; do
  cp LICENSE "$d/LICENSE"
done

# Throwaway auth config. It contains the LITERAL `${NPM_TOKEN}` placeholder, not
# the secret — pnpm interpolates it from the environment when reading the file,
# so the token never lands on disk. Removed on any exit.
NPMRC="$(mktemp)"
# Clean up the temp auth file AND the LICENSE copies (they exist only to ride
# along in each tarball; the source of truth is the repo-root ./LICENSE).
trap 'rm -f "$NPMRC" packages/*/LICENSE tools/shadow-registry/LICENSE services/eddy/LICENSE' EXIT
{
  echo '//registry.npmjs.org/:_authToken=${NPM_TOKEN}'
  echo '@riftydev:registry=https://registry.npmjs.org/'
} >"$NPMRC"

if [ -n "$ONLY" ]; then
  FILTERS=(--filter "$ONLY")
  echo "▶ publishing ONLY $ONLY (access public)…"
else
  FILTERS=(--filter "./packages/*" --filter '!@riftydev/isolate-*' --filter "@riftydev/shadow-registry" --filter "@riftydev/eddy")
  echo "▶ publishing @riftydev/* (incl. the @riftydev/sdk umbrella + eddy, access public)…"
fi
NPM_CONFIG_USERCONFIG="$NPMRC" \
  pnpm -r "${FILTERS[@]}" \
  publish --access public --no-git-checks ${TAG[@]+"${TAG[@]}"} $DRY

if [ -n "$DRY" ]; then
  echo "✓ dry run complete — packed cleanly."
else
  echo "✓ published. Next: on npmjs.com add a GitHub Actions trusted publisher to"
  echo "  each published name (owner=vanilla-wave, repo=rifty, workflow=release.yml)."
  echo "  Then 'git tag vX.Y.Z && git push origin vX.Y.Z' publishes tokenlessly."
  echo "  Revoke this token once that is verified."
fi
