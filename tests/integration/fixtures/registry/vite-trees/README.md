# Vite starter installs

Original npm archives. `provenance.json` gives package/version, registry URL,
SHA-512 SRI, length and relative archive path. Nine archives reused from
other fixtures. One copy per version across package managers.

Captured from empty installs of each enclosed manifest with scripts disabled.
npm used `--os=rifty --cpu=wasm32`. pnpm used the enclosed workspace settings.
Locks retained verbatim. Manifests formatted with Biome. Walk node_modules without dereferencing symlinks.
Record each installed package root with its manifest name and version,
and each link with its literal target, relative to node_modules, in
`layout.json`. All archived file contents compared against both installs.
Exclude host-specific pnpm metadata and generated shell launchers.
The three separately supplied twins have independent SRI in provenance.

`tests/integration/twin-vite.test.ts` starts a fresh process per tree.
The install manifest supplies the dependencies. The measured starter has
no `type` field. Keeping the install harness's `type: commonjs` changes the
Vite 8 bundle on both native Node and rifty.

Separate unawaited lifecycle probe:
`pnpm exec tsx tests/integration/fixtures/twin-vite.mts vite8-npm --unawaited`.
