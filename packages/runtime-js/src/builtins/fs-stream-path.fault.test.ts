/**
 * Declared (compat `fs.md` row "fd and `WriteStream` reads and writes after `unlink` / rename"; owner
 * `backlog/vfs/fs-sync-fd-api-and-fsync-durability`): a `WriteStream` writes by its path at its offset
 * (ADR-0576 §2), no open-file handle. Node keeps the inode: after a rename the stream goes on writing the
 * renamed file (`log.1` = "one\ntwo\n"), after an unlink the unlinked file, `'finish'` either way. Here: the
 * bytes land in the file later put at the path, after the gap to the stream's offset; with no file at the
 * path the stream emits `ENOENT` (`'error'`).
 */
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, expect, it } from 'vitest';
import fs from './fs.ts';

afterEach(() => resetSyncMirror());
const burst = () => new Promise((r) => setTimeout(r, 0));

it('a WriteStream after a rename writes the file put at its path; after an unlink, ENOENT', async () => {
  setSyncMirror(new MemoryFsSync());
  const ws = fs.createWriteStream('/log.txt');
  const events: string[] = [];
  ws.on('error', (e: unknown) => {
    const { code, syscall } = e as NodeJS.ErrnoException;
    events.push(`error ${code} ${syscall}`);
  });
  ws.on('finish', () => {
    events.push('finish');
  });
  ws.write('one\n');
  await burst();
  fs.renameSync('/log.txt', '/log.1');
  fs.writeFileSync('/log.txt', 'NEW');
  ws.write('two\n');
  await burst();
  expect([fs.readFileSync('/log.1', 'latin1'), fs.readFileSync('/log.txt', 'latin1')]).toEqual([
    'one\n',
    'NEW\0two\n',
  ]);
  fs.unlinkSync('/log.txt');
  await new Promise((r) => ws.on('close', r).end('three\n'));
  expect(events).toEqual(['error ENOENT write']);
  expect(fs.existsSync('/log.txt')).toBe(false);
});
