// The lightningcss transformer runs bundleAsync with CSS modules; build minifies CSS with lightningcss.
// Pattern without `[hash]`: the twin's hash input differs from native's (`vite.hash.config.js`).
export default {
  css: {
    transformer: 'lightningcss',
    lightningcss: { targets: { chrome: 80 << 16 }, cssModules: { pattern: '[name]_[local]' } },
  },
  build: { cssMinify: 'lightningcss' },
  server: { hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
};
