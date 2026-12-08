// Vite's default CSS-module pattern `[hash]_[local]`: native lightningcss hashes the path under
// `projectRoot`; lightningcss-wasm ignores `projectRoot` and hashes the absolute path.
import config from './vite.config.js';

const { cssModules: _pattern, ...lightningcss } = config.css.lightningcss;
export default { ...config, css: { ...config.css, lightningcss } };
