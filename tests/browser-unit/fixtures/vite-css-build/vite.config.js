// The lightningcss transformer runs bundleAsync with CSS modules; build minifies CSS with lightningcss.
export default {
  css: { transformer: 'lightningcss', lightningcss: { targets: { chrome: 80 << 16 } } },
  build: { cssMinify: 'lightningcss' },
  server: { hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
};
