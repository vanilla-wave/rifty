// Wrapper re-exporting `@riftydev/runtime-js/worker` after `./no-coi-owner-fs-setup.ts`
// (alphabetically `f` < `w`) so Biome import sorting preserves ESM evaluation order
// without an extra dynamic-import waterfall.
export { runtimeWorkerStorage } from '@riftydev/runtime-js/worker';
