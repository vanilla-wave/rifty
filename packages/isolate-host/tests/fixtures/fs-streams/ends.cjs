// `node ends.cjs <case>`: what a program that ends around an fs stream prints and leaves.
const fs = require('node:fs');
fs.writeFileSync('in.txt', 'hello');
const CASES = {
  'read error unheard': () => fs.createReadStream('none.txt'),
  'write error unheard': () => fs.createWriteStream('no/such'),
  'write after end unheard': () => {
    const w = fs.createWriteStream('w.txt');
    w.end('a');
    w.write('b');
  },
  'natural exit, not ended': () => void fs.createWriteStream('w.txt').write('a'),
  'natural exit, ended': () => void fs.createWriteStream('w.txt').end('a'),
  'natural exit, a batch': () => {
    const w = fs.createWriteStream('w.txt');
    for (let i = 0; i < 5; i++) w.write(String(i));
  },
  'natural exit, corked': () => {
    const w = fs.createWriteStream('w.txt');
    w.cork();
    w.write('a');
  },
  'natural exit, read without a consumer': () => void fs.createReadStream('in.txt'),
  'exit() at once': () => {
    fs.createWriteStream('w.txt').end('a');
    process.exit(3);
  },
  'exit() in finish': () => {
    fs.createWriteStream('w.txt')
      .on('finish', () => process.exit(3))
      .end('a');
  },
  'exit() in a write callback': () => {
    const w = fs.createWriteStream('w.txt');
    w.write('a', () => process.exit(3));
    w.write('b');
  },
  'a throw in a write callback': () => {
    fs.createWriteStream('w.txt').end('a', () => {
      throw new Error('mine');
    });
  },
  'a throw in a data listener': () => {
    fs.createReadStream('in.txt').on('data', () => {
      throw new Error('mine');
    });
  },
  'a throw in an open listener': () => {
    fs.createReadStream('in.txt').on('open', () => {
      throw new Error('mine');
    });
  },
  'open() called': () =>
    fs
      .createReadStream('in.txt')
      .on('close', () => console.log('close'))
      .resume()
      .open(),
};
if (process.argv[2] === 'list') console.log(JSON.stringify(Object.keys(CASES)));
else {
  process.on('exit', (code) =>
    console.log(
      `exit ${code}`,
      fs.existsSync('w.txt') ? fs.readFileSync('w.txt', 'utf8') : 'absent',
    ),
  );
  CASES[process.argv[2]]();
}
