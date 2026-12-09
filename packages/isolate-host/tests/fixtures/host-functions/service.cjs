// The goal scenario's service (`epics/isolate-host-guest-calls-host-functions`): its functions, given
// to rifty as `hostFunctions` and to live Node by `standin.cjs` — the same code answers both.
// A 1×1 PNG (`tests/library-pptxgenjs.test.ts`).
const LOGO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const SALES = {
  Q1: { quarter: 'Q1', regions: ['North', 'South'], values: [120, 95] },
  Q2: {
    quarter: 'Q2',
    regions: ['North', 'South'],
    values: [131.5, 102],
    logo: 'https://cdn.example/logo.png',
  },
};
const ALLOWED = new Set(['https://cdn.example/logo.png']);

module.exports = {
  /** Reads «its database». */
  async quarterSales({ quarter }) {
    return SALES[quarter];
  },
  /** Checks the URL against its allow-list, «downloads», returns the bytes. */
  async downloadImage(url) {
    if (!ALLOWED.has(url)) throw Object.assign(new Error('host not allowed'), { code: 'E_DENIED' });
    return LOGO;
  },
  /** The value it was given, back. */
  echo(value) {
    return value;
  },
};
