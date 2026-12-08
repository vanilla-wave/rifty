// FIXTURE_EXIT_BEFORE_REPORT: a `vitest run` that ends with status 0 before any reporter's
// `onFinished` — the shape a silent test-ids reporter takes. `vitest list` is left alone.
export default function setup() {
  if (!process.argv.includes('list')) process.exit(0);
}
