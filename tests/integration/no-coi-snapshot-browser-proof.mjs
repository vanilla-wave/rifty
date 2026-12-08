import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { withClientServer } from './client-bundle-browser-proof.mjs';

/** Packed public producer/SDK and copied worker; headerless native OPFS throughout. */
export async function provePackedNoCoiSnapshots(
  root,
  profile = 'snapshot',
  registryOrigin = undefined,
) {
  const entry = (await readdir(resolve(root, 'dist/assets'))).find((name) =>
    /^noCoiProject-.*\.js$/u.test(name),
  );
  assert(entry, 'missing packed SDK acceptance entry');
  const metadata = JSON.parse(
    await readFile(resolve(root, `dist/producer-vite-${profile}.json`), 'utf8'),
  );
  const update = JSON.parse(
    await readFile(resolve(root, 'dist/producer-vite-update.json'), 'utf8'),
  );
  await withClientServer(root, async (browser, base) => {
    const context = await browser.newContext();
    const acquisition = [];
    const snapshots = [];
    context.on('request', (request) => {
      if (/npm-registry|registry\.npmjs|eddy/iu.test(request.url()))
        acquisition.push(request.url());
      if (/producer-vite-(?:snapshot|update|frozen)\.tar\.gz/u.test(request.url()))
        snapshots.push(request.url());
    });
    const descriptor = {
      assetUrl: `${base}/dist/producer-vite-${profile}.tar.gz`,
      snapshotId: metadata.snapshotId,
      templateId: metadata.templateId,
    };
    const changed = {
      assetUrl: `${base}/dist/producer-vite-update.tar.gz`,
      snapshotId: update.snapshotId,
      templateId: update.templateId,
    };
    const invoke = (page, method, ...args) =>
      page.evaluate(async ({ method, args }) => globalThis.packedSdkProject[method](...args), {
        method,
        args,
      });
    const boot = async (
      page,
      namespace = `packed-sdk-${profile}`,
      fault = undefined,
      registryUrl = undefined,
    ) => {
      await page.goto(base);
      await page.evaluate((entry) => import(entry), `/dist/assets/${entry}`);
      assert.deepEqual(
        await invoke(
          page,
          'boot',
          `${base}/dist/rifty/no-coi-toolchain-worker.js`,
          namespace,
          fault,
          registryUrl,
        ),
        { coi: false, backend: 'opfs' },
      );
    };
    try {
      let page = await context.newPage();
      await boot(page);
      await invoke(page, 'seed');
      await invoke(page, 'seedCache');
      const cacheBefore = await invoke(page, 'cacheTree');
      await invoke(page, 'apply', descriptor);
      if (profile === 'frozen') assert.deepEqual(await invoke(page, 'cacheTree'), cacheBefore);
      let build = await invoke(page, 'build');
      assert.equal(build.exitCode, 0);
      assert.match(build.js, /packed-sdk-initial/u);
      await invoke(
        page,
        'write',
        '/main.js',
        'document.body.textContent = "packed-sdk-saved-edit";',
      );
      const dependency = `${await invoke(page, 'read', '/node_modules/vite/package.json')}\n `;
      await invoke(page, 'write', '/node_modules/vite/package.json', dependency);
      if (profile === 'frozen') assert.deepEqual(await invoke(page, 'cacheTree'), cacheBefore);
      await invoke(page, 'dispose');
      // Replay keeps the baseline same-page reopen; frozen proves the closed-page reopen (I2).
      if (profile === 'frozen') {
        await page.close();
        page = await context.newPage();
      }
      const acquired = snapshots.length;
      await boot(page);
      await invoke(page, 'open');
      assert.equal(snapshots.length, acquired, 'saved open fetched an unused artifact');
      assert.equal(await invoke(page, 'read', '/node_modules/vite/package.json'), dependency);
      build = await invoke(page, 'build');
      assert.equal(build.exitCode, 0);
      assert.match(build.js, /packed-sdk-saved-edit/u);
      await assert.rejects(invoke(page, 'apply', descriptor), /conflict/iu);
      assert.equal(await invoke(page, 'read', '/node_modules/vite/package.json'), dependency);
      await invoke(page, 'apply', descriptor, true);
      assert.equal((await invoke(page, 'build')).exitCode, 0);
      if (profile === 'frozen') assert.deepEqual(await invoke(page, 'cacheTree'), cacheBefore);
      assert.notEqual(changed.snapshotId, descriptor.snapshotId);
      await assert.rejects(invoke(page, 'apply', changed), /conflict/iu);
      await invoke(page, 'apply', changed, true);
      assert.equal(JSON.parse(await invoke(page, 'read', '/package.json')).version, '1.0.1');
      assert.equal(
        JSON.parse(await invoke(page, 'read', '/node_modules/ms/package.json')).version,
        '2.0.0',
      );
      build = await invoke(page, 'build');
      assert.equal(build.exitCode, 0);
      assert.match(build.js, /packed-sdk-saved-edit/u);

      await invoke(page, 'write', '/package-lock.json', '{broken');
      await invoke(page, 'dispose');
      await boot(page);
      await invoke(page, 'open');
      const local = await invoke(page, 'evaluate', "require('/project/local.cjs');void 0");
      assert.equal(local.result.ok, true);
      assert.match(local.output, /packed-sdk-independent-source/u);
      // Upstream Node packages read the saved tree; no legacy adapter needs the lock.
      const invalidLockBuild = await invoke(page, 'build');
      assert.equal(invalidLockBuild.exitCode, 0);
      assert.match(invalidLockBuild.js, /packed-sdk-saved-edit/u);
      assert.equal(await invoke(page, 'read', '/package-lock.json'), '{broken');
      await invoke(page, 'apply', changed, true);
      assert.equal((await invoke(page, 'build')).exitCode, 0);
      await invoke(page, 'dispose');
      await page.close();

      page = await context.newPage();
      await boot(page, `packed-sdk-interrupted-${profile}`, 'hold');
      await invoke(page, 'seed');
      await invoke(page, 'beginApply', descriptor);
      await page.waitForFunction(() => globalThis.packedSdkProject.state().held, undefined, {
        timeout: 60_000,
      });
      assert.deepEqual(await invoke(page, 'state'), { held: true, applyState: 'pending' });
      await page.close();
      page = await context.newPage();
      await boot(page, `packed-sdk-interrupted-${profile}`);
      await invoke(page, 'open');
      const independent = await invoke(page, 'evaluate', "require('/project/local.cjs');void 0");
      assert.equal(independent.result.ok, true);
      assert.match(independent.output, /packed-sdk-independent-source/u);
      await assert.rejects(invoke(page, 'build'));
      await invoke(page, 'apply', descriptor, true);
      assert.equal((await invoke(page, 'build')).exitCode, 0);
      await invoke(page, 'dispose');
      await page.close();

      page = await context.newPage();
      await boot(page, `packed-sdk-quota-${profile}`, 'quota');
      await invoke(page, 'seed');
      await assert.rejects(invoke(page, 'apply', descriptor), /persist|quota/iu);
      await invoke(page, 'open');
      assert.equal(
        (await invoke(page, 'evaluate', "require('/project/local.cjs');void 0")).result.ok,
        true,
      );
      await invoke(page, 'dispose');
      await page.close();
      assert.deepEqual(
        acquisition,
        [],
        'SDK snapshot/saved use attempted registry/Eddy acquisition',
      );
      console.log(
        `Packed no-COI SDK: Chromium/${browser.version()}, ${profile}, real Vite 7.3.6 apply/build/edit/reopen/force/update/native interruption+quota; zero registry/Eddy requests`,
      );
      if (profile === 'frozen')
        await proveColdFrozenInstall(context, boot, invoke, descriptor, registryOrigin, {
          assetUrl: `${base}/dist/producer-vite-snapshot.tar.gz`,
          snapshotId: JSON.parse(
            await readFile(resolve(root, 'dist/producer-vite-snapshot.json'), 'utf8'),
          ).snapshotId,
          templateId: metadata.templateId,
        });
    } finally {
      await context.close();
    }
  });
}

