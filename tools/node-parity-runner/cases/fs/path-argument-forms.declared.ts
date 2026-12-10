/**
 * `path-argument-forms`' declared cells: rifty answers otherwise than Node. Key: `member style form
 * content options`; the answers as the case prints them. Owner: backlog
 * `runtime-js/fs-argument-checks-before-path` (a member checks its own arguments before the path is
 * read: the fix is in the members' order, not in the reading).
 */
type Pins = Record<string, { node: string; rifty: string }>;

/** Same answer on main (`cb4ed944b`). */
const SAME_AS_MAIN: Pins = {
  'readFile s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'readFile s string empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'readFile s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'readFile s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'readFile s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'readFile s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'readFile s URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'readFile c string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile c string empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile c Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile c Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile c Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile c Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile c URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile c URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'readFile p string ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile p string empty bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile p Buffer ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile p Buffer empty bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile p Uint8Array ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile p Uint8Array empty bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'readFile p URL ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'writeFile s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_UNKNOWN_ENCODING||-path',
  },
  'writeFile s string empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_UNKNOWN_ENCODING||-path',
  },
  'writeFile s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_UNKNOWN_ENCODING||-path',
  },
  'writeFile s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_UNKNOWN_ENCODING||-path',
  },
  'writeFile s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_UNKNOWN_ENCODING||-path',
  },
  'writeFile s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_UNKNOWN_ENCODING||-path',
  },
  'writeFile s URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_UNKNOWN_ENCODING||-path',
  },
  'writeFile s URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'appendFile s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'appendFile s string nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'appendFile s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'appendFile s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile s URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'appendFile s URL nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile s URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'appendFile c string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile c string nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile c Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile c Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile c Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile c Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile c URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile c URL nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile c URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'appendFile p string ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile p string nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile p Buffer ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile p Buffer nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile p Uint8Array ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile p Uint8Array nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile p URL ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'appendFile p URL nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'appendFile p URL other scheme bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_URL_SCHEME||-path',
  },
  'readdir s string ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'readdir s Buffer ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'readdir s Uint8Array ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'readdir s URL ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'readdir s URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'readlink s URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'mkdir s string ordinary bad': { node: 'throws ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'mkdir s string nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'mkdir s Buffer ordinary bad': { node: 'throws ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'mkdir s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'mkdir s Uint8Array ordinary bad': { node: 'throws ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'mkdir s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'mkdir s URL ordinary bad': { node: 'throws ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'mkdir s URL nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'mkdir s URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'mkdir p string nul bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'mkdir p Buffer nul bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'mkdir p Uint8Array nul bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'mkdir p URL nul bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'mkdir p URL other scheme bad': {
    node: 'error ERR_INVALID_URL_SCHEME||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rmdir s string ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir s Buffer ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir s Uint8Array ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir s URL ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir c string ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir c Buffer ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir c Uint8Array ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir c URL ordinary bad': { node: 'throws ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir p string ordinary bad': { node: 'error ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir p Buffer ordinary bad': { node: 'error ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir p Uint8Array ordinary bad': { node: 'error ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'rmdir p URL ordinary bad': { node: 'error ERR_OUT_OF_RANGE||-path', rifty: 'ok' },
  'open s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s string empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s string nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s URL nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open s URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws EINVAL|open|-path',
  },
  'open c string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c string empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c string nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'open c string nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c Buffer nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'open c Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'open c Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c Uint8Array nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'open c Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'open c URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open c URL nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'open c URL nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'open c URL other scheme ok': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'error ERR_INVALID_URL_SCHEME||-path',
  },
  'open c URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'error ERR_INVALID_URL_SCHEME||-path',
  },
  'open p string ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open p string empty bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open p Buffer ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open p Buffer empty bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open p Uint8Array ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open p Uint8Array empty bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'open p URL ordinary bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error EINVAL|open|-path',
  },
  'opendir s URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p string ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'opendir p string ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p string empty bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p string nul ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p string nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Buffer ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'opendir p Buffer ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Buffer empty bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Buffer nul ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Buffer nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Uint8Array ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'opendir p Uint8Array ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Uint8Array empty bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Uint8Array nul ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p Uint8Array nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p URL ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'opendir p URL ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p URL nul ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p URL nul bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'opendir p URL other scheme ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_URL_SCHEME||-path',
  },
  'opendir p URL other scheme bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_URL_SCHEME||-path',
  },
  'realpath s Uint8Array ordinary ok': { node: 'throws ENOENT|lstat|+path', rifty: 'ok' },
  'realpath s Uint8Array nul ok': {
    node: 'throws ENOENT|lstat|+path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'realpath c Uint8Array ordinary ok': { node: 'error ENOENT|lstat|+path', rifty: 'ok' },
  'realpath c Uint8Array nul ok': {
    node: 'error ENOENT|lstat|+path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'utimes s string nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'utimes s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'utimes s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'utimes s URL nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'utimes s URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'truncate s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'truncate s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'truncate s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'truncate s URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'truncate c string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'truncate c string nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'truncate c Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'truncate c Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'truncate c Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'truncate c Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'truncate c URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'truncate c URL nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'truncate c URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'truncate p string ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'truncate p Buffer ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'truncate p Uint8Array ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'truncate p URL ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'mkdtemp s string ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'mkdtemp s string empty ok': { node: 'throws EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp s string empty bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'mkdtemp s Buffer ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'mkdtemp s Buffer empty ok': { node: 'throws EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp s Buffer empty bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'mkdtemp s Uint8Array ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'mkdtemp s Uint8Array empty ok': { node: 'throws EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp s Uint8Array empty bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'mkdtemp s URL ordinary bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'ok' },
  'mkdtemp s URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'mkdtemp c string empty ok': { node: 'error EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp c Buffer empty ok': { node: 'error EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp c Uint8Array empty ok': { node: 'error EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp p string empty ok': { node: 'error EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp p Buffer empty ok': { node: 'error EINVAL|mkdtemp|+path', rifty: 'ok' },
  'mkdtemp p Uint8Array empty ok': { node: 'error EINVAL|mkdtemp|+path', rifty: 'ok' },
  'copyFile s string ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s string empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s string nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s Buffer ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s Buffer empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s Uint8Array ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s Uint8Array empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s URL ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s URL nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile s URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws EINVAL|copyfile|-path',
  },
  'copyFile c string ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile c string empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile c Buffer ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile c Buffer empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile c Uint8Array ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile c Uint8Array empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile c URL ordinary bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile p string ordinary bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile p string empty bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile p Buffer ordinary bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile p Buffer empty bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile p Uint8Array ordinary bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile p Uint8Array empty bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'copyFile p URL ordinary bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error EINVAL|copyfile|-path',
  },
  'rename s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'rename s string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'rename s string nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ||-path',
  },
  'rename s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'rename s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'rename s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ||-path',
  },
  'rename s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'rename s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'rename s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ||-path',
  },
  'rename s URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'rename s URL nul bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'rename s URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ||-path',
  },
  'rename c string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rename c string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rename c string nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c string nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rename c Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rename c Buffer nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rename c Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rename c Uint8Array nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ERR_INVALID_ARG_TYPE||-path',
  },
  'rename c URL nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c URL nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ERR_INVALID_ARG_VALUE||-path',
  },
  'rename c URL other scheme ok': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'error ERR_INVALID_URL_SCHEME||-path',
  },
  'rename c URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'error ERR_INVALID_URL_SCHEME||-path',
  },
  'link s string ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link s string empty ok': { node: 'throws ENOENT|link|+path', rifty: 'throws ||-path' },
  'link s string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link s string nul ok': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link s string nul bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link s Buffer ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link s Buffer empty ok': { node: 'throws ENOENT|link|+path', rifty: 'throws ||-path' },
  'link s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link s Buffer nul ok': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link s Buffer nul bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link s Uint8Array ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link s Uint8Array empty ok': { node: 'throws ENOENT|link|+path', rifty: 'throws ||-path' },
  'link s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link s Uint8Array nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ||-path',
  },
  'link s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ||-path',
  },
  'link s URL ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link s URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link s URL nul ok': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link s URL nul bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link s URL other scheme ok': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ||-path',
  },
  'link s URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ||-path',
  },
  'link c string ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link c string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link c string empty ok': { node: 'error ENOENT|link|+path', rifty: 'throws ||-path' },
  'link c string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link c string nul ok': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link c string nul bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link c Buffer ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link c Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link c Buffer empty ok': { node: 'error ENOENT|link|+path', rifty: 'throws ||-path' },
  'link c Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link c Buffer nul ok': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link c Buffer nul bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link c Uint8Array ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link c Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link c Uint8Array empty ok': { node: 'error ENOENT|link|+path', rifty: 'throws ||-path' },
  'link c Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link c Uint8Array nul ok': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ||-path',
  },
  'link c Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ||-path',
  },
  'link c URL ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'link c URL ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'link c URL nul ok': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link c URL nul bad': { node: 'throws ERR_INVALID_ARG_VALUE||-path', rifty: 'throws ||-path' },
  'link c URL other scheme ok': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ||-path',
  },
  'link c URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ||-path',
  },
  'link p string ordinary ok': { node: 'ok', rifty: 'error ||-path' },
  'link p string ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'link p string empty ok': { node: 'error ENOENT|link|+path', rifty: 'error ||-path' },
  'link p string empty bad': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'error ||-path' },
  'link p string nul ok': { node: 'error ERR_INVALID_ARG_VALUE||-path', rifty: 'error ||-path' },
  'link p string nul bad': { node: 'error ERR_INVALID_ARG_VALUE||-path', rifty: 'error ||-path' },
  'link p Buffer ordinary ok': { node: 'ok', rifty: 'error ||-path' },
  'link p Buffer ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'link p Buffer empty ok': { node: 'error ENOENT|link|+path', rifty: 'error ||-path' },
  'link p Buffer empty bad': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'error ||-path' },
  'link p Buffer nul ok': { node: 'error ERR_INVALID_ARG_VALUE||-path', rifty: 'error ||-path' },
  'link p Buffer nul bad': { node: 'error ERR_INVALID_ARG_VALUE||-path', rifty: 'error ||-path' },
  'link p Uint8Array ordinary ok': { node: 'ok', rifty: 'error ||-path' },
  'link p Uint8Array ordinary bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'link p Uint8Array empty ok': { node: 'error ENOENT|link|+path', rifty: 'error ||-path' },
  'link p Uint8Array empty bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ||-path',
  },
  'link p Uint8Array nul ok': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ||-path',
  },
  'link p Uint8Array nul bad': {
    node: 'error ERR_INVALID_ARG_VALUE||-path',
    rifty: 'error ||-path',
  },
  'link p URL ordinary ok': { node: 'ok', rifty: 'error ||-path' },
  'link p URL ordinary bad': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'error ||-path' },
  'link p URL nul ok': { node: 'error ERR_INVALID_ARG_VALUE||-path', rifty: 'error ||-path' },
  'link p URL nul bad': { node: 'error ERR_INVALID_ARG_VALUE||-path', rifty: 'error ||-path' },
  'link p URL other scheme ok': {
    node: 'error ERR_INVALID_URL_SCHEME||-path',
    rifty: 'error ||-path',
  },
  'link p URL other scheme bad': {
    node: 'error ERR_INVALID_URL_SCHEME||-path',
    rifty: 'error ||-path',
  },
  'cp s string ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'cp s string empty bad': { node: 'throws ERR_INVALID_ARG_TYPE||-path', rifty: 'throws ||-path' },
  'cp s string nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'cp s Buffer ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'cp s Buffer ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'cp s Buffer empty bad': { node: 'throws ERR_INVALID_ARG_TYPE||-path', rifty: 'throws ||-path' },
  'cp s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'cp s Uint8Array ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'cp s Uint8Array ordinary bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'cp s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ||-path',
  },
  'cp s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'cp s URL ordinary ok': { node: 'ok', rifty: 'throws ||-path' },
  'cp s URL ordinary bad': { node: 'throws ERR_INVALID_ARG_TYPE||-path', rifty: 'throws ||-path' },
  'cp s URL nul bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_ARG_VALUE||-path',
  },
  'cp s URL other scheme bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ERR_INVALID_URL_SCHEME||-path',
  },
  'cp c Buffer ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'cp c Uint8Array ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'cp p Buffer ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'cp p Uint8Array ordinary ok': { node: 'error ERR_INVALID_ARG_TYPE||-path', rifty: 'ok' },
  'watchFile s string nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'watchFile s Buffer nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'watchFile s Uint8Array nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'watchFile s URL nul bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
  'watchFile s URL other scheme bad': {
    node: 'throws ERR_INVALID_URL_SCHEME||-path',
    rifty: 'throws ERR_INVALID_ARG_TYPE||-path',
  },
};

