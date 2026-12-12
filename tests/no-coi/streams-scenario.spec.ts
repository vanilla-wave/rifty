import { CONSUMER_PINS } from '../../packages/isolate-host/tests/stream-consumer-pins.ts';
import {
  CONSUMERS,
  differingRows,
  maskCounts,
  nodePin,
} from '../../packages/isolate-host/tests/stream-consumers.ts';
import {
  ARCHIVE,
  BROWSER_SKIPPED_ROWS,
  CARRIER,
  MATRICES,
  NODE_RACE_ROWS,
  type Program,
  entriesOf,
  inNode,
  manifest,
  programFile,
  sha256Entry,
  skipArgs,
  verdict,
  withoutRaceRows,
  workspace,
} from '../../packages/isolate-host/tests/streams-scenario.ts';
import {
  type Pin,
  browserMasks,
  masked,
  pinOf,
} from '../../packages/isolate-host/tests/zlib-scenario.ts';
import { STEP_URL, UNPACK, serveSteps } from '../browser-unit/fixtures/zlib-scenario.ts';
import { type Page, expect, test } from './fixtures/test.ts';

// node-streams goal carrier (backlog epics/node-streams-as-in-node/map.md item 0), no-COI SDK host
// (Chromium). Each case has its own page and sandbox: the program's files unpacked by a guest
// `node` to `/ss/s<id>` (the zlib carrier's helpers), run as `project({ root }).run('node
// <program>')` against live `node <program>` over the same files. Today's outcome pinned whole
// (with the run's `status` and failure); the owning unit compares with Node. COI Workbench twin:
// tests/browser-unit.

/** The completion's `error`, its `stack` under `browserMasks`. */
type Failure = Readonly<Record<string, string>>;
interface SdkPin extends Pin {
  readonly status: string;
  readonly worker: string;
  readonly effects: unknown;
  readonly failure: Failure | null;
}

/**
 * Today's outcome, measured on main d19d891b9: whole stderr under `browserMasks`. A guard has none.
 * A throw from an async task fails the run (exit code null; backlog
 * distribution/no-coi-command-unhandled-rejection-exit).
 */