/**
 * Cold cache after frozen apply (ADR-0547 2026-12-07): install over the lock fetches exactly the
 * substitute tarball the lock records, no metadata, lock unchanged. When the registry cannot serve
 * it: the text each reader gets, and its exit run their way.
 */
async function proveColdFrozenInstall(context, boot, invoke, descriptor, registryOrigin, replay) {
  assert(registryOrigin, 'frozen cold-install proof needs the packed registry');
  const registryRequests = [];
  context.on('request', (request) => {
    if (request.url().startsWith(registryOrigin)) registryRequests.push(request.url());
  });
  const substituteRequests = () => registryRequests.filter((url) => url.includes('esbuild-wasm'));
  const fresh = async (namespace) => {
    const page = await context.newPage();
    await boot(page, namespace, undefined, registryOrigin);
    await invoke(page, 'seed');
    await invoke(page, 'apply', descriptor);
    return page;
  };
  // Registry reachable: terminal and SDK each reinstall the lock exactly.
  let page = await fresh('packed-sdk-cold-install-fetch-frozen');
  const lockText = await invoke(page, 'read', '/package-lock.json');
  const lock = JSON.parse(lockText).packages;
  const trigger = lock['node_modules/esbuild'];
  const substituteEntry = lock['node_modules/esbuild-wasm'];
  const substitute = `esbuild-wasm@${substituteEntry.version}`;
  const tarball = `/esbuild-wasm-${substituteEntry.version}.tgz`;
  const installed = await invoke(page, 'terminal', 'npm install');
  assert.equal(installed.exitCode, 0, installed.stderr);
  assert.deepEqual(
    substituteRequests().map((url) => url.endsWith(tarball)),
    [true],
    'exactly the recorded substitute tarball, no packument',
  );
  assert.equal(await invoke(page, 'read', '/package-lock.json'), lockText, 'lock unchanged');
  await invoke(page, 'dispose');
  await page.close();
  registryRequests.length = 0;
  page = await fresh('packed-sdk-cold-install-fetch-sdk-frozen');
  assert.deepEqual(await invoke(page, 'install', registryOrigin), { ok: true });
  assert.deepEqual(
    substituteRequests().map((url) => url.endsWith(tarball)),
    [true],
  );
  assert.equal(await invoke(page, 'read', '/package-lock.json'), lockText, 'lock unchanged');
  await invoke(page, 'dispose');
  await page.close();
  // Registry cannot serve the substitute (seam: its next two tarball requests answer 404).
  let refusals = 2;
  await context.route(
    (url) => url.href.startsWith(registryOrigin) && url.pathname.endsWith(tarball),
    (route) =>
      refusals-- > 0 ? route.fulfill({ status: 404, body: 'not found' }) : route.continue(),
  );
  registryRequests.length = 0;
  page = await fresh('packed-sdk-cold-install-frozen');
  const text = [
    `EBROKENLOCK: package-lock.json installs esbuild@${trigger.version} from its substitute ${substitute} (shadow recipe ${trigger.riftyShadowRecipe}), but the tarball cache holds no intact copy of it.`,
    `Downloading it from ${substituteEntry.resolved} failed (Failed to fetch tarball ${substituteEntry.resolved}: 404).`,
    'The lockfile is unchanged: run install again once that URL serves the tarball. If it no longer will, delete package-lock.json and run install again: it re-resolves through the registry, and installed versions may change.',
  ].join(' ');
  const terminal = await invoke(page, 'terminal', 'npm install');
  assert.equal(terminal.exitCode, 1, terminal.stderr);
  assert.equal(terminal.stderr, `npm: ${text}\n`);
  const sdk = await invoke(page, 'install', registryOrigin);
  assert.deepEqual(sdk, { ok: false, message: text });
  assert.equal(refusals, 0, 'both refusals came from the one recorded fetch each');
  // SDK exit, as the host runs it.
  await invoke(page, 'remove', '/package-lock.json');
  registryRequests.length = 0;
  assert.deepEqual(await invoke(page, 'install', registryOrigin), { ok: true });
  assert(
    substituteRequests().length > 0,
    'lockless install resolves the substitute from the registry',
  );
  await invoke(page, 'dispose');
  await page.close();
  // Terminal exit, as the terminal user runs it.
  registryRequests.length = 0;
  page = await fresh('packed-sdk-cold-install-lockless-frozen');
  const lockless = await invoke(page, 'terminal', 'rm package-lock.json && npm install');
  assert.equal(lockless.exitCode, 0, lockless.stderr);
  assert(
    substituteRequests().length > 0,
    'lockless install resolves the substitute from the registry',
  );
  await invoke(page, 'dispose');
  await page.close();
  // ADR-0547 §Consequences: on an unchanged project the replay-profile snapshot restores the exact install.
  registryRequests.length = 0;
  page = await fresh('packed-sdk-cold-install-replay-frozen');
  await invoke(page, 'apply', replay);
  assert.deepEqual(await invoke(page, 'install', registryOrigin), { ok: true });
  assert.equal(await invoke(page, 'read', '/package-lock.json'), lockText, 'exact reinstall');
  assert.deepEqual(substituteRequests(), [], 'exact reinstall reads the replay cache');
  await invoke(page, 'dispose');
  await page.close();
  console.log(
    'Frozen cold-cache install, registry reachable: terminal and SDK reinstalled the lock, one substitute tarball each, lock unchanged',
  );
  console.log(
    `Frozen cold-cache install, registry refusing: terminal stderr: ${terminal.stderr.trimEnd()}`,
  );
  console.log(`Frozen cold-cache install, toolchain.install rejection: ${sdk.message}`);
  console.log(
    'Frozen cold-cache exits: SDK rm lock + toolchain.install and terminal rm lock + npm install re-resolved; unchanged project + replay snapshot exact',
  );
}
