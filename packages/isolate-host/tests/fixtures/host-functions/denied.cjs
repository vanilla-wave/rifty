// node denied.cjs (goal scenario step 3): the model's next version asks for a URL outside the
// service's allow-list — caught once, then uncaught (its promise held: not the GC-lost rejection).
const host = require('rifty:host');

async function main() {
  try {
    await host.downloadImage('https://evil.example/x.png');
  } catch (e) {
    console.log(
      JSON.stringify({
        name: e.name,
        message: e.message,
        code: e.code,
        keys: Object.keys(e),
        error: e instanceof Error,
        proto: Object.getPrototypeOf(e) === Error.prototype,
        stack: e.stack,
      }),
    );
  }
  await host.downloadImage('https://evil.example/x.png');
}
module.exports = main();