/**
 * Changed by PR #757: the empty path with an option Node refuses first. Main acted on the cwd
 * (`EISDIR`, `ENOTEMPTY`, ok); rifty now answers the walk's `ENOENT` (Linux's for `''`).
 */
const CHANGED_BY_THIS_PR: Pins = {
  'appendFile s string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ENOENT|open|+path',
  },
  'appendFile s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ENOENT|open|+path',
  },
  'appendFile s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ENOENT|open|+path',
  },
  'appendFile c string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'appendFile c Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'appendFile c Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'appendFile p string empty bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'appendFile p Buffer empty bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'appendFile p Uint8Array empty bad': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'readdir s string empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ENOENT|scandir|+path',
  },
  'readdir s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ENOENT|scandir|+path',
  },
  'readdir s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ENOENT|scandir|+path',
  },
  'readlink s string empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ENOENT|readlink|+path',
  },
  'readlink s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ENOENT|readlink|+path',
  },
  'readlink s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_VALUE||-path',
    rifty: 'throws ENOENT|readlink|+path',
  },
  'mkdir s string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ENOENT|mkdir|+path',
  },
  'mkdir s Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ENOENT|mkdir|+path',
  },
  'mkdir s Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'throws ENOENT|mkdir|+path',
  },
  'rmdir s string empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws ENOENT|rmdir|+path',
  },
  'rmdir s Buffer empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws ENOENT|rmdir|+path',
  },
  'rmdir s Uint8Array empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'throws ENOENT|rmdir|+path',
  },
  'rmdir c string empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error ENOENT|rmdir|+path',
  },
  'rmdir c Buffer empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error ENOENT|rmdir|+path',
  },
  'rmdir c Uint8Array empty bad': {
    node: 'throws ERR_OUT_OF_RANGE||-path',
    rifty: 'error ENOENT|rmdir|+path',
  },
  'rmdir p string empty bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error ENOENT|rmdir|+path',
  },
  'rmdir p Buffer empty bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error ENOENT|rmdir|+path',
  },
  'rmdir p Uint8Array empty bad': {
    node: 'error ERR_OUT_OF_RANGE||-path',
    rifty: 'error ENOENT|rmdir|+path',
  },
  'opendir p string empty ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|opendir|+path',
  },
  'opendir p Buffer empty ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|opendir|+path',
  },
  'opendir p Uint8Array empty ok': {
    node: 'error ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|opendir|+path',
  },
  'truncate c string empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'truncate c Buffer empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
  'truncate c Uint8Array empty bad': {
    node: 'throws ERR_INVALID_ARG_TYPE||-path',
    rifty: 'error ENOENT|open|+path',
  },
};

export const DECLARED: Pins = { ...SAME_AS_MAIN, ...CHANGED_BY_THIS_PR };