const PINS: Readonly<Record<string, SdkPin>> = {
  'c-xlsx-roundtrip': {
    exitCode: 0,
    stdout: `writeBuffer ok 
readFile threw TypeError: stream.close is not a function
`,
    stderr: '',
    output: `in.xlsx!cd#0000 name="[Content_Types].xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0x9c0db91 csize=345 usize=1264 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=0
in.xlsx!cd#0001 name="_rels/" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x10 offset=394
in.xlsx!cd#0002 name="_rels/.rels" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0xda499ff2 csize=233 usize=587 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=430
in.xlsx!cd#0003 name="xl/" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x10 offset=704
in.xlsx!cd#0004 name="xl/_rels/" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x10 offset=737
in.xlsx!cd#0005 name="xl/_rels/workbook.xml.rels" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0x56b12484 csize=233 usize=697 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=776
in.xlsx!cd#0006 name="xl/worksheets/" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x10 offset=1065
in.xlsx!cd#0007 name="xl/worksheets/sheet1.xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0x164f6293 csize=492 usize=1068 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=1109
in.xlsx!cd#0008 name="xl/sharedStrings.xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0x47b51438 csize=171 usize=246 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=1655
in.xlsx!cd#0009 name="xl/theme/" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x10 offset=1876
in.xlsx!cd#0010 name="xl/theme/theme1.xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0xdf309b76 csize=1569 usize=7961 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=1915
in.xlsx!cd#0011 name="xl/styles.xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0x5e803b05 csize=630 usize=1539 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=3533
in.xlsx!cd#0012 name="docProps/" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x10 offset=4206
in.xlsx!cd#0013 name="docProps/app.xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0x8ed8f77a csize=387 usize=804 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=4245
in.xlsx!cd#0014 name="docProps/core.xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=<masked> csize=<masked> usize=<masked> extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=4678
in.xlsx!cd#0015 name="xl/workbook.xml" made=0x14 need=10 flags=0x0 method=8 time=<masked> crc=0x12ac888e csize=347 usize=626 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=4725
in.xlsx!eocd disk=0 cdDisk=0 entriesHere=16 entries=16 cdSize=966 cdOffset=5117 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
in.xlsx!local#0000 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0x9c0db91 csize=345 usize=1264 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=345:1e05d7bd7b04a1db2ea486009e4bdddbe3224b0b4406261fdb9669c501672d97 content=1264:0ee6278b34e013e933862925f7cc8fbfa34529af82df0b64f7e7de9d8e31084e descriptor=none
in.xlsx!local#0001 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 content=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 descriptor=none
in.xlsx!local#0002 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0xda499ff2 csize=233 usize=587 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=233:5ad7f61fcb29f78ed338931577f98325fc40259c1b4adbb8bd09f94688b02c0c content=587:1285b20099c64699001f9d90ea040ca1c177fa99bc3ae8a841128874820f01a4 descriptor=none
in.xlsx!local#0003 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 content=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 descriptor=none
in.xlsx!local#0004 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 content=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 descriptor=none
in.xlsx!local#0005 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0x56b12484 csize=233 usize=697 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=233:b3a6bec70cec13a628181a9a857f5b1c2fb101bcdcb37cf15d1d4dd228c94240 content=697:db152538ca9d0a12609bf550b2577971a880d45d8ba0799dfe277871531bb3b1 descriptor=none
in.xlsx!local#0006 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 content=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 descriptor=none
in.xlsx!local#0007 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0x164f6293 csize=492 usize=1068 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=492:822cf16aae682e13b56b573d47162b0d19feab963cf7a0b3c8c10b8c313fb85f content=1068:96a293dca7217643fd2534edba56758199ddf8774575e649cd6242d174ae2671 descriptor=none
in.xlsx!local#0008 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0x47b51438 csize=171 usize=246 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=171:d7c9456af6320bdab392ada608d5787f28d080f6546a95bb4358f7a9b115d87f content=246:2cc860482e908f45ed5c3c13c1390c484b6a7a606be37c68ed248c62c4bd0e35 descriptor=none
in.xlsx!local#0009 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 content=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 descriptor=none
in.xlsx!local#0010 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0xdf309b76 csize=1569 usize=7961 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=1569:d97ac6916c0620e129e391dca660709e5ae7dd4017985df54e1284968c167491 content=7961:f857ef82e4c0e273a16e5efcf5cb12ff7a9943851cbdbd992cd2722616b271ed descriptor=none
in.xlsx!local#0011 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0x5e803b05 csize=630 usize=1539 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=630:a3df2b8a6a5a4a8cc637567d998289fb41cf68128992bce4e7506f9eb0747a27 content=1539:b162294abd5acb68586c0433eae4f5c97480787c08dda49d1fa145f3b7b0a692 descriptor=none
in.xlsx!local#0012 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 content=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 descriptor=none
in.xlsx!local#0013 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0x8ed8f77a csize=387 usize=804 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=387:7555958dac21dfe584ec5f07e524ffe12cbc0b92bff6edca680986ffba919c75 content=804:351686dafc92b804882bc4a5b2b5d8e61a218ddeeba980588aa6a93659084e5a descriptor=none
in.xlsx!local#0014 name==cd need=10 flags=0x0 method=8 time=<masked> crc=<masked> csize=<masked> usize=<masked> extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=<masked> content=masked-times:792e3aef103f422afdf0d049ae13527118d6ee0fd2b91a5c972616e5927b2fd0 descriptor=none
in.xlsx!local#0015 name==cd need=10 flags=0x0 method=8 time=<masked> crc=0x12ac888e csize=347 usize=626 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=347:7a15ca3ec5d162663b8f055fd478b357641d49f8fd74c09da1cd8728996c897a content=626:f034bd45edb557b11f3452e6732994cd2636bbd3dfb30d687c466f0ad47bf049 descriptor=none
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-csv-read': {
    exitCode: 0,
    stdout: `csv threw TypeError: stream.close is not a function
`,
    stderr: '',
    output: `in.csv sha256 69e3f7d86e55a164d25cc34e15e3102daf7cd40f67b98913016cbfafcfe98d09
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-graceful-fs': {
    exitCode: 0,
    stdout: `createWriteStream threw TypeError: Class constructor FileWriteStream cannot be invoked without 'new'
`,
    stderr: '',
    output: null,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'no',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-unzip-stored': {
    exitCode: 0,
    stdout: `close, then listing threw Error [ENOENT]: ENOENT: no such file or directory, scandir '/ss/sc-unzip-stored/unz'
`,
    stderr: '',
    output: `a.zip!cd#0000 name="a.txt" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x7811f98b csize=9890 usize=9890 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=0
a.zip!cd#0001 name="dir/" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x10 offset=9925
a.zip!cd#0002 name="dir/b.txt" made=0x14 need=10 flags=0x0 method=0 time=<masked> crc=0x225e88ee csize=31411 usize=31411 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 disk=0 iattr=0x0 eattr=0x0 offset=9959
a.zip!eocd disk=0 cdDisk=0 entriesHere=3 entries=3 cdSize=156 cdOffset=41409 comment=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
a.zip!local#0000 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x7811f98b csize=9890 usize=9890 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=9890:eb06cb57b0a7944a5fdd77b42dc87f454b57a87c6c11d32a10edcd710d9d3d03 content=9890:eb06cb57b0a7944a5fdd77b42dc87f454b57a87c6c11d32a10edcd710d9d3d03 descriptor=none
a.zip!local#0001 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x0 csize=0 usize=0 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 content=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 descriptor=none
a.zip!local#0002 name==cd need=10 flags=0x0 method=0 time=<masked> crc=0x225e88ee csize=31411 usize=31411 extra=0:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 data=31411:0f882365d720e9c4fc399ff41f81728abe2196760810a9da2f7913759d05207b content=31411:0f882365d720e9c4fc399ff41f81728abe2196760810a9da2f7913759d05207b descriptor=none
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-for-await': {
    exitCode: 0,
    stdout: `for-await threw TypeError: fs.createReadStream(...) is not a function or its return value is not async iterable
`,
    stderr: '',
    output: `in.bin sha256 d08928a168952dcd1f23061570816ee3b9d5c5c01ec65e00adbda68d328f4dbb
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-late-listener': {
    exitCode: 0,
    stdout: `exit bytes 0 end false
`,
    stderr: '',
    output: `in.txt sha256 91e3faafd322bcdf160f3f0ce886acb092b9b9e2a1e8526b40f21a8898a8700b
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-readable-read': {
    exitCode: 0,
    stdout: `exit bytes 0 end true
`,
    stderr: '',
    output: `in.txt sha256 24f3158d242f72ab36abd6ff23fa6b7c05c338c77a2666b97ac123d76b661f46
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-transform-big': {
    exitCode: 0,
    stdout: `size true bytes true 6027b5bbeb770447 maxInFlight<=1MiB false
`,
    stderr: `maxInFlight 16777216
`,
    output: `big.bin sha256 6027b5bbeb7704477c7cdb74d484a7ce6491512887f6385b1f3eb6550c75858b
big.out sha256 6027b5bbeb7704477c7cdb74d484a7ce6491512887f6385b1f3eb6550c75858b
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'c-pipeline-asyncgen': {
    exitCode: 0,
    stdout: `pipeline threw TypeError: pipeline: argument must be a stream (index 1 received a non-stream value)
`,
    stderr: '',
    output: `in.txt sha256 dc77b5b303347f6c9ee23a7acd7f618144e8d318df793b27017c9afff9a031f5
out.txt sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm1-lifecycle': {
    exitCode: 0,
    stdout: `Writable _write cb twice => 
Writable _final cb twice => prefinish,prefinish,finish,close
Transform _transform cb twice => data x,data y
Writable _construct cb twice => 
Writable _destroy cb twice => close
Readable destroy(err): sync destroyed/errored => sync destroyed=true errored=undefined,error boom,close
Readable _destroy replaces error => error orig,close
Readable _construct before _read => read,end
zlibBuffer shape: end(buf) -> data/end -> close() -> _destroy => prefinish,data ab,finish,end,close,close cb
zlibOnError shape: destroy(err) inside _transform => error Z_DATA_ERROR:invalid,close
Readable to end + Writable ended: close after end/finish => W finish,W close,R end
closed/destroyed/errored after destroy(err), each class => sync Readable:undefined/true/undefined Writable:false/true/undefined Duplex:undefined/true/undefined Transform:undefined/true/undefined,later Readable:undefined/true Writable:true/true Duplex:undefined/true Transform:undefined/true
async Transform success: destroyed at end/finish/close => finish destroyed=false closed=undefined,end destroyed=false closed=undefined
prototype _destroy is a function => undefined,undefined,undefined,undefined
`,
    stderr: '',
    output: null,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'no',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm2-core-members': {
    exitCode: 0,
    stdout: `Readable readableFlowing/isPaused: new, on(data), pause, resume => new undefined/no isPaused,on(data) undefined/no isPaused,pause undefined/no isPaused,resume undefined/no isPaused
fs.ReadStream readableFlowing/isPaused: new, on(data), pause, resume => new undefined/no isPaused,on(data) undefined/no isPaused,threw r.pause is not a function
Writable writableNeedDrain below/over hwm, after drain => start undefined,below undefined,over undefined,drain undefined
Duplex writableNeedDrain => start undefined,below undefined,over undefined,drain undefined
fs.WriteStream writableNeedDrain => start undefined,below undefined,over undefined,drain undefined
Symbol.asyncDispose / Symbol.dispose on each class prototype => Readable:undefined/undefined Writable:undefined/undefined Duplex:undefined/undefined Transform:undefined/undefined PassThrough:undefined/undefined
await r[Symbol.asyncDispose](): destroyed, errored => no asyncDispose
`,
    stderr: '',
    output: `m.out sha256 bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721
m.txt sha256 d69e68988157833272305aaf21f453c800346e8a3640db6578e260215542e5d4
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm3-legacy-stream': {
    exitCode: 0,
    stdout: `prototype chain => Readable:false Writable:false Duplex:false Transform:false PassThrough:false,Stream->EE:true
instanceof Stream => false,false,false,false
fs streams instanceof Stream => false,false
Stream.prototype.pipe is the legacy pipe => undefined,true
`,
    stderr: '',
    output: `l.out sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
l.txt sha256 acac86c0e609ca906f632b0e2dacccb2b77d22b0621f20ebece1a4835b93f6f0
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  // Its «fs.read(fd) loop over 16 MiB» row equals Node since runtime-js/fs-callbacks-io-turn (PR #468).
  'm4-readstream': {
    exitCode: 0,
    stdout: `instanceof Readable; prototype chain; isReadable => false,false,
member types => pause:undefined resume:undefined read:undefined setEncoding:undefined unpipe:undefined unshift:undefined wrap:undefined push:undefined iterator:undefined map:undefined filter:undefined toArray:undefined close:undefined destroy:function pipe:function _read:undefined _destroy:undefined _construct:undefined open:undefined,asyncIterator:undefined
property values at create => readable=undefined readableLength=undefined readableHighWaterMark=undefined readableEncoding=undefined readableEnded=undefined readableObjectMode=undefined destroyed=false closed=undefined errored=undefined pending=undefined bytesRead=undefined fd=undefined flags=undefined mode=undefined start=[Function: start] end=undefined autoClose=undefined
property values at end => threw rs.resume is not a function
ReadStream(path) without new => threw Class constructor FileReadStream cannot be invoked without '
graceful-fs shape: ReadStream.apply(this) + prototype open override => threw Class constructor FileReadStream cannot be invoked without '
class extends fs.ReadStream => "hello"
paused buffer: no listener 30ms, then readableLength and data => readableLength=undefined,no settle in 3s
pause in first data, resume after 20ms => no settle in 3s
setEncoding utf8, highWaterMark 5, split code points => threw rs.setEncoding is not a function
encoding option base64 / utf16le / latin1 with highWaterMark 4 (decoder across chunks) => base64:threw fs.createReadStream(...) is not a function or its return val,utf16le:threw fs.createReadStream(...) is not a function or its return val,latin1:threw fs.createReadStream(...) is not a function or its return val,hex:threw fs.createReadStream(...) is not a function or its return val
encoding option through 'data' (no for await): base64 / utf16le / latin1 / hex, highWaterMark 4 => base64:YQBi|AGMA|ZABlAGYA|ZwBo|AGkA|agDpAP8A|AAE9|2ADe|IQA=,utf16le:ab|cd|ef|gh|ij|éÿ|Ā�|�!,latin1:a\u0000b\u0000|c\u0000d\u0000|e\u0000f\u0000|g\u0000h\u0000|i\u0000j\u0000|é\u0000ÿ\u0000|\u0000\u0001=Ø|\u0000Þ!\u0000,hex:61006200|63006400|65006600|67006800|69006a00|e900ff00|00013dd8|00de2100
read(3) sized reads => 
for await break: destroy and close => threw rs is not async iterable,close
timers run while 16 MiB streams (for await) => threw fs.createReadStream(...) is not a function or its return val
timers run during an fs.read(fd) loop over 16 MiB (the fd source alone) => bytes=16777216,ticks>0=true
close(cb) mid-read => close
destroy(err): error then close, errored => close errored=undefined
pipe to slow Writable: max dest writableLength => max<=128KiB=false,max=300000
missing file: error code and close => error ENOENT,close
Node's ReadStream source: fs.open + fs.read(fd) + fs.close callbacks => fd=number,read=5,"hello"
Readable.from(fs.ReadStream) / toArray => threw Readable.from: the "iterable" argument must implement Symbol
`,
    stderr: '',
    output: `r-16m.bin sha256 b70a752bfdf8d3446d286dc7562cc34093f611be1c88867c062b35b442b0bd04
r-big.txt sha256 29aa987eab9aee830fdd20595bcedef67e8674f4eeac6f017598e7ff8719da23
r-enc.bin sha256 659f67ac449bcc74051a0286790862c2b0735d381ca6a1e5cd29af7a8b3d9e32
r-enc2.bin sha256 659f67ac449bcc74051a0286790862c2b0735d381ca6a1e5cd29af7a8b3d9e32
r-utf8.txt sha256 322feef3144cd0e5187e89584c64eb82308d2e87cc08c099f30798c71bcd4bd8
r.txt sha256 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm5-writestream': {
    exitCode: 0,
    stdout: `instanceof Writable; prototype chain; isWritable => false,false,
member types => write:function end:function cork:undefined uncork:undefined setDefaultEncoding:undefined destroy:function close:undefined destroySoon:undefined _write:undefined _writev:undefined _final:undefined _destroy:undefined _construct:undefined open:function
property values at create => writable=undefined writableLength=undefined writableHighWaterMark=undefined writableEnded=undefined writableFinished=undefined writableCorked=undefined writableObjectMode=undefined destroyed=false closed=undefined errored=undefined pending=undefined bytesWritten=undefined fd=undefined flags={ readable: false, writable: true, create: true, exclusive: false, truncate: true, append: false, directory: false, noFollow: false } mode=438 start=undefined pos=undefined autoClose=undefined
property values after end => writable=undefined writableLength=undefined writableHighWaterMark=undefined writableEnded=undefined writableFinished=undefined writableCorked=undefined writableObjectMode=undefined destroyed=false closed=undefined errored=undefined pending=undefined bytesWritten=undefined fd=undefined flags={ readable: false, writable: true, create: true, exclusive: false, truncate: true, append: false, directory: false, noFollow: false } mode=438 start=undefined pos=undefined autoClose=undefined
WriteStream(path) without new => threw Class constructor FileWriteStream cannot be invoked without 
graceful-fs shape: WriteStream.apply(this) + prototype open override => threw Class constructor FileWriteStream cannot be invoked without 
class extends fs.WriteStream => "cls"
write() returns false over highWaterMark, then drain => w1=true,w2=false,drain
cork/uncork: one file content => threw ws.cork is not a function
event order end(cb): finish/close/cb => open,ready,end cb,finish,close
close(cb) before end: pending writes land => threw ws.close is not a function
write after end: callback and error => cb ERR_STREAM_WRITE_AFTER_END:write after end,error ERR_STREAM_WRITE_AFTER_END:write after end
destroy(err): error, close, errored => close errored=undefined
timers run while a WriteStream writes 16 MiB in 64 KiB chunks => bytes=16777216,ticks>0=true
Readable.pipe(ws) with slow source: bytes and finish => finish,close,"123"
`,
    stderr: '',
    output: `w0.txt sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
w1.txt sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
w10.txt sha256 6ca7ea2feefc88ecb5ed6356ed963f47dc9137f82526fdd25d618ea626d0803f
w11.txt sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
w12.txt sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
w13.txt sha256 8eb42f7b670ca9b0842a3a7d5c141db2bdc8cb3b98c55b7ffb18e1615fac50ce
w14.txt sha256 a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3
w2.txt sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
w3.txt sha256 ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
w6.txt sha256 84cdb981037648c41f06dea25de7dcb2f26c5b965a47e8e2cc44b33e0412ad66
w7.txt sha256 bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721
w8.txt sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
w9.txt sha256 2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm6-transform-duplex': {
    exitCode: 0,
    stdout: `Transform objectMode hwm 2, 8 writes, nobody reads => true true true true true true true true,transformCalls=8,readableLength=8,writableLength=0
Transform bytes: writes of 1 KiB until write() is false (cap 1000) => acceptedBeforeFalse=1000,transformCalls=1000,readableLength=1024000
PassThrough -> slow Writable, producer honors write(): max PassThrough buffer => max<=256KiB=false,max=1048576
Transform event order end("x") => T,F,prefinish,data,finish,end
Duplex event order end("x") with readable ended => finish,data,end
Duplex writable members => undefined undefined undefined,corked=undefined
per-side objectMode options => T.writableObjectMode=false,T.writableHighWaterMark=65536,PT.readableObjectMode=false
allowHalfOpen false: readable end ends writable => end,finish
`,
    stderr: '',
    output: null,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'no',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm7-pipeline-stages': {
    exitCode: 0,
    stdout: `promises.pipeline(Readable, async gen, Writable) => threw pipeline: argument must be a stream (index 1 received a non-
promises.pipeline(async gen source, Writable) => threw pipeline: argument must be a stream (index 0 received a non-
promises.pipeline(Readable, async fn sink) returns value => threw pipeline: argument must be a stream (index 1 received a non-
callback pipeline(Readable, async gen, Writable) => threw pipeline: argument must be a stream (index 1 received a non-
async gen stage throws: error reaches callback => threw pipeline: argument must be a stream (index 1 received a non-
pipeline(Readable, PassThrough, Writable) success cb args => w z,cb args=2 undef undef
finished(readable) success cb args => cb args=0
finished on a Writable destroyed before any write => cb args=0 
finished on a Readable destroyed before end => cb args=0 
finished on a Transform destroyed after a write => cb args=0 
close(cb)-shape (finished + destroy) on a Transform that already errored => 
`,
    stderr: '',
    output: null,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'no',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm8-constructor-options': {
    exitCode: 0,
    stdout: `options highWaterMark -1 => Readable:ok hwm=-1/- Writable:ok hwm=-/-1 Duplex:ok hwm=-1/-1 Transform:ok hwm=-1/-1
options highWaterMark NaN => Readable:ok hwm=NaN/- Writable:ok hwm=-/NaN Duplex:ok hwm=NaN/NaN Transform:ok hwm=NaN/NaN
options highWaterMark "16" => Readable:ok hwm=16/- Writable:ok hwm=-/16 Duplex:ok hwm=16/16 Transform:ok hwm=16/16
options highWaterMark 1.5 => Readable:ok hwm=1.5/- Writable:ok hwm=-/1.5 Duplex:ok hwm=1.5/1.5 Transform:ok hwm=1.5/1.5
options readableHighWaterMark -1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options writableHighWaterMark -1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options signal 1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options signal {} => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options encoding "nope" => Readable:ERR_UNKNOWN_ENCODING Writable:ok hwm=-/65536 Duplex:ERR_UNKNOWN_ENCODING Transform:ERR_UNKNOWN_ENCODING
options defaultEncoding "nope" => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options read 1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options write 1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options transform 1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options destroy 1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
options construct 1 => Readable:ok hwm=65536/- Writable:ok hwm=-/65536 Duplex:ok hwm=65536/65536 Transform:ok hwm=65536/65536
write(chunk, '', cb): empty encoding (zlib's flush() passes '') => threw ERR_UNKNOWN_ENCODING:Unknown encoding: 
`,
    stderr: '',
    output: null,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'no',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm9-abort-stop-propagation': {
    exitCode: 0,
    stdout: `promises.pipeline(r, w, {signal}), abort after a stopping listener => NotImplementedError,destroyed=false/false
finished(r, {signal}) after a stopping listener => threw NotImplementedError
addAbortSignal(signal, r) after a stopping listener => error ABORT_ERR,destroyed=true
readable.map(fn, {signal}) after a stopping listener => ABORT_ERR
readable.reduce(fn, init, {signal}) after a stopping listener => ABORT_ERR
`,
    stderr: '',
    output: null,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'no',
      persistence: 'flushed',
    },
    failure: null,
  },
  'm10-abort-order-leak': {
    exitCode: 0,
    stdout: `a guest abort listener added after pipeline sees the source destroyed => guest sees destroyed=false
listeners left on the signal after 10000 completed reduce({signal}) => listeners=n/a
listeners left on the signal after 40000 completed finished(r, {signal}) => threw NotImplementedError
`,
    stderr: '',
    output: null,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'no',
      persistence: 'flushed',
    },
    failure: null,
  },
  'w1-fs-windows': {
    exitCode: 0,
    stdout: `ws instanceof Writable / isWritable => false,
callback pipeline(rs, ws): cb, destroyed/closed, bytes => cb none,destroyed=false,closed=undefined,bytes=100000
callback pipeline(rs, PassThrough, ws): cb, bytes => cb none,bytes=100000
promises.pipeline(rs, async gen, ws) => threw TypeError
ws.destroy(err) mid-pipe: error event on ws => 
late finished(ws) after close => no cb
`,
    stderr: '',
    output: `win-0.out sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
win-1.out sha256 0af6d7a00b4c067cea9f902fe29603150d22434d95c503525e2db5bb625e81d2
win-2.out sha256 0af6d7a00b4c067cea9f902fe29603150d22434d95c503525e2db5bb625e81d2
win-3.out sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
win-4.out sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
win-5.out sha256 2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881
win.txt sha256 0af6d7a00b4c067cea9f902fe29603150d22434d95c503525e2db5bb625e81d2
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
  // A guard since unit 5 (PR #728): equal to Node but its race rows, «fs.read callback vs a timer due now» and
  // «fs.write then fs.close» (`NODE_RACE_ROWS`); this pin keeps the guest's lines of them.
  // The first: main `timer,read cb,immediate`, `timer,immediate,read cb` since runtime-js/fs-callbacks-io-turn (PR #468).
  'b1-bindings': {
    exitCode: 0,
    stdout: `Buffer.isEncoding per name => utf8:true UTF8:true utf-8:true UTF-8:true Utf8:true ucs2:true UCS2:true ucs-2:true utf16le:true UTF16LE:true utf-16le:true latin1:true LATIN1:true binary:true BINARY:true base64:true BASE64:true base64url:true hex:true HEX:true ascii:true ASCII:true nope:false '':false
buf.toString(name) per name => utf8:41fd00fdfd UTF8:41fd00fdfd utf-8:41fd00fdfd UTF-8:41fd00fdfd Utf8:41fd00fdfd ucs2:4100 UCS2:4100 ucs-2:4100 utf16le:4100 UTF16LE:4100 utf-16le:4100 latin1:41e900ff80 LATIN1:41e900ff80 binary:41e900ff80 BINARY:41e900ff80 base64:51656b412f34413d BASE64:51656b412f34413d base64url:51656b415f3441 hex:34316539303066663830 HEX:34316539303066663830 ascii:4169007f00 ASCII:4169007f00 nope:threw TypeError ERR_UNKNOWN_ENCODING: Unknown encoding: nope '':threw TypeError ERR_UNKNOWN_ENCODING: Unknown encoding: 
Buffer.from(str, name) per name => utf8:41c3a9 UTF8:41c3a9 utf-8:41c3a9 UTF-8:41c3a9 Utf8:41c3a9 ucs2:4100e900 UCS2:4100e900 ucs-2:4100e900 utf16le:4100e900 UTF16LE:4100e900 utf-16le:4100e900 latin1:41e9 LATIN1:41e9 binary:41e9 BINARY:41e9 base64: BASE64: base64url: hex: HEX: ascii:41e9 ASCII:41e9 nope:threw TypeError ERR_UNKNOWN_ENCODING: Unknown encoding: nope '':41c3a9
new StringDecoder(name).write+end per name => utf8:41fd00fdfd UTF8:41fd00fdfd utf-8:41fd00fdfd UTF-8:41fd00fdfd Utf8:41fd00fdfd ucs2:4100 UCS2:4100 ucs-2:4100 utf16le:4100 UTF16LE:4100 utf-16le:4100 latin1:41e900ff80 LATIN1:41e900ff80 binary:41e900ff80 BINARY:41e900ff80 base64:51656b412f34413d BASE64:51656b412f34413d base64url:51656b415f3441 hex:34316539303066663830 HEX:34316539303066663830 ascii:4169007f00 ASCII:4169007f00 nope:threw TypeError ERR_UNKNOWN_ENCODING: Unknown encoding: nope '':41fd00fdfd
events.addAbortListener => typeof=function,aborted,disposable=function
fs.writev / fs.fsync / fs.writevSync / fs.fsyncSync types => writev:function fsync:function writevSync:function fsyncSync:function fdatasync:function
fs.read callback vs a timer due now => timer,immediate,read cb
fs.write then fs.close in the same tick: bytes land => write cb ok,close cb ok,"data"
`,
    stderr: '',
    output: `b.txt sha256 ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
w.txt sha256 3a6eb0790f39ac87c94f3856b2dd2c5d110e6811602261a9a923d3bb23adc8b7
`,
    status: 'exited',
    worker: 'retained',
    effects: {
      applied: 'yes',
      persistence: 'flushed',
    },
    failure: null,
  },
};

/** A run's cap: with the oracle's bound, below the test's 300 s. */
const RUN_CAP_MS = 180_000;
const root = process.cwd().replaceAll('\\', '/');
const masks = browserMasks(root);

interface SdkRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly status: string;
  readonly worker: string;
  readonly effects: unknown;
  readonly failure: Failure | null;
  /** Written file → its bytes (an archive) or its sha256 by the page's WebCrypto. */
  readonly files: [string, { bytes: number[] } | { sha256: string }][];
}

/**
 * The program's run in a fresh SDK sandbox on `page`, its written files read back by the page.
 * `serviceWorker`: the sandbox registers its service worker (the no-COI child route needs it).
 */
async function inSdk(
  page: Page,
  p: Program,
  args: readonly string[],
  serviceWorker = false,
): Promise<SdkPin> {
  await serveSteps(page, () => new Map([[p.id, { files: workspace(p) }]]));
  await page.goto('/no-coi-harness.html');
  const r = await page.evaluate(
    async ({ root, url, id, program, args, unpack, archive, cap, sw }): Promise<SdkRun> => {
      interface Outcome {
        stdout: string;
        stderr: string;
        exitCode: number | null;
        status: string;
        worker: string;
        effects: unknown;
        error?: Record<string, string>;
      }
      interface Sandbox {
        fs: {
          writeFile(p: string, d: Uint8Array | string): Promise<void>;
          readFile(p: string): Promise<Uint8Array>;
          readdir(p: string): Promise<readonly { name: string; isDirectory: boolean }[]>;
        };
        project(o: { root: string }): {
          run(line: string): { completion: Promise<Outcome>; stop(): Promise<unknown> };
        };
        dispose(): void;
      }
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = (await createSandbox({
        requireCrossOriginIsolation: false,
        ...(sw ? { serviceWorkerUrl: '/sw.js' } : { skipServiceWorker: true }),
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      })) as Sandbox;
      try {
        const body = new Uint8Array(await (await fetch(url)).arrayBuffer());
        await sandbox.fs.writeFile(`/ss/s${id}.bin`, body);
        await sandbox.fs.writeFile('/ss/zunpack.cjs', unpack);
        const unpacked = await sandbox
          .project({ root: '/ss' })
          .run(`node zunpack.cjs s${id}.bin s${id}`).completion;
        if (unpacked.exitCode !== 0) throw new Error(`unpack: ${unpacked.stderr}`);
        const dir = `/ss/s${id}`;
        const run = sandbox.project({ root: dir }).run(['node', program, ...args].join(' '));
        const first = await Promise.race([
          run.completion,
          new Promise<'cap'>((res) => setTimeout(() => res('cap'), cap)),
        ]);
        if (first === 'cap') {
          await run.stop();
          throw new Error(`${id}: no exit within ${cap / 1000} s`);
        }
        const done = first;
        const files: [string, { bytes: number[] } | { sha256: string }][] = [];
        const walk = async (rel: string): Promise<void> => {
          for (const e of await sandbox.fs.readdir(rel === '' ? dir : `${dir}/${rel}`)) {
            const path = rel === '' ? e.name : `${rel}/${e.name}`;
            if (path === 'node_modules' || path === program) continue;
            if (e.isDirectory) {
              await walk(path);
              continue;
            }
            const b = await sandbox.fs.readFile(`${dir}/${path}`);
            files.push([
              path,
              new RegExp(archive).test(path)
                ? { bytes: Array.from(b) }
                : {
                    sha256: Array.from(
                      new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(b))),
                      (x) => x.toString(16).padStart(2, '0'),
                    ).join(''),
                  },
            ]);
          }
        };
        await walk('');
        const e = done.error;
        return {
          stdout: done.stdout,
          stderr: done.stderr,
          exitCode: done.exitCode,
          status: done.status,
          worker: done.worker,
          effects: done.effects,
          failure: e === undefined ? null : { ...e },
          files,
        };
      } finally {
        sandbox.dispose();
      }
    },
    {
      root,
      url: `${STEP_URL}${p.id}`,
      id: p.id,
      program: programFile(p),
      args,
      unpack: UNPACK,
      archive: ARCHIVE.source,
      cap: RUN_CAP_MS,
      sw: serviceWorker,
    },
  );
  const entries = await Promise.all(
    r.files.map(([path, f]) =>
      'sha256' in f
        ? [[path, sha256Entry(f.sha256)] as [string, string]]
        : entriesOf(path, Uint8Array.from(f.bytes)),
    ),
  );
  const pin = pinOf(
    { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, output: manifest(entries.flat()) },
    masks,
  );
  const failure =
    r.failure === null
      ? null
      : Object.fromEntries(
          Object.entries(r.failure).map(([k, v]) => [k, k === 'stack' ? masked(v, masks) : v]),
        );
  return { ...pin, status: r.status, worker: r.worker, effects: r.effects, failure };
}

test.describe('node-streams goal scenario vs Node (no-COI SDK)', () => {
  for (const p of [...CARRIER, ...MATRICES]) {
    const rows = BROWSER_SKIPPED_ROWS[p.id] ?? [];
    const title = [verdict(p), ...rows.map((r) => `row «${r.row}» skipped ${r.why}`)].join('; ');
    test(`${p.id} ${p.title} — ${title}`, async ({ page }) => {
      test.setTimeout(300_000);
      const args = skipArgs(rows);
      const rifty = await inSdk(page, p, args);
      const node = {
        ...pinOf(await inNode(p, args)),
        status: 'exited',
        worker: 'retained',
        effects: rifty.effects,
        failure: null,
      };
      const pin = PINS[p.id];
      // A pin when an owner is named, or when Node races a row (the pin keeps the guest's line of it).
      const races = p.id in NODE_RACE_ROWS;
      expect(pin === undefined, 'a pin exactly when an owner is named or Node races a row').toBe(
        p.owners.length === 0 && !races,
      );
      if (pin === undefined) return expect(rifty).toEqual(node);
      expect(rifty).toEqual(pin);
      const mine = withoutRaceRows(p.id, rifty);
      const live = withoutRaceRows(p.id, node, true);
      // No owner left: a guard, equal to live Node but its race rows.
      if (p.owners.length === 0)
        return expect(mine, 'a guard: Node-race rows dropped').toEqual(live);
      expect(mine, 'the pin is a gap against live Node (Node-race rows dropped)').not.toEqual(live);
    });
  }
});

/** The SDK's report of a run that exits on its own, its effects applied when it wrote files (unit 8b). */
const sdkExited = (output: string | null) => ({
  status: 'exited',
  worker: 'retained',
  effects: { applied: output === null ? 'no' : 'yes', persistence: 'flushed' },
  failure: null,
});

test.describe('unit 8b consumer rows vs Node (no-COI SDK)', () => {
  for (const p of CONSUMERS) {
    test(`${p.id} ${p.title}`, async ({ page }) => {
      test.setTimeout(300_000);
      // With its service worker, as the SDK runs: the no-COI child route needs it (C3).
      const rifty = await inSdk(page, p, [], true);
      const oracle = maskCounts(pinOf(await inNode(p)));
      expect(oracle, "Node's side").toEqual(nodePin(p.id, 'pipe'));
      // A run that exits as Node's does: the SDK's own report of it (pinned, not copied from rifty).
      const node = { ...oracle, ...sdkExited(oracle.output) };
      const pin = CONSUMER_PINS.sdk[p.id];
      expect(rifty).toEqual(pin?.outcome ?? node);
      expect(differingRows(node, rifty), 'differing keys = the pin’s owned keys').toEqual(
        Object.keys(pin?.rows ?? {}).sort(),
      );
    });
  }
});
