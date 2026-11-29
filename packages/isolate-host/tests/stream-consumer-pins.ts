/**
 * Unit 8b's pins (generated from the stability runs named in the PR body, then reviewed): live Node's
 * whole outcome per program, and per host rifty's whole outcome where it differs from Node, each
 * differing key (`rowsOf`) with its owner. Measured on `d57f31f18`'s product code.
 */
import type { ConsumerPin, Host, RowsOutcome } from './stream-consumers.ts';

type NodeOutcome = Required<Pick<RowsOutcome, 'exitCode' | 'stdout' | 'stderr' | 'output'>>;

/** Node v24.16.0, stdin an empty pipe: ≥ 299/300 sequential and at 16 in parallel. */
export const CONSUMER_NODE: Readonly<Record<string, NodeOutcome>> = {
  'g-child-stdio': {
    exitCode: 0,
    stdout:
      'spawn echo: pipeline in and out: stdin => pipeline cb args=2 undefined undefined\nspawn echo: pipeline in and out: stdout => end, pipeline cb args=2 undefined undefined body="X\\nY\\n", close\nspawn echo: pipeline in and out: stderr => data e:4, end, finished args=0, close\nspawn echo: pipeline in and out: child => exit 0 null, close 0 null\nspawn echo: pipeline in and out: after close => stdin.destroyed=true, write cb ERR_STREAM_WRITE_AFTER_END\nchild.stdout.destroy(err) mid-run: stdout => data a, destroyed=true, error Error:boom, close\nchild.stdout.destroy(err) mid-run: child => exit 3 null, close 3 null\nchild.stdin.destroy() before a write: stdin => destroyed=true, close\nchild.stdin.destroy() before a write: child => exit 3 null, close 3 null\nspawn in a missing cwd: ended stdout: stdout => end, finished args=0, close\nspawn in a missing cwd: ended stdout: child => error ENOENT, close -2 null\nspawn kill -USR2 <own pid>: stdout => end, close\nspawn kill -USR2 <own pid>: child => close 0 null\nspawn kill -USR2 <own pid>: signal => SIGUSR2\nspawn a missing command: stdout => end, close\nspawn a missing command: child => error ENOENT spawn no-such-command-8b, close -2 null\nexec: buffered output: ok => none stdout="IN\\n" stderr="e:3"\nexec: buffered output: failing => code=2 killed=false stdout="partial" stderr="bad thing"\ninherited line\nspawn with stdio \'inherit\': child => stdout=null, close 0 null\nexecSync: ok => "inherited line\\n"\nexecSync: failing => status=2 stderr="bad thing" stdout="partial"\nreadline over child.stdout: lines => one, two, three, rl close\nreadline over child.stdout: child => exit 0 null, close 0 null\ntail => done\n',
    stderr: '',
    output:
      'echo.cjs sha256 a940efa7f30e1c3c8ae827ff72cdad41341ed15702a26553b481a5fd91e85407\nfail.cjs sha256 02898fa0adef91f0d8ca7e0b5792c93732b6d060e11e1934ca0d63b6deca2956\nhold.cjs sha256 fadffb24ce0efcb0335fd3eb358cb39a7b338710eb7a6ceac455cf64d174750f\nlines.cjs sha256 7733fcc636ec89ba5e81700d98da1ca9cdd88fbe7727ca466caeb03ea55c6e3d\nsay.cjs sha256 d107137fc7ab6ceac0a84b1002e969130148c48dcfe4f840c4b260aeb2d3e335\n',
  },
  'g-worker-stdio': {
    exitCode: 0,
    stdout:
      'wout\ndefault: worker stdout piped into process.stdout: worker => exit 0\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stdout => pipeline cb args=2 undefined undefined body="wout\\n"\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stderr => finished args=0 body="werr\\n"\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): worker => exit 0\nworker.stdout.destroy() mid-run: stdout => data "first\\n", destroyed=true, close\nworker.stdout.destroy() mid-run: worker => exit 1\na worker that throws: stdout => end body="before\\n"\na worker that throws: worker => error Error:wboom, exit 1\ntail => done\n',
    stderr: 'werr\n',
    output:
      'w-out.cjs sha256 cc3f8ba4813c1e278bdf3073d0005226b976c5e2d193435ea4b744c72c0de631\nw-slow.cjs sha256 99ab8a9624e22e443460d0bb298ba6ea119b14c040c09fec3ef364d9fc3b2090\nw-throw.cjs sha256 df600595050d13d02d3c0357e8f108afa4af53198c9823cdfe00f03a3b8d5d53\n',
  },
  'g-gzip': {
    exitCode: 0,
    stdout:
      'pipeline(src, createGzip(), sink): cb => args=2 undefined undefined, compressed sha256 05eea7a228883a26\npipeline(src, createGzip(), sink): round trip => hello world\npipeline(src, createGzip(), sink): gz => finish, end, close\nwrite() with no reader (backpressure): writes => false,false,false,false,false,false writableNeedDrain=true\ncreateGzip() shape: chain => Transform:true Gzip:true\ngz.destroy(err) after a write: gz => destroyed=true, error Error:gboom, close destroyed=true\npipeline(failing src, createGzip(), sink): cb => args=2 Error:srcboom undefined\npipeline(failing src, createGzip(), sink): gz => error Error:srcboom, close destroyed=true\nfinished(gz) after end(): cb => args=0\npipeline(src, createGzip(), sink) alone in the loop: cb => args=2 undefined undefined\npipeline(src, createGzip(), sink) alone in the loop: round trip => hello world\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-http': {
    exitCode: 0,
    stdout:
      'server req: chain, finished: chain => Stream:true Readable:true Writable:false isReadable:true isWritable:null\nserver req: chain, finished: events => end, close, finished cb args=0\nserver req: chain, finished: client => 200 ok\nserver req.socket: chain, finished: chain => Stream:true Readable:true Writable:true isReadable:true isWritable:true\nserver req.socket: chain, finished: events => finish, close, finished cb args=1 ERR_STREAM_PREMATURE_CLOSE\nserver req.socket: chain, finished: client => 200 ok\nserver res: chain, finished: chain => Stream:true Readable:false Writable:false isReadable:null isWritable:true\nserver res: chain, finished: events => finish, close, finished cb args=0\nserver res: chain, finished: client => 200 ok\nReadable.from(req): values => "posted"\nReadable.from(req): client => 200 read\ncompose(res): compose => error ERR_STREAM_WRITE_AFTER_END, close\ncompose(res): client => error ECONNRESET\nReadable.from(res) on the server: from => threw ERR_INVALID_ARG_TYPE\nReadable.from(res) on the server: client => 200 ok\npipeline(Readable.from, res): cb => args=2 undefined undefined\npipeline(Readable.from, res): client => 200 abc\npipeline(Readable.from, res): order => cb < client end\nReadable.pipe(res): res => finish, close\nReadable.pipe(res): client => 200 xy\npipeline(req, sink) of a small POST body: cb => args=2 undefined undefined body=hello\npipeline(req, sink) of a small POST body: client => 200 got\npipeline(req, slow sink) of a 1 MiB POST body: cb => args=2 undefined undefined bytes=1048576 same=true\npipeline(req, slow sink) of a 1 MiB POST body: client => 200 got\nClientRequest: chain, pipeline(Readable.from, req), finished(req): chain => Stream:true Readable:false Writable:false isReadable:null isWritable:true\nClientRequest: chain, pipeline(Readable.from, req), finished(req): req => finish, pipeline cb args=2 undefined undefined, close, finished cb args=0\nClientRequest: chain, pipeline(Readable.from, req), finished(req): server body => pq\nClientRequest: chain, pipeline(Readable.from, req), finished(req): client => 200 echo\nClientRequest.destroy(err) before end(): req => destroyed=true, error Error:cboom, close\nclient res: chain, finished, pipeline(res, sink): chain => Stream:true Readable:true Writable:false isReadable:true isWritable:null\nclient res: chain, finished, pipeline(res, sink): res => end, close, finished cb args=0, pipeline cb args=2 undefined undefined\nclient res: chain, finished, pipeline(res, sink): body => body!\nclient res.socket: chain, finished: chain => Stream:true Readable:true Writable:true isReadable:true isWritable:true\nclient res.socket: chain, finished: socket => close, finished cb args=1 ERR_STREAM_PREMATURE_CLOSE\nReadable.from(client res): values => "v1v2"\nclient res.destroy() mid-body: client res => data first, close destroyed=true\nclient res.destroy() mid-body: server res => close writableFinished=false\nReadable.pipe(res) of an unread response, then read: paused => 1<=reads<=700 true\nReadable.pipe(res) of an unread response, then read: read => bytes=16384000 of 16384000\nnew Readable().wrap(client res): values => "w1w2"\nstream/consumers text(req), for await over client res: text => "consumed"\nstream/consumers text(req), for await over client res: for await => "f1f2"\nserver.close(): cb => args=0\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-http-abort': {
    exitCode: 0,
    stdout:
      'server req: addAbortSignal then abort: o => after abort destroyed=true, error ABORT_ERR, close destroyed=true\nserver req: addAbortSignal then abort: client => error ECONNRESET\nserver req.socket: addAbortSignal then abort: o => after abort destroyed=true, error ABORT_ERR, close destroyed=true\nserver req.socket: addAbortSignal then abort: client => error ECONNRESET\nserver res: addAbortSignal then abort: o => after abort destroyed=true, close destroyed=true\nserver res: addAbortSignal then abort: client => error ECONNRESET\nClientRequest: addAbortSignal then abort: req => after abort destroyed=true, error ABORT_ERR, close destroyed=true\nClientRequest: addAbortSignal then abort: server => req close\nserver.close(): cb => args=0\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-http-upgrade': {
    exitCode: 0,
    stdout:
      'handshake + frame through Readable.pipe(socket): server => upgrade head=0 Stream:true Readable:true Writable:true isReadable:true isWritable:true, finished accepted, finished args=0, end, close\nhandshake + frame through Readable.pipe(socket): client => upgrade 101 Stream:true Readable:true Writable:true isReadable:true isWritable:true, end bytes=81026869, close\nserver socket.destroy(err) after the handshake: server => error Error:uboom, close destroyed=true\nserver socket.destroy(err) after the handshake: client => upgrade 101, end, close\nserver.close(): cb => args=0\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-net-server': {
    exitCode: 0,
    stdout:
      'connection socket: request bytes, reply with end(data), finished: socket => Stream:true Readable:true Writable:true Duplex:true isReadable:true isWritable:true, first chunk Buffer:true, request line "GET /x HTTP/1.1", finish, end, finished cb args=0, close\nconnection socket: request bytes, reply with end(data), finished: client => 200 hi\nconnection socket: destroy(err): socket => error Error:nboom, close destroyed=true\nconnection socket: destroy(err): client => error ECONNRESET\nnew net.Socket(): socket => Stream:true Readable:true Writable:true Duplex:true isReadable:true isWritable:true destroyed=false\nserver.close(): cb => args=0\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-process-stdio': {
    exitCode: 0,
    stdout:
      'process.stdout shape: shape => Stream:true Readable:true Writable:true isReadable:false isWritable:true finished:ok addAbortSignal:ok Readable.from:ok compose:ok\nprocess.stderr shape: shape => Stream:true Readable:true Writable:true isReadable:false isWritable:true finished:ok addAbortSignal:ok Readable.from:ok compose:ok\npiped\nReadable.pipe(process.stdout): source => end data/end listeners 0/1\nReadable.pipe(process.stdout): stdout => writableEnded=false\nreadline over a Readable: lines => a, b, c, close\nprocess.stdin shape: shape => Stream:true Readable:true Writable:true isReadable:true isWritable:false finished:ok addAbortSignal:ok Readable.from:ok compose:ok\nfinished(process.stdin): cb => args=0\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-process-stderr-pipeline': {
    exitCode: 0,
    stdout:
      'pipeline(src, process.stderr): cb => args=2 undefined undefined\npipeline(src, process.stderr): stderr => writableEnded=false\npipeline(src, process.stderr): uncaught => (none)\ntail => done\n',
    stderr: 'to stderr\n',
    output: null,
  },
  'g-class-chain': {
    exitCode: 0,
    stdout:
      'zlib.Gzip: chain => prototype instanceof stream.Transform:true Stream:true\nzlib.Gzip: construct => ok instanceof stream.Transform:true\nzlib.Gunzip: chain => prototype instanceof stream.Transform:true Stream:true\nzlib.Gunzip: construct => ok instanceof stream.Transform:true\nzlib.Deflate: chain => prototype instanceof stream.Transform:true Stream:true\nzlib.Deflate: construct => ok instanceof stream.Transform:true\nzlib.Inflate: chain => prototype instanceof stream.Transform:true Stream:true\nzlib.Inflate: construct => ok instanceof stream.Transform:true\nnet.Socket: chain => prototype instanceof stream.Duplex:true Stream:true\nnet.Socket: construct => ok instanceof stream.Duplex:true\ncrypto.Hash: chain => prototype instanceof stream.Transform:true Stream:true\ncrypto.Hash: construct => ok instanceof stream.Transform:true\ncrypto.Hmac: chain => prototype instanceof stream.Transform:true Stream:true\ncrypto.Hmac: construct => ok instanceof stream.Transform:true\nhttp.IncomingMessage: chain => prototype instanceof stream.Readable:true Stream:true\nhttp.IncomingMessage: construct => ok instanceof stream.Readable:true\nhttp.OutgoingMessage: chain => prototype instanceof stream.Stream:true Stream:true\nhttp.OutgoingMessage: construct => ok instanceof stream.Stream:true\nhttp.ServerResponse: chain => prototype instanceof stream.Stream:true Stream:true\nhttp.ServerResponse: construct => ok instanceof stream.Stream:true\nhttp.ClientRequest: chain => prototype instanceof stream.Stream:true Stream:true\nhttp.ClientRequest: construct => not constructed\npipeline(Readable.from, createHash(sha256)): cb => args=2 undefined undefined digest=ba7816bf8f01cfea\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-web-streams': {
    exitCode: 0,
    stdout:
      'Readable.fromWeb(new Response(...).body): values => "response body"\nReadable.fromWeb(blob.stream()): values => "blob body"\nReadable.fromWeb: a reader error: events => error Error:werr, close\nReadable.toWeb: values => "toweb"\nWritable.fromWeb: events => finish, close\nWritable.fromWeb: sink => close "ab"\npipeline(webReadable, sink): cb => args=2 undefined undefined body="pq"\nfinished(webReadable): cb => args=1 undefined\ntail => done\n',
    stderr: '',
    output: null,
  },
  'g-from-web-options': {
    exitCode: 0,
    stdout:
      'source-Readable:TypeError/ERR_INVALID_ARG_TYPE/source getters=\nsource-Writable:TypeError/ERR_INVALID_ARG_TYPE/source getters=\nsource-Duplex:TypeError/ERR_INVALID_ARG_TYPE/source getters=\noptions-Readable:TypeError/ERR_INVALID_ARG_TYPE/options\noptions-Writable:TypeError/ERR_INVALID_ARG_TYPE/options\noptions-Duplex:TypeError/ERR_INVALID_ARG_TYPE/options\norder-Readable:highWaterMark,encoding,objectMode,signal\norder-Writable:highWaterMark,decodeStrings,objectMode,signal\norder-Duplex:allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal\nraw-Readable:same=true order=highWaterMark,encoding,objectMode\nraw-Writable:same=true order=highWaterMark,decodeStrings,objectMode\nraw-Duplex:same=true order=allowHalfOpen,objectMode\npriority-Readable-encoding:TypeError/ERR_INVALID_ARG_VALUE/encoding\npriority-Readable-objectMode:TypeError/ERR_INVALID_ARG_TYPE/objectMode\npriority-Readable-hwm:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark\npriority-Writable-objectMode:TypeError/ERR_INVALID_ARG_TYPE/objectMode\npriority-Writable-decodeStrings:TypeError/ERR_INVALID_ARG_TYPE/decodeStrings\npriority-Writable-hwm:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark\npriority-Duplex-objectMode:TypeError/ERR_INVALID_ARG_TYPE/objectMode\npriority-Duplex-encoding:TypeError/ERR_INVALID_ARG_VALUE/encoding\npriority-Duplex-hwm:TypeError/ERR_INVALID_ARG_VALUE/readableHighWaterMark\nhwm-invalid-Readable:ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE\nhwm-invalid-Writable:ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE\nhwm-invalid-Duplex:ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE\nhwm-normal-Readable:same-default=true zero=0\nhwm-normal-Writable:same-default=true zero=0\nhwm-normal-Duplex:same-default=true zero=0/0\nsignal-invalid-Readable:TypeError/ERR_INVALID_ARG_TYPE/signal\nsignal-invalid-Writable:TypeError/ERR_INVALID_ARG_TYPE/signal\nsignal-invalid-Duplex:TypeError/ERR_INVALID_ARG_TYPE/signal\nsignal-absent-Readable:null=ok undefined=ok zero=ok empty=ok false=ok\nsignal-absent-Writable:null=ok undefined=ok zero=ok empty=ok false=ok\nsignal-absent-Duplex:null=ok undefined=ok zero=ok empty=ok false=ok\nstage-success-Readable:highWaterMark,encoding,objectMode,signal,R\nstage-success-Writable:highWaterMark,decodeStrings,objectMode,signal,W\nstage-success-Duplex:allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal,W,R\nstage-options-Readable:TypeError/ERR_INVALID_ARG_TYPE/options acq= locks=false\nstage-options-Writable:TypeError/ERR_INVALID_ARG_TYPE/options acq= locks=false\nstage-options-Duplex:TypeError/ERR_INVALID_ARG_TYPE/options acq= locks=false,false\nstage-early-Readable:TypeError/ERR_INVALID_ARG_VALUE/encoding acq= locks=false\nstage-early-Writable:TypeError/ERR_INVALID_ARG_TYPE/decodeStrings acq= locks=false\nstage-early-Duplex:TypeError/ERR_INVALID_ARG_TYPE/objectMode acq= locks=false,false\nstage-hwm-Readable:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark acq=R locks=true\nstage-hwm-Writable:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark acq=W locks=true\nstage-hwm-Duplex:TypeError/ERR_INVALID_ARG_VALUE/readableHighWaterMark acq=WR locks=true,true\nstage-signal-invalid-Readable:TypeError/ERR_INVALID_ARG_TYPE/signal acq=R locks=true\nstage-signal-raw-Readable:TypeError/none/signal acq=R locks=true\nstage-signal-invalid-Writable:TypeError/ERR_INVALID_ARG_TYPE/signal acq=W locks=true\nstage-signal-raw-Writable:TypeError/none/signal acq=W locks=true\nstage-signal-invalid-Duplex:TypeError/ERR_INVALID_ARG_TYPE/signal acq=WR locks=true,true\nstage-signal-raw-Duplex:TypeError/none/signal acq=WR locks=true,true\nbrand-fake-Readable:TypeError/ERR_INVALID_ARG_TYPE/source source= options=\nbrand-fake-Writable:TypeError/ERR_INVALID_ARG_TYPE/source source= options=\nbrand-fake-Duplex:TypeError/ERR_INVALID_ARG_TYPE/source source= options=\nduplex-pair-order:pair:R,pair:W,allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal,W,R\nduplex-pair-raw:same=true pair=R,W options=\nsnapshot-Readable:same=true order=highWaterMark,encoding,objectMode acq=\nsnapshot-Writable:same=true order=highWaterMark,decodeStrings,objectMode acq=\nsnapshot-Duplex:same=true order=allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal acq=\nduplex-decodeStrings-nonboolean:ok\n',
    stderr: '',
    output: null,
  },
};
/** Where Node's outcome differs with stdin `ignore` (the Workbench runner's spawn). */
export const CONSUMER_NODE_STDIN_IGNORE: Readonly<Record<string, NodeOutcome>> = {
  'g-process-stdio': {
    exitCode: 0,
    stdout:
      'process.stdout shape: shape => Stream:true Readable:true Writable:true isReadable:false isWritable:true finished:ok addAbortSignal:ok Readable.from:ok compose:ok\nprocess.stderr shape: shape => Stream:true Readable:true Writable:true isReadable:false isWritable:true finished:ok addAbortSignal:ok Readable.from:ok compose:ok\npiped\nReadable.pipe(process.stdout): source => end data/end listeners 0/1\nReadable.pipe(process.stdout): stdout => writableEnded=false\nreadline over a Readable: lines => a, b, c, close\nprocess.stdin shape: shape => Stream:true Readable:true Writable:false isReadable:true isWritable:null finished:ok addAbortSignal:ok Readable.from:ok compose:ok\nfinished(process.stdin): cb => args=0\ntail => done\n',
    stderr: '',
    output: null,
  },
};
/** rifty ≥ 50/50 per host. */
export const CONSUMER_PINS: Readonly<Record<Host, Readonly<Record<string, ConsumerPin>>>> = {
  inproc: {},
  isolate: {
    'g-child-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'spawn echo: pipeline in and out: threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nspawn echo: pipeline in and out: stdin => (none)\nspawn echo: pipeline in and out: stdout => (none)\nspawn echo: pipeline in and out: stderr => (none)\nspawn echo: pipeline in and out: child => (none)\nspawn echo: pipeline in and out: after close => (none)\nchild.stdout.destroy(err) mid-run: threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nchild.stdout.destroy(err) mid-run: stdout => (none)\nchild.stdout.destroy(err) mid-run: child => (none)\nchild.stdin.destroy() before a write: threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nchild.stdin.destroy() before a write: stdin => (none)\nchild.stdin.destroy() before a write: child => (none)\nspawn in a missing cwd: ended stdout: threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nspawn in a missing cwd: ended stdout: stdout => (none)\nspawn in a missing cwd: ended stdout: child => (none)\nspawn kill -USR2 <own pid>: threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nspawn kill -USR2 <own pid>: stdout => (none)\nspawn kill -USR2 <own pid>: child => (none)\nspawn kill -USR2 <own pid>: signal => (none)\nspawn a missing command: threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nspawn a missing command: stdout => (none)\nspawn a missing command: child => (none)\nexec: buffered output: threw => NotImplementedError:Not implemented: isolate-host.child_process.exec (no child processes in the rifty isolate host, ADR-0557)\nexec: buffered output: ok => (none)\nexec: buffered output: failing => (none)\nspawn with stdio \'inherit\': threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nspawn with stdio \'inherit\': child => (none)\nexecSync: ok => threw NotImplementedError\nexecSync: failing => status=undefined stderr="undefined" stdout="undefined"\nreadline over child.stdout: threw => NotImplementedError:Not implemented: isolate-host.child_process.spawn (no child processes in the rifty isolate host, ADR-0557)\nreadline over child.stdout: lines => (none)\nreadline over child.stdout: child => (none)\ntail => done\n',
        stderr: '',
        output:
          'echo.cjs sha256 a940efa7f30e1c3c8ae827ff72cdad41341ed15702a26553b481a5fd91e85407\nfail.cjs sha256 02898fa0adef91f0d8ca7e0b5792c93732b6d060e11e1934ca0d63b6deca2956\nhold.cjs sha256 fadffb24ce0efcb0335fd3eb358cb39a7b338710eb7a6ceac455cf64d174750f\nlines.cjs sha256 7733fcc636ec89ba5e81700d98da1ca9cdd88fbe7727ca466caeb03ea55c6e3d\nsay.cjs sha256 d107137fc7ab6ceac0a84b1002e969130148c48dcfe4f840c4b260aeb2d3e335\n',
      },
      rows: {
        'child.stdin.destroy() before a write: child':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'child.stdin.destroy() before a write: stdin':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'child.stdin.destroy() before a write: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'child.stdout.destroy(err) mid-run: child':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'child.stdout.destroy(err) mid-run: stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'child.stdout.destroy(err) mid-run: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'exec: buffered output: failing':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'exec: buffered output: ok':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'exec: buffered output: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'execSync: failing':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'execSync: ok':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'raw: inherited line':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'readline over child.stdout: child':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'readline over child.stdout: lines':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'readline over child.stdout: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn a missing command: child':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn a missing command: stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn a missing command: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn echo: pipeline in and out: after close':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn echo: pipeline in and out: child':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn echo: pipeline in and out: stderr':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn echo: pipeline in and out: stdin':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn echo: pipeline in and out: stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn echo: pipeline in and out: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn in a missing cwd: ended stdout: child':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn in a missing cwd: ended stdout: stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn in a missing cwd: ended stdout: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn kill -USR2 <own pid>: child':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn kill -USR2 <own pid>: signal':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn kill -USR2 <own pid>: stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'spawn kill -USR2 <own pid>: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        "spawn with stdio 'inherit': child":
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        "spawn with stdio 'inherit': threw":
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-worker-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'default: worker stdout piped into process.stdout: threw => NotImplementedError:Not implemented: isolate-host.worker_threads.Worker (no worker threads in the rifty isolate host, ADR-0557)\ndefault: worker stdout piped into process.stdout: worker => (none)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): threw => NotImplementedError:Not implemented: isolate-host.worker_threads.Worker (no worker threads in the rifty isolate host, ADR-0557)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stdout => (none)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stderr => (none)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): worker => (none)\nworker.stdout.destroy() mid-run: threw => NotImplementedError:Not implemented: isolate-host.worker_threads.Worker (no worker threads in the rifty isolate host, ADR-0557)\nworker.stdout.destroy() mid-run: stdout => (none)\nworker.stdout.destroy() mid-run: worker => (none)\na worker that throws: threw => NotImplementedError:Not implemented: isolate-host.worker_threads.Worker (no worker threads in the rifty isolate host, ADR-0557)\na worker that throws: stdout => (none)\na worker that throws: worker => (none)\ntail => done\n',
        stderr: '',
        output:
          'w-out.cjs sha256 cc3f8ba4813c1e278bdf3073d0005226b976c5e2d193435ea4b744c72c0de631\nw-slow.cjs sha256 99ab8a9624e22e443460d0bb298ba6ea119b14c040c09fec3ef364d9fc3b2090\nw-throw.cjs sha256 df600595050d13d02d3c0357e8f108afa4af53198c9823cdfe00f03a3b8d5d53\n',
      },
      rows: {
        'a worker that throws: stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'a worker that throws: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'a worker that throws: worker':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'default: worker stdout piped into process.stdout: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'default: worker stdout piped into process.stdout: worker':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'raw: wout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw: werr':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stderr':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): worker':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'worker.stdout.destroy() mid-run: stdout':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'worker.stdout.destroy() mid-run: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'worker.stdout.destroy() mid-run: worker':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-http': {
      outcome: { exitCode: 0, stdout: 'exit before tail\n', stderr: '', output: null },
      rows: {
        'ClientRequest.destroy(err) before end(): req':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): chain':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): req':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): server body':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.from(client res): values':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.from(req): client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.from(req): values':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.from(res) on the server: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.from(res) on the server: from':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.pipe(res) of an unread response, then read: paused':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.pipe(res) of an unread response, then read: read':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.pipe(res): client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.pipe(res): res':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'client res.destroy() mid-body: client res':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'client res.destroy() mid-body: server res':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'client res.socket: chain, finished: chain':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'client res.socket: chain, finished: socket':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'client res: chain, finished, pipeline(res, sink): body':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'client res: chain, finished, pipeline(res, sink): chain':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'client res: chain, finished, pipeline(res, sink): res':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'compose(res): client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'compose(res): compose':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'new Readable().wrap(client res): values':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(Readable.from, res): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(Readable.from, res): client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(Readable.from, res): order':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(req, sink) of a small POST body: cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(req, sink) of a small POST body: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(req, slow sink) of a 1 MiB POST body: cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(req, slow sink) of a 1 MiB POST body: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: exit before tail':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req.socket: chain, finished: chain':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req.socket: chain, finished: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req.socket: chain, finished: events':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req: chain, finished: chain':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req: chain, finished: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req: chain, finished: events':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server res: chain, finished: chain':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server res: chain, finished: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server res: chain, finished: events':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server.close(): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stream/consumers text(req), for await over client res: for await':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stream/consumers text(req), for await over client res: text':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        tail: "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-http-abort': {
      outcome: { exitCode: 0, stdout: 'exit before tail\n', stderr: '', output: null },
      rows: {
        'ClientRequest: addAbortSignal then abort: req':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'ClientRequest: addAbortSignal then abort: server':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'raw: exit before tail':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req.socket: addAbortSignal then abort: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req.socket: addAbortSignal then abort: o':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req: addAbortSignal then abort: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server req: addAbortSignal then abort: o':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server res: addAbortSignal then abort: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server res: addAbortSignal then abort: o':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server.close(): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        tail: "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-http-upgrade': {
      outcome: { exitCode: 0, stdout: 'exit before tail\n', stderr: '', output: null },
      rows: {
        'handshake + frame through Readable.pipe(socket): client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'handshake + frame through Readable.pipe(socket): server':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'raw: exit before tail':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server socket.destroy(err) after the handshake: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server socket.destroy(err) after the handshake: server':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server.close(): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        tail: "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-net-server': {
      outcome: { exitCode: 0, stdout: 'exit before tail\n', stderr: '', output: null },
      rows: {
        'connection socket: destroy(err): client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'connection socket: destroy(err): socket':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'connection socket: request bytes, reply with end(data), finished: client':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'connection socket: request bytes, reply with end(data), finished: socket':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'new net.Socket(): socket':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'raw: exit before tail':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'server.close(): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        tail: "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-process-stderr-pipeline': {
      outcome: {
        exitCode: 0,
        stdout:
          'pipeline(src, process.stderr): cb => (none)\npipeline(src, process.stderr): stderr => (none)\npipeline(src, process.stderr): uncaught => TypeError:dst.end is not a function\nuncaught: TypeError:dst.end is not a function => seen\ntail => done\n',
        stderr: 'to stderr\n',
        output: null,
      },
      rows: {
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(src, process.stderr): cb': 'runtime-js/process-stdio-writable-end-surface',
        'pipeline(src, process.stderr): stderr': 'runtime-js/process-stdio-writable-end-surface',
        'pipeline(src, process.stderr): uncaught': 'runtime-js/process-stdio-writable-end-surface',
        'uncaught: TypeError:dst.end is not a function':
          'runtime-js/process-stdio-writable-end-surface',
      },
    },
    'g-class-chain': {
      outcome: {
        exitCode: 0,
        stdout:
          'zlib.Gzip: chain => prototype instanceof stream.Transform:true Stream:false\nzlib.Gzip: construct => threw NotImplementedError\nzlib.Gunzip: chain => prototype instanceof stream.Transform:true Stream:false\nzlib.Gunzip: construct => threw NotImplementedError\nzlib.Deflate: chain => prototype instanceof stream.Transform:true Stream:false\nzlib.Deflate: construct => threw NotImplementedError\nzlib.Inflate: chain => prototype instanceof stream.Transform:true Stream:false\nzlib.Inflate: construct => threw NotImplementedError\nnet.Socket: chain => prototype instanceof stream.Duplex:true Stream:false\nnet.Socket: construct => threw NotImplementedError\ncrypto.Hash: chain => prototype instanceof stream.Transform:false Stream:false\ncrypto.Hash: construct => ok instanceof stream.Transform:false\ncrypto.Hmac: chain => prototype instanceof stream.Transform:false Stream:false\ncrypto.Hmac: construct => ok instanceof stream.Transform:false\nhttp.IncomingMessage: chain => prototype instanceof stream.Readable:true Stream:false\nhttp.IncomingMessage: construct => threw NotImplementedError\nhttp.OutgoingMessage: chain => prototype instanceof stream.Stream:true Stream:true\nhttp.OutgoingMessage: construct => threw NotImplementedError\nhttp.ServerResponse: chain => prototype instanceof stream.Stream:true Stream:true\nhttp.ServerResponse: construct => threw NotImplementedError\nhttp.ClientRequest: chain => prototype instanceof stream.Stream:true Stream:true\nhttp.ClientRequest: construct => not constructed\npipeline(Readable.from, createHash(sha256)): cb => threw TypeError\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'crypto.Hash: chain': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hash: construct': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hmac: chain': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hmac: construct': 'runtime-js/crypto-hash-not-transform',
        'http.IncomingMessage: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'http.IncomingMessage: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'http.OutgoingMessage: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'http.ServerResponse: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'net.Socket: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'net.Socket: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(Readable.from, createHash(sha256)): cb': 'runtime-js/crypto-hash-not-transform',
        'zlib.Deflate: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Deflate: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'zlib.Gunzip: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Gunzip: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'zlib.Gzip: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Gzip: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'zlib.Inflate: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Inflate: construct':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-web-streams': {
      outcome: {
        exitCode: 0,
        stdout:
          'Readable.fromWeb(new Response(...).body): threw => NotImplementedError:Not implemented: isolate-host.Response (not available in the rifty isolate host, ADR-0557)\nReadable.fromWeb(new Response(...).body): values => (none)\nReadable.fromWeb(blob.stream()): threw => NotImplementedError:Not implemented: isolate-host.ReadableStream (not available in the rifty isolate host, ADR-0557)\nReadable.fromWeb(blob.stream()): values => (none)\nReadable.fromWeb: a reader error: threw => NotImplementedError:Not implemented: isolate-host.ReadableStream (not available in the rifty isolate host, ADR-0557)\nReadable.fromWeb: a reader error: events => (none)\nReadable.toWeb: threw => NotImplementedError:Not implemented: isolate-host.ReadableStream (not available in the rifty isolate host, ADR-0557)\nReadable.toWeb: values => (none)\nWritable.fromWeb: threw => NotImplementedError:Not implemented: isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557)\nWritable.fromWeb: events => (none)\nWritable.fromWeb: sink => (none)\npipeline(webReadable, sink): cb => threw NotImplementedError\nfinished(webReadable): threw => NotImplementedError:Not implemented: isolate-host.ReadableStream (not available in the rifty isolate host, ADR-0557)\nfinished(webReadable): cb => (none)\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'Readable.fromWeb(blob.stream()): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.fromWeb(blob.stream()): values':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.fromWeb(new Response(...).body): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.fromWeb(new Response(...).body): values':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.fromWeb: a reader error: events':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.fromWeb: a reader error: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.toWeb: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Readable.toWeb: values':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Writable.fromWeb: events':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Writable.fromWeb: sink':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'Writable.fromWeb: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'finished(webReadable): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'finished(webReadable): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(webReadable, sink): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-from-web-options': {
      outcome: {
        exitCode: 1,
        stdout:
          'source-Readable:TypeError/ERR_INVALID_ARG_TYPE/source getters=\nsource-Writable:TypeError/ERR_INVALID_ARG_TYPE/source getters=\nsource-Duplex:TypeError/ERR_INVALID_ARG_TYPE/source getters=\noptions-Readable:NotImplementedError/none/source\noptions-Writable:NotImplementedError/none/source\noptions-Duplex:NotImplementedError/none/source\norder-Readable:\norder-Writable:\norder-Duplex:\nraw-Readable:same=false order=\nraw-Writable:same=false order=\nraw-Duplex:same=false order=\npriority-Readable-encoding:NotImplementedError/none/source\npriority-Readable-objectMode:NotImplementedError/none/source\npriority-Readable-hwm:NotImplementedError/none/source\npriority-Writable-objectMode:NotImplementedError/none/source\npriority-Writable-decodeStrings:NotImplementedError/none/source\npriority-Writable-hwm:NotImplementedError/none/source\npriority-Duplex-objectMode:NotImplementedError/none/source\npriority-Duplex-encoding:NotImplementedError/none/source\npriority-Duplex-hwm:NotImplementedError/none/source\nhwm-invalid-Readable:none,none,none,none,none\nhwm-invalid-Writable:none,none,none,none,none\nhwm-invalid-Duplex:none,none,none,none,none\n',
        stderr:
          "NotImplementedError: Not implemented: isolate-host.ReadableStream (not available in the rifty isolate host, ADR-0557)\n    at source (/workspace/g-from-web-options.cjs:23:42)\n    at invoke (/workspace/g-from-web-options.cjs:58:53)\n    at Object.<anonymous> (/workspace/g-from-web-options.cjs:178:24) {\n  feature: 'isolate-host.ReadableStream'\n}\n\nNode.js v24.0.0\n",
        output: null,
      },
      rows: {
        'exit code':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'raw: brand-fake-Duplex:TypeError/ERR_INVALID_ARG_TYPE/source source= options=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: brand-fake-Readable:TypeError/ERR_INVALID_ARG_TYPE/source source= options=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: brand-fake-Writable:TypeError/ERR_INVALID_ARG_TYPE/source source= options=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: duplex-decodeStrings-nonboolean:ok':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: duplex-pair-order:pair:R,pair:W,allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal,W,R':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: duplex-pair-raw:same=true pair=R,W options=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-invalid-Duplex:ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-invalid-Duplex:none,none,none,none,none':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-invalid-Readable:ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-invalid-Readable:none,none,none,none,none':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-invalid-Writable:ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE,ERR_INVALID_ARG_VALUE':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-invalid-Writable:none,none,none,none,none':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-normal-Duplex:same-default=true zero=0/0':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-normal-Readable:same-default=true zero=0':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: hwm-normal-Writable:same-default=true zero=0':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: options-Duplex:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: options-Duplex:TypeError/ERR_INVALID_ARG_TYPE/options':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: options-Readable:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: options-Readable:TypeError/ERR_INVALID_ARG_TYPE/options':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: options-Writable:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: options-Writable:TypeError/ERR_INVALID_ARG_TYPE/options':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: order-Duplex:':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: order-Duplex:allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: order-Readable:':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: order-Readable:highWaterMark,encoding,objectMode,signal':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: order-Writable:':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: order-Writable:highWaterMark,decodeStrings,objectMode,signal':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Duplex-encoding:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Duplex-encoding:TypeError/ERR_INVALID_ARG_VALUE/encoding':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Duplex-hwm:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Duplex-hwm:TypeError/ERR_INVALID_ARG_VALUE/readableHighWaterMark':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Duplex-objectMode:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Duplex-objectMode:TypeError/ERR_INVALID_ARG_TYPE/objectMode':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Readable-encoding:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Readable-encoding:TypeError/ERR_INVALID_ARG_VALUE/encoding':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Readable-hwm:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Readable-hwm:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Readable-objectMode:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Readable-objectMode:TypeError/ERR_INVALID_ARG_TYPE/objectMode':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Writable-decodeStrings:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Writable-decodeStrings:TypeError/ERR_INVALID_ARG_TYPE/decodeStrings':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Writable-hwm:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Writable-hwm:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Writable-objectMode:NotImplementedError/none/source':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: priority-Writable-objectMode:TypeError/ERR_INVALID_ARG_TYPE/objectMode':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: raw-Duplex:same=false order=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: raw-Duplex:same=true order=allowHalfOpen,objectMode':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: raw-Readable:same=false order=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: raw-Readable:same=true order=highWaterMark,encoding,objectMode':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: raw-Writable:same=false order=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: raw-Writable:same=true order=highWaterMark,decodeStrings,objectMode':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: signal-absent-Duplex:null=ok undefined=ok zero=ok empty=ok false=ok':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: signal-absent-Readable:null=ok undefined=ok zero=ok empty=ok false=ok':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: signal-absent-Writable:null=ok undefined=ok zero=ok empty=ok false=ok':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: signal-invalid-Duplex:TypeError/ERR_INVALID_ARG_TYPE/signal':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: signal-invalid-Readable:TypeError/ERR_INVALID_ARG_TYPE/signal':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: signal-invalid-Writable:TypeError/ERR_INVALID_ARG_TYPE/signal':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: snapshot-Duplex:same=true order=allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal acq=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: snapshot-Readable:same=true order=highWaterMark,encoding,objectMode acq=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: snapshot-Writable:same=true order=highWaterMark,decodeStrings,objectMode acq=':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-early-Duplex:TypeError/ERR_INVALID_ARG_TYPE/objectMode acq= locks=false,false':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-early-Readable:TypeError/ERR_INVALID_ARG_VALUE/encoding acq= locks=false':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-early-Writable:TypeError/ERR_INVALID_ARG_TYPE/decodeStrings acq= locks=false':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-hwm-Duplex:TypeError/ERR_INVALID_ARG_VALUE/readableHighWaterMark acq=WR locks=true,true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-hwm-Readable:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark acq=R locks=true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-hwm-Writable:TypeError/ERR_INVALID_ARG_VALUE/highWaterMark acq=W locks=true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-options-Duplex:TypeError/ERR_INVALID_ARG_TYPE/options acq= locks=false,false':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-options-Readable:TypeError/ERR_INVALID_ARG_TYPE/options acq= locks=false':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-options-Writable:TypeError/ERR_INVALID_ARG_TYPE/options acq= locks=false':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-signal-invalid-Duplex:TypeError/ERR_INVALID_ARG_TYPE/signal acq=WR locks=true,true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-signal-invalid-Readable:TypeError/ERR_INVALID_ARG_TYPE/signal acq=R locks=true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-signal-invalid-Writable:TypeError/ERR_INVALID_ARG_TYPE/signal acq=W locks=true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-signal-raw-Duplex:TypeError/none/signal acq=WR locks=true,true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-signal-raw-Readable:TypeError/none/signal acq=R locks=true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-signal-raw-Writable:TypeError/none/signal acq=W locks=true':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-success-Duplex:allowHalfOpen,objectMode,encoding,decodeStrings,highWaterMark,signal,W,R':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-success-Readable:highWaterMark,encoding,objectMode,signal,R':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'raw: stage-success-Writable:highWaterMark,decodeStrings,objectMode,signal,W':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw:     at Object.<anonymous> (/workspace/g-from-web-options.cjs:178:24) {':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stderr: raw:     at invoke (/workspace/g-from-web-options.cjs:58:53)':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stderr: raw:     at source (/workspace/g-from-web-options.cjs:23:42)':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        "stderr: raw:   feature: 'isolate-host.ReadableStream'":
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stderr: raw: Node.js v24.0.0':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stderr: raw: NotImplementedError: Not implemented: isolate-host.ReadableStream (not available in the rifty isolate host, ADR-0557)':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'stderr: raw: }':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-gzip': {
      outcome: {
        exitCode: 0,
        stdout:
          'pipeline(src, createGzip(), sink): threw => NotImplementedError:Not implemented: isolate-host.zlib.createGzip (no compression engine in the rifty isolate host (rifty zlib runs on web CompressionStream, absent here), ADR-0557)\npipeline(src, createGzip(), sink): cb => (none)\npipeline(src, createGzip(), sink): round trip => (none)\npipeline(src, createGzip(), sink): gz => (none)\nwrite() with no reader (backpressure): threw => NotImplementedError:Not implemented: isolate-host.zlib.createGzip (no compression engine in the rifty isolate host (rifty zlib runs on web CompressionStream, absent here), ADR-0557)\nwrite() with no reader (backpressure): writes => (none)\ncreateGzip() shape: threw => NotImplementedError:Not implemented: isolate-host.zlib.createGzip (no compression engine in the rifty isolate host (rifty zlib runs on web CompressionStream, absent here), ADR-0557)\ncreateGzip() shape: chain => (none)\ngz.destroy(err) after a write: threw => NotImplementedError:Not implemented: isolate-host.zlib.createGzip (no compression engine in the rifty isolate host (rifty zlib runs on web CompressionStream, absent here), ADR-0557)\ngz.destroy(err) after a write: gz => (none)\npipeline(failing src, createGzip(), sink): threw => NotImplementedError:Not implemented: isolate-host.zlib.createGzip (no compression engine in the rifty isolate host (rifty zlib runs on web CompressionStream, absent here), ADR-0557)\npipeline(failing src, createGzip(), sink): cb => (none)\npipeline(failing src, createGzip(), sink): gz => (none)\nfinished(gz) after end(): threw => NotImplementedError:Not implemented: isolate-host.zlib.createGzip (no compression engine in the rifty isolate host (rifty zlib runs on web CompressionStream, absent here), ADR-0557)\nfinished(gz) after end(): cb => (none)\npipeline(src, createGzip(), sink) alone in the loop: threw => NotImplementedError:Not implemented: isolate-host.zlib.createGzip (no compression engine in the rifty isolate host (rifty zlib runs on web CompressionStream, absent here), ADR-0557)\npipeline(src, createGzip(), sink) alone in the loop: cb => (none)\npipeline(src, createGzip(), sink) alone in the loop: round trip => (none)\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'createGzip() shape: chain':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'createGzip() shape: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'finished(gz) after end(): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'finished(gz) after end(): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'gz.destroy(err) after a write: gz':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'gz.destroy(err) after a write: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(failing src, createGzip(), sink): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(failing src, createGzip(), sink): gz':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(failing src, createGzip(), sink): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(src, createGzip(), sink) alone in the loop: cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(src, createGzip(), sink) alone in the loop: round trip':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(src, createGzip(), sink) alone in the loop: threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(src, createGzip(), sink): cb':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(src, createGzip(), sink): gz':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(src, createGzip(), sink): round trip':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'pipeline(src, createGzip(), sink): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'write() with no reader (backpressure): threw':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
        'write() with no reader (backpressure): writes':
          "ADR-0557: the isolate host's ceiling (loud NotImplementedError; compat isolate-host.md)",
      },
    },
    'g-process-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'process.stdout shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw TypeError compose:threw ERR_INVALID_ARG_TYPE\nprocess.stderr shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw TypeError compose:threw ERR_INVALID_ARG_TYPE\npiped\nReadable.pipe(process.stdout): source => end data/end listeners 0/1\nReadable.pipe(process.stdout): stdout => writableEnded=undefined\nreadline over a Readable: lines => a, b, c, close\nprocess.stdin shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw NotImplementedError compose:threw ERR_INVALID_ARG_TYPE\nfinished(process.stdin): cb => (none)\nfinished(process.stdin): TIMEOUT => 10000 ms, nothing for cb\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'Readable.pipe(process.stdout): stdout': 'runtime-js/process-stdio-writable-end-surface',
        'finished(process.stdin): TIMEOUT': 'runtime-js/process-stdin-no-input-never-ends',
        'finished(process.stdin): cb': 'runtime-js/process-stdin-no-input-never-ends',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'process.stderr shape: shape': 'runtime-js/process-stdio-writable-end-surface',
        'process.stdin shape: shape': 'runtime-js/process-stdio-writable-end-surface',
        'process.stdout shape: shape': 'runtime-js/process-stdio-writable-end-surface',
      },
    },
  },
  workbench: {
    'g-child-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'spawn echo: pipeline in and out: stdin => pipeline cb args=1 null\nspawn echo: pipeline in and out: stdout => end, pipeline cb args=1 null body="X\\nY\\n"\nspawn echo: pipeline in and out: stderr => data e:4, finished args=1 null, end\nspawn echo: pipeline in and out: child => exit 0 null, close 0 null\nspawn echo: pipeline in and out: after close => stdin.destroyed=true, write cb Error:Cannot call write after a stream was destroyed\nchild.stdout.destroy(err) mid-run: stdout => data a, destroyed=true, error Error:boom, close\nchild.stdout.destroy(err) mid-run: child => exit 3 null, close 3 null\nchild.stdin.destroy() before a write: stdin => destroyed=true, close\nchild.stdin.destroy() before a write: child => (none)\nchild.stdin.destroy() before a write: TIMEOUT => 10000 ms, nothing for child\nspawn in a missing cwd: ended stdout: stdout => end, finished args=1 null\nspawn in a missing cwd: ended stdout: child => error ENOENT, close -2 null\nspawn in a missing cwd: ended stdout: TIMEOUT => 10000 ms, nothing for (every sub had a value)\nspawn kill -USR2 <own pid>: stdout => end\nspawn kill -USR2 <own pid>: child => close 1 null\nspawn kill -USR2 <own pid>: signal => (none)\nspawn kill -USR2 <own pid>: TIMEOUT => 10000 ms, nothing for signal\nspawn a missing command: stdout => end\nspawn a missing command: child => close 127 null\nspawn a missing command: TIMEOUT => 10000 ms, nothing for (every sub had a value)\nexec: buffered output: ok => none stdout="IN\\n" stderr="e:3"\nexec: buffered output: failing => code=2 killed=false stdout="partial" stderr="bad thing"\ninherited line\nspawn with stdio \'inherit\': child => stdout=null, close 0 null\nexecSync: ok => "inherited line\\n"\nexecSync: failing => status=undefined stderr="undefined" stdout="undefined"\nreadline over child.stdout: lines => one, two, three, rl close\nreadline over child.stdout: child => exit 0 null, close 0 null\nlate: child.stdin.destroy() before a write: child => close null SIGTERM\nlate: child.stdin.destroy() before a write: child => exit null SIGTERM\ntail => done\n',
        stderr: '',
        output:
          'echo.cjs sha256 a940efa7f30e1c3c8ae827ff72cdad41341ed15702a26553b481a5fd91e85407\nfail.cjs sha256 02898fa0adef91f0d8ca7e0b5792c93732b6d060e11e1934ca0d63b6deca2956\nhold.cjs sha256 fadffb24ce0efcb0335fd3eb358cb39a7b338710eb7a6ceac455cf64d174750f\nlines.cjs sha256 7733fcc636ec89ba5e81700d98da1ca9cdd88fbe7727ca466caeb03ea55c6e3d\nsay.cjs sha256 d107137fc7ab6ceac0a84b1002e969130148c48dcfe4f840c4b260aeb2d3e335\n',
      },
      rows: {
        'child.stdin.destroy() before a write: TIMEOUT': 'runtime-js/child-stdin-destroy-no-eof',
        'child.stdin.destroy() before a write: child': 'runtime-js/child-stdin-destroy-no-eof',
        'execSync: failing': 'runtime-js/exec-sync-failure-error-shape',
        'late: child.stdin.destroy() before a write: child':
          'runtime-js/child-stdin-destroy-no-eof',
        'late: child.stdin.destroy() before a write: child #2':
          'runtime-js/child-stdin-destroy-no-eof',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'spawn a missing command: TIMEOUT': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn a missing command: child': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn a missing command: stdout': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn echo: pipeline in and out: after close':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn echo: pipeline in and out: stderr':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn echo: pipeline in and out: stdin':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn echo: pipeline in and out: stdout':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn in a missing cwd: ended stdout: TIMEOUT':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn in a missing cwd: ended stdout: stdout':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn kill -USR2 <own pid>: TIMEOUT': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn kill -USR2 <own pid>: child': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn kill -USR2 <own pid>: signal': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn kill -USR2 <own pid>: stdout': 'runtime-js/same-realm-child-async-throw-ownership',
      },
    },
    'g-worker-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'wout\ndefault: worker stdout piped into process.stdout: worker => exit 0\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stdout => pipeline cb args=1 null body="wout\\n"\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stderr => finished args=1 null body="werr\\n"\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): worker => exit 0\nworker.stdout.destroy() mid-run: stdout => data "first\\n", destroyed=true, close\nworker.stdout.destroy() mid-run: worker => exit 1\na worker that throws: stdout => end body="before\\n"\na worker that throws: worker => exit 1\ntail => done\n',
        stderr:
          'werr\nError: wboom\n    at Object.<anonymous> (/tmp/sg-worker-stdio/w-throw.cjs:2:7)\n    at <rifty frames>\n',
        output:
          'w-out.cjs sha256 cc3f8ba4813c1e278bdf3073d0005226b976c5e2d193435ea4b744c72c0de631\nw-slow.cjs sha256 99ab8a9624e22e443460d0bb298ba6ea119b14c040c09fec3ef364d9fc3b2090\nw-throw.cjs sha256 df600595050d13d02d3c0357e8f108afa4af53198c9823cdfe00f03a3b8d5d53\n',
      },
      rows: {
        'a worker that throws: worker': 'runtime-js/worker-threads-kernel-error-event',
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw:     at <rifty frames>': 'runtime-js/worker-threads-kernel-error-event',
        'stderr: raw:     at Object.<anonymous> (/tmp/sg-worker-stdio/w-throw.cjs:2:7)':
          'runtime-js/worker-threads-kernel-error-event',
        'stderr: raw: Error: wboom': 'runtime-js/worker-threads-kernel-error-event',
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stderr':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stdout':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
      },
    },
    'g-gzip': {
      outcome: {
        exitCode: 0,
        stdout:
          'pipeline(src, createGzip(), sink): cb => args=1 null, compressed sha256 05eea7a228883a26\npipeline(src, createGzip(), sink): round trip => hello world\npipeline(src, createGzip(), sink): gz => finish, end\nwrite() with no reader (backpressure): writes => true,true,true,true,true,true writableNeedDrain=undefined\ncreateGzip() shape: chain => Transform:true Gzip:true\ngz.destroy(err) after a write: gz => destroyed=true, error Error:gboom, close destroyed=true\npipeline(failing src, createGzip(), sink): cb => args=1 Error:srcboom\npipeline(failing src, createGzip(), sink): gz => error Error:srcboom, error Error:srcboom, close destroyed=true\nfinished(gz) after end(): cb => args=1 null\npipeline(src, createGzip(), sink) alone in the loop: cb => args=1 null\npipeline(src, createGzip(), sink) alone in the loop: round trip => hello world\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'finished(gz) after end(): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(failing src, createGzip(), sink): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(failing src, createGzip(), sink): gz':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(src, createGzip(), sink) alone in the loop: cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(src, createGzip(), sink): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(src, createGzip(), sink): gz':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'write() with no reader (backpressure): writes':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
      },
    },
    'g-http': {
      outcome: {
        exitCode: 0,
        stdout:
          'server req: chain, finished: chain => Stream:false Readable:true Writable:false isReadable:true isWritable:null\nserver req: chain, finished: events => (none)\nserver req: chain, finished: client => 200 ok\nserver req: chain, finished: TIMEOUT => 3000 ms, nothing for events\nserver req.socket: chain, finished: chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nserver req.socket: chain, finished: events => (none)\nserver req.socket: chain, finished: client => 200 ok\nserver req.socket: chain, finished: TIMEOUT => 3000 ms, nothing for events\nserver res: chain, finished: chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nserver res: chain, finished: events => finish, finished cb args=1 null\nserver res: chain, finished: client => 200 ok\nReadable.from(req): values => "posted"\nReadable.from(req): client => 200 read\ncompose(res): compose => threw ERR_INVALID_ARG_TYPE\ncompose(res): client => 200 direct\nReadable.from(res) on the server: from => threw TypeError\nReadable.from(res) on the server: client => 200 ok\npipeline(Readable.from, res): cb => args=1 null\npipeline(Readable.from, res): client => 200 abc\npipeline(Readable.from, res): order => cb < client end\nReadable.pipe(res): res => finish\nReadable.pipe(res): client => 200 xy\nReadable.pipe(res): TIMEOUT => 3000 ms, nothing for (every sub had a value)\npipeline(req, sink) of a small POST body: cb => args=1 null body=hello\npipeline(req, sink) of a small POST body: client => 200 got\npipeline(req, slow sink) of a 1 MiB POST body: cb => args=1 null bytes=1048576 same=true\npipeline(req, slow sink) of a 1 MiB POST body: client => 200 got\nClientRequest: chain, pipeline(Readable.from, req), finished(req): chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nClientRequest: chain, pipeline(Readable.from, req), finished(req): req => finish, finished cb args=1 null, pipeline cb args=1 null\nClientRequest: chain, pipeline(Readable.from, req), finished(req): server body => pq\nClientRequest: chain, pipeline(Readable.from, req), finished(req): client => 200 echo\nClientRequest: chain, pipeline(Readable.from, req), finished(req): TIMEOUT => 3000 ms, nothing for (every sub had a value)\nClientRequest.destroy(err) before end(): req => destroyed=undefined, error Error:cboom\nClientRequest.destroy(err) before end(): TIMEOUT => 3000 ms, nothing for (every sub had a value)\nclient res: chain, finished, pipeline(res, sink): chain => Stream:false Readable:true Writable:false isReadable:true isWritable:null\nclient res: chain, finished, pipeline(res, sink): res => end, finished cb args=1 null, pipeline cb args=1 null\nclient res: chain, finished, pipeline(res, sink): body => body!\nclient res: chain, finished, pipeline(res, sink): TIMEOUT => 3000 ms, nothing for (every sub had a value)\nclient res.socket: chain, finished: chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nclient res.socket: chain, finished: socket => (none)\nclient res.socket: chain, finished: TIMEOUT => 3000 ms, nothing for socket\nReadable.from(client res): values => "v1v2"\nclient res.destroy() mid-body: client res => data first, close destroyed=true\nclient res.destroy() mid-body: server res => (none)\nclient res.destroy() mid-body: TIMEOUT => 3000 ms, nothing for server res\nReadable.pipe(res) of an unread response, then read: paused => 1<=reads<=700 true\nReadable.pipe(res) of an unread response, then read: read => bytes=16384000 of 16384000\nnew Readable().wrap(client res): values => "w1w2"\nstream/consumers text(req), for await over client res: text => "consumed"\nstream/consumers text(req), for await over client res: for await => "f1f2"\nserver.close(): cb => args=0\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'ClientRequest.destroy(err) before end(): TIMEOUT': 'net/http-objects-stream-lifecycle',
        'ClientRequest.destroy(err) before end(): req': 'net/http-objects-stream-lifecycle',
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): TIMEOUT':
          'net/http-objects-stream-lifecycle',
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): chain':
          'net/http-objects-stream-lifecycle',
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): req':
          'net/http-objects-stream-lifecycle',
        'Readable.from(res) on the server: from':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'Readable.pipe(res): TIMEOUT': 'net/http-objects-stream-lifecycle',
        'Readable.pipe(res): res': 'net/http-objects-stream-lifecycle',
        'client res.destroy() mid-body: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'client res.destroy() mid-body: server res': 'net/http-objects-stream-lifecycle',
        'client res.socket: chain, finished: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'client res.socket: chain, finished: chain': 'net/http-objects-stream-lifecycle',
        'client res.socket: chain, finished: socket': 'net/http-objects-stream-lifecycle',
        'client res: chain, finished, pipeline(res, sink): TIMEOUT':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'client res: chain, finished, pipeline(res, sink): chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'client res: chain, finished, pipeline(res, sink): res':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'compose(res): client':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'compose(res): compose':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(Readable.from, res): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(req, sink) of a small POST body: cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(req, slow sink) of a 1 MiB POST body: cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'server req.socket: chain, finished: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'server req.socket: chain, finished: chain': 'net/http-objects-stream-lifecycle',
        'server req.socket: chain, finished: events': 'net/http-objects-stream-lifecycle',
        'server req: chain, finished: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'server req: chain, finished: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'server req: chain, finished: events': 'net/http-objects-stream-lifecycle',
        'server res: chain, finished: chain': 'net/http-objects-stream-lifecycle',
        'server res: chain, finished: events': 'net/http-objects-stream-lifecycle',
      },
    },
    'g-http-abort': {
      outcome: {
        exitCode: 0,
        stdout:
          'server req: addAbortSignal then abort: o => after abort destroyed=true, error ABORT_ERR, close destroyed=true\nserver req: addAbortSignal then abort: client => 200 still open\nserver req.socket: addAbortSignal then abort: o => after abort destroyed=false\nserver req.socket: addAbortSignal then abort: client => 200 still open\nserver req.socket: addAbortSignal then abort: TIMEOUT => 3000 ms, nothing for (every sub had a value)\nserver res: addAbortSignal then abort: o => after abort destroyed=undefined\nserver res: addAbortSignal then abort: client => 200 still open\nserver res: addAbortSignal then abort: TIMEOUT => 3000 ms, nothing for (every sub had a value)\nClientRequest: addAbortSignal then abort: req => after abort destroyed=undefined, error ABORT_ERR\nClientRequest: addAbortSignal then abort: server => (none)\nClientRequest: addAbortSignal then abort: TIMEOUT => 3000 ms, nothing for server\nserver.close(): cb => args=0\nuncaught: ABORT_ERR => seen\nuncaught: NotImplementedError:Not implemented: http.IncomingMessage.socket.destroy (the per-request port-registry view cannot tear down its shared fetch/preview transport) => seen\nuncaught: TypeError:stream.destroy is not a function => seen\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'ClientRequest: addAbortSignal then abort: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'ClientRequest: addAbortSignal then abort: req': 'net/http-objects-stream-lifecycle',
        'ClientRequest: addAbortSignal then abort: server': 'net/http-objects-stream-lifecycle',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'server req.socket: addAbortSignal then abort: TIMEOUT':
          'net/http-objects-stream-lifecycle',
        'server req.socket: addAbortSignal then abort: client': 'net/http-objects-stream-lifecycle',
        'server req.socket: addAbortSignal then abort: o': 'net/http-objects-stream-lifecycle',
        'server req: addAbortSignal then abort: client': 'net/http-objects-stream-lifecycle',
        'server res: addAbortSignal then abort: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'server res: addAbortSignal then abort: client': 'net/http-objects-stream-lifecycle',
        'server res: addAbortSignal then abort: o': 'net/http-objects-stream-lifecycle',
        'uncaught: ABORT_ERR': 'net/http-objects-stream-lifecycle',
        'uncaught: NotImplementedError:Not implemented: http.IncomingMessage.socket.destroy (the per-request port-registry view cannot tear down its shared fetch/preview transport)':
          'net/http-objects-stream-lifecycle',
        'uncaught: TypeError:stream.destroy is not a function': 'net/http-objects-stream-lifecycle',
      },
    },
    'g-http-upgrade': {
      outcome: {
        exitCode: 0,
        stdout:
          'handshake + frame through Readable.pipe(socket): server => upgrade head=0 Stream:false Readable:false Writable:false isReadable:false isWritable:false, finished accepted, finished args=1 null, close\nhandshake + frame through Readable.pipe(socket): client => upgrade 101 Stream:false Readable:false Writable:false isReadable:false isWritable:false, close\nserver socket.destroy(err) after the handshake: server => error Error:uboom, close destroyed=true\nserver socket.destroy(err) after the handshake: client => upgrade 101, close\nserver.close(): cb => args=0\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'handshake + frame through Readable.pipe(socket): client':
          'net/http-objects-stream-lifecycle',
        'handshake + frame through Readable.pipe(socket): server':
          'net/http-objects-stream-lifecycle',
        'server socket.destroy(err) after the handshake: client':
          'net/http-objects-stream-lifecycle',
      },
    },
    'g-net-server': {
      outcome: {
        exitCode: 0,
        stdout:
          'connection socket: request bytes, reply with end(data), finished: socket => Stream:false Readable:false Writable:false Duplex:false isReadable:null isWritable:null, first chunk Buffer:false, request line "GET /x HTTP/1.1", end, finished cb args=1 null\nconnection socket: request bytes, reply with end(data), finished: client => (none)\nconnection socket: request bytes, reply with end(data), finished: TIMEOUT => 3000 ms, nothing for client\nconnection socket: destroy(err): socket => close destroyed=undefined\nconnection socket: destroy(err): client => (none)\nconnection socket: destroy(err): TIMEOUT => 3000 ms, nothing for client\nnew net.Socket(): socket => Stream:false Readable:false Writable:false Duplex:false isReadable:null isWritable:null destroyed=undefined\nserver.close(): cb => args=0\ntail => done\n',
        stderr:
          '[rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.\n',
        output: null,
      },
      rows: {
        'connection socket: destroy(err): TIMEOUT': 'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: destroy(err): client': 'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: destroy(err): socket': 'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: request bytes, reply with end(data), finished: TIMEOUT':
          'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: request bytes, reply with end(data), finished: client':
          'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: request bytes, reply with end(data), finished: socket':
          'net/net-framed-socket-sync-data-write-dropped',
        'new net.Socket(): socket': 'net/net-framed-socket-sync-data-write-dropped',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw: [rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.':
          'net/net-framed-socket-sync-data-write-dropped',
      },
    },
    'g-process-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'process.stdout shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw TypeError compose:threw ERR_INVALID_ARG_TYPE\nprocess.stderr shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw TypeError compose:threw ERR_INVALID_ARG_TYPE\npiped\nReadable.pipe(process.stdout): source => end data/end listeners 0/1\nReadable.pipe(process.stdout): stdout => writableEnded=undefined\nreadline over a Readable: lines => a, b, c, close\nprocess.stdin shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw NotImplementedError compose:threw ERR_INVALID_ARG_TYPE\nfinished(process.stdin): cb => (none)\nfinished(process.stdin): TIMEOUT => 10000 ms, nothing for cb\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'Readable.pipe(process.stdout): stdout': 'runtime-js/process-stdio-writable-end-surface',
        'finished(process.stdin): TIMEOUT': 'runtime-js/process-stdin-no-input-never-ends',
        'finished(process.stdin): cb': 'runtime-js/process-stdin-no-input-never-ends',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'process.stderr shape: shape': 'runtime-js/process-stdio-writable-end-surface',
        'process.stdin shape: shape': 'runtime-js/process-stdio-writable-end-surface',
        'process.stdout shape: shape': 'runtime-js/process-stdio-writable-end-surface',
      },
    },
    'g-process-stderr-pipeline': {
      outcome: {
        exitCode: 0,
        stdout:
          'pipeline(src, process.stderr): cb => (none)\npipeline(src, process.stderr): stderr => (none)\npipeline(src, process.stderr): uncaught => TypeError:dst.end is not a function\nuncaught: TypeError:dst.end is not a function => seen\ntail => done\n',
        stderr: 'to stderr\n',
        output: null,
      },
      rows: {
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(src, process.stderr): cb': 'runtime-js/process-stdio-writable-end-surface',
        'pipeline(src, process.stderr): stderr': 'runtime-js/process-stdio-writable-end-surface',
        'pipeline(src, process.stderr): uncaught': 'runtime-js/process-stdio-writable-end-surface',
        'uncaught: TypeError:dst.end is not a function':
          'runtime-js/process-stdio-writable-end-surface',
      },
    },
    'g-class-chain': {
      outcome: {
        exitCode: 0,
        stdout:
          'zlib.Gzip: chain => prototype instanceof stream.Transform:true Stream:false\nzlib.Gzip: construct => ok instanceof stream.Transform:true\nzlib.Gunzip: chain => prototype instanceof stream.Transform:false Stream:false\nzlib.Gunzip: construct => threw NotImplementedError\nzlib.Deflate: chain => prototype instanceof stream.Transform:false Stream:false\nzlib.Deflate: construct => threw NotImplementedError\nzlib.Inflate: chain => prototype instanceof stream.Transform:false Stream:false\nzlib.Inflate: construct => threw NotImplementedError\nnet.Socket: chain => prototype instanceof stream.Duplex:false Stream:false\nnet.Socket: construct => ok instanceof stream.Duplex:false\ncrypto.Hash: chain => prototype instanceof stream.Transform:false Stream:false\ncrypto.Hash: construct => ok instanceof stream.Transform:false\ncrypto.Hmac: chain => prototype instanceof stream.Transform:false Stream:false\ncrypto.Hmac: construct => ok instanceof stream.Transform:false\nhttp.IncomingMessage: chain => prototype instanceof stream.Readable:true Stream:false\nhttp.IncomingMessage: construct => threw TypeError\nhttp.OutgoingMessage: chain => undefined\nhttp.OutgoingMessage: construct => (none)\nhttp.ServerResponse: chain => prototype instanceof stream.Stream:false Stream:false\nhttp.ServerResponse: construct => ok instanceof stream.Stream:false\nhttp.ClientRequest: chain => undefined\nhttp.ClientRequest: construct => (none)\npipeline(Readable.from, createHash(sha256)): cb => threw TypeError\ntail => done\n',
        stderr:
          '[rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.\n',
        output: null,
      },
      rows: {
        'crypto.Hash: chain': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hash: construct': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hmac: chain': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hmac: construct': 'runtime-js/crypto-hash-not-transform',
        'http.ClientRequest: chain': 'net/http-module-export-list',
        'http.ClientRequest: construct': 'net/http-module-export-list',
        'http.IncomingMessage: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'http.IncomingMessage: construct': 'net/http-objects-stream-lifecycle',
        'http.OutgoingMessage: chain': 'net/http-module-export-list',
        'http.OutgoingMessage: construct': 'net/http-module-export-list',
        'http.ServerResponse: chain': 'net/http-objects-stream-lifecycle',
        'http.ServerResponse: construct': 'net/http-objects-stream-lifecycle',
        'net.Socket: chain': 'net/http-objects-stream-lifecycle',
        'net.Socket: construct': 'net/http-objects-stream-lifecycle',
        'pipeline(Readable.from, createHash(sha256)): cb': 'runtime-js/crypto-hash-not-transform',
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw: [rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.':
          'net/net-framed-socket-sync-data-write-dropped',
        'zlib.Deflate: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Deflate: construct':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
        'zlib.Gunzip: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Gunzip: construct':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
        'zlib.Gzip: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Inflate: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Inflate: construct':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
      },
    },
    'g-web-streams': {
      outcome: {
        exitCode: 0,
        stdout:
          'Readable.fromWeb(new Response(...).body): values => "response body"\nReadable.fromWeb(blob.stream()): values => "blob body"\nReadable.fromWeb: a reader error: events => error Error:werr, close\nReadable.toWeb: values => "toweb"\nWritable.fromWeb: events => finish, close\nWritable.fromWeb: sink => close "ab"\npipeline(webReadable, sink): cb => threw TypeError\nfinished(webReadable): cb => (none)\nfinished(webReadable): TIMEOUT => 3000 ms, nothing for cb\nuncaught: TypeError:stream.on is not a function => seen\ntail => done\n',
        stderr: '',
        output: null,
      },
      rows: {
        'finished(webReadable): TIMEOUT':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'finished(webReadable): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(webReadable, sink): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'uncaught: TypeError:stream.on is not a function':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
      },
    },
  },
  sdk: {
    'g-worker-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'default: worker stdout piped into process.stdout: threw => NotImplementedError:Not implemented: worker_threads.Worker (no-COI toolchain Workers require a separate event loop; use cross-origin isolation and the kernel-backed runtime)\ndefault: worker stdout piped into process.stdout: worker => (none)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): threw => NotImplementedError:Not implemented: worker_threads.Worker (no-COI toolchain Workers require a separate event loop; use cross-origin isolation and the kernel-backed runtime)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stdout => (none)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stderr => (none)\nstdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): worker => (none)\nworker.stdout.destroy() mid-run: threw => NotImplementedError:Not implemented: worker_threads.Worker (no-COI toolchain Workers require a separate event loop; use cross-origin isolation and the kernel-backed runtime)\nworker.stdout.destroy() mid-run: stdout => (none)\nworker.stdout.destroy() mid-run: worker => (none)\na worker that throws: threw => NotImplementedError:Not implemented: worker_threads.Worker (no-COI toolchain Workers require a separate event loop; use cross-origin isolation and the kernel-backed runtime)\na worker that throws: stdout => (none)\na worker that throws: worker => (none)\ntail => done\n',
        stderr: '',
        output:
          'w-out.cjs sha256 cc3f8ba4813c1e278bdf3073d0005226b976c5e2d193435ea4b744c72c0de631\nw-slow.cjs sha256 99ab8a9624e22e443460d0bb298ba6ea119b14c040c09fec3ef364d9fc3b2090\nw-throw.cjs sha256 df600595050d13d02d3c0357e8f108afa4af53198c9823cdfe00f03a3b8d5d53\n',
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'yes', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'a worker that throws: stdout':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'a worker that throws: threw':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'a worker that throws: worker':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'default: worker stdout piped into process.stdout: threw':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'default: worker stdout piped into process.stdout: worker':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'raw: wout':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw: werr':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stderr':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): stdout':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): threw':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'stdout: true: pipeline(worker.stdout, sink), finished(worker.stderr): worker':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'worker.stdout.destroy() mid-run: stdout':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'worker.stdout.destroy() mid-run: threw':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
        'worker.stdout.destroy() mid-run: worker':
          'declared: worker_threads.Worker on the no-COI toolchain (NotImplementedError, worker_threads.ts:135; compat)',
      },
    },
    'g-gzip': {
      outcome: {
        exitCode: 0,
        stdout:
          'pipeline(src, createGzip(), sink): cb => args=1 null, compressed sha256 05eea7a228883a26\npipeline(src, createGzip(), sink): round trip => hello world\npipeline(src, createGzip(), sink): gz => finish, end\nwrite() with no reader (backpressure): writes => true,true,true,true,true,true writableNeedDrain=undefined\ncreateGzip() shape: chain => Transform:true Gzip:true\ngz.destroy(err) after a write: gz => destroyed=true, error Error:gboom, close destroyed=true\npipeline(failing src, createGzip(), sink): cb => args=1 Error:srcboom\npipeline(failing src, createGzip(), sink): gz => error Error:srcboom, error Error:srcboom, close destroyed=true\nfinished(gz) after end(): cb => args=1 null\npipeline(src, createGzip(), sink) alone in the loop: cb => args=1 null\npipeline(src, createGzip(), sink) alone in the loop: round trip => hello world\ntail => done\n',
        stderr: '',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'finished(gz) after end(): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(failing src, createGzip(), sink): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(failing src, createGzip(), sink): gz':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(src, createGzip(), sink) alone in the loop: cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(src, createGzip(), sink): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(src, createGzip(), sink): gz':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'write() with no reader (backpressure): writes':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
      },
    },
    'g-http': {
      outcome: {
        exitCode: 0,
        stdout:
          'server req: chain, finished: chain => Stream:false Readable:true Writable:false isReadable:true isWritable:null\nserver req: chain, finished: events => (none)\nserver req: chain, finished: client => 200 ok\nserver req: chain, finished: TIMEOUT => 3000 ms, nothing for events\nserver req.socket: chain, finished: chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nserver req.socket: chain, finished: events => (none)\nserver req.socket: chain, finished: client => 200 ok\nserver req.socket: chain, finished: TIMEOUT => 3000 ms, nothing for events\nserver res: chain, finished: chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nserver res: chain, finished: events => finish, finished cb args=1 null\nserver res: chain, finished: client => 200 ok\nReadable.from(req): values => "posted"\nReadable.from(req): client => 200 read\ncompose(res): compose => threw ERR_INVALID_ARG_TYPE\ncompose(res): client => 200 direct\nReadable.from(res) on the server: from => threw TypeError\nReadable.from(res) on the server: client => 200 ok\npipeline(Readable.from, res): cb => args=1 null\npipeline(Readable.from, res): client => 200 abc\npipeline(Readable.from, res): order => cb < client end\nReadable.pipe(res): res => finish\nReadable.pipe(res): client => 200 xy\nReadable.pipe(res): TIMEOUT => 3000 ms, nothing for (every sub had a value)\npipeline(req, sink) of a small POST body: cb => args=1 null body=hello\npipeline(req, sink) of a small POST body: client => 200 got\npipeline(req, slow sink) of a 1 MiB POST body: cb => args=1 null bytes=1048576 same=true\npipeline(req, slow sink) of a 1 MiB POST body: client => 200 got\nClientRequest: chain, pipeline(Readable.from, req), finished(req): chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nClientRequest: chain, pipeline(Readable.from, req), finished(req): req => finish, finished cb args=1 null, pipeline cb args=1 null\nClientRequest: chain, pipeline(Readable.from, req), finished(req): server body => pq\nClientRequest: chain, pipeline(Readable.from, req), finished(req): client => 200 echo\nClientRequest: chain, pipeline(Readable.from, req), finished(req): TIMEOUT => 3000 ms, nothing for (every sub had a value)\nClientRequest.destroy(err) before end(): req => destroyed=undefined, error Error:cboom\nClientRequest.destroy(err) before end(): TIMEOUT => 3000 ms, nothing for (every sub had a value)\nclient res: chain, finished, pipeline(res, sink): chain => Stream:false Readable:true Writable:false isReadable:true isWritable:null\nclient res: chain, finished, pipeline(res, sink): res => end, finished cb args=1 null, pipeline cb args=1 null\nclient res: chain, finished, pipeline(res, sink): body => body!\nclient res: chain, finished, pipeline(res, sink): TIMEOUT => 3000 ms, nothing for (every sub had a value)\nclient res.socket: chain, finished: chain => Stream:false Readable:false Writable:false isReadable:null isWritable:null\nclient res.socket: chain, finished: socket => (none)\nclient res.socket: chain, finished: TIMEOUT => 3000 ms, nothing for socket\nReadable.from(client res): values => "v1v2"\nclient res.destroy() mid-body: client res => data first, close destroyed=true\nclient res.destroy() mid-body: server res => (none)\nclient res.destroy() mid-body: TIMEOUT => 3000 ms, nothing for server res\nReadable.pipe(res) of an unread response, then read: paused => 1<=reads<=700 true\nReadable.pipe(res) of an unread response, then read: read => bytes=16384000 of 16384000\nnew Readable().wrap(client res): values => "w1w2"\nstream/consumers text(req), for await over client res: text => "consumed"\nstream/consumers text(req), for await over client res: for await => "f1f2"\nserver.close(): cb => args=0\ntail => done\n',
        stderr: '',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'ClientRequest.destroy(err) before end(): TIMEOUT': 'net/http-objects-stream-lifecycle',
        'ClientRequest.destroy(err) before end(): req': 'net/http-objects-stream-lifecycle',
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): TIMEOUT':
          'net/http-objects-stream-lifecycle',
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): chain':
          'net/http-objects-stream-lifecycle',
        'ClientRequest: chain, pipeline(Readable.from, req), finished(req): req':
          'net/http-objects-stream-lifecycle',
        'Readable.from(res) on the server: from':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'Readable.pipe(res): TIMEOUT': 'net/http-objects-stream-lifecycle',
        'Readable.pipe(res): res': 'net/http-objects-stream-lifecycle',
        'client res.destroy() mid-body: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'client res.destroy() mid-body: server res': 'net/http-objects-stream-lifecycle',
        'client res.socket: chain, finished: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'client res.socket: chain, finished: chain': 'net/http-objects-stream-lifecycle',
        'client res.socket: chain, finished: socket': 'net/http-objects-stream-lifecycle',
        'client res: chain, finished, pipeline(res, sink): TIMEOUT':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'client res: chain, finished, pipeline(res, sink): chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'client res: chain, finished, pipeline(res, sink): res':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'compose(res): client':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'compose(res): compose':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(Readable.from, res): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(req, sink) of a small POST body: cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'pipeline(req, slow sink) of a 1 MiB POST body: cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'server req.socket: chain, finished: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'server req.socket: chain, finished: chain': 'net/http-objects-stream-lifecycle',
        'server req.socket: chain, finished: events': 'net/http-objects-stream-lifecycle',
        'server req: chain, finished: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'server req: chain, finished: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'server req: chain, finished: events': 'net/http-objects-stream-lifecycle',
        'server res: chain, finished: chain': 'net/http-objects-stream-lifecycle',
        'server res: chain, finished: events': 'net/http-objects-stream-lifecycle',
      },
    },
    'g-http-abort': {
      outcome: {
        exitCode: 0,
        stdout:
          'server req: addAbortSignal then abort: o => after abort destroyed=true, error ABORT_ERR, close destroyed=true\nserver req: addAbortSignal then abort: client => 200 still open\nserver req.socket: addAbortSignal then abort: o => after abort destroyed=false\nserver req.socket: addAbortSignal then abort: client => 200 still open\nserver req.socket: addAbortSignal then abort: TIMEOUT => 3000 ms, nothing for (every sub had a value)\nserver res: addAbortSignal then abort: o => after abort destroyed=undefined\nserver res: addAbortSignal then abort: client => 200 still open\nserver res: addAbortSignal then abort: TIMEOUT => 3000 ms, nothing for (every sub had a value)\nClientRequest: addAbortSignal then abort: req => after abort destroyed=undefined, error ABORT_ERR\nClientRequest: addAbortSignal then abort: server => (none)\nClientRequest: addAbortSignal then abort: TIMEOUT => 3000 ms, nothing for server\nserver.close(): cb => args=0\nuncaught: ABORT_ERR => seen\nuncaught: NotImplementedError:Not implemented: http.IncomingMessage.socket.destroy (the per-request port-registry view cannot tear down its shared fetch/preview transport) => seen\nuncaught: TypeError:stream.destroy is not a function => seen\ntail => done\n',
        stderr: '',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'ClientRequest: addAbortSignal then abort: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'ClientRequest: addAbortSignal then abort: req': 'net/http-objects-stream-lifecycle',
        'ClientRequest: addAbortSignal then abort: server': 'net/http-objects-stream-lifecycle',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'server req.socket: addAbortSignal then abort: TIMEOUT':
          'net/http-objects-stream-lifecycle',
        'server req.socket: addAbortSignal then abort: client': 'net/http-objects-stream-lifecycle',
        'server req.socket: addAbortSignal then abort: o': 'net/http-objects-stream-lifecycle',
        'server req: addAbortSignal then abort: client': 'net/http-objects-stream-lifecycle',
        'server res: addAbortSignal then abort: TIMEOUT': 'net/http-objects-stream-lifecycle',
        'server res: addAbortSignal then abort: client': 'net/http-objects-stream-lifecycle',
        'server res: addAbortSignal then abort: o': 'net/http-objects-stream-lifecycle',
        'uncaught: ABORT_ERR': 'net/http-objects-stream-lifecycle',
        'uncaught: NotImplementedError:Not implemented: http.IncomingMessage.socket.destroy (the per-request port-registry view cannot tear down its shared fetch/preview transport)':
          'net/http-objects-stream-lifecycle',
        'uncaught: TypeError:stream.destroy is not a function': 'net/http-objects-stream-lifecycle',
      },
    },
    'g-http-upgrade': {
      outcome: {
        exitCode: 0,
        stdout:
          'handshake + frame through Readable.pipe(socket): server => upgrade head=0 Stream:false Readable:false Writable:false isReadable:false isWritable:false, finished accepted, finished args=1 null, close\nhandshake + frame through Readable.pipe(socket): client => upgrade 101 Stream:false Readable:false Writable:false isReadable:false isWritable:false, close\nserver socket.destroy(err) after the handshake: server => error Error:uboom, close destroyed=true\nserver socket.destroy(err) after the handshake: client => upgrade 101, close\nserver.close(): cb => args=0\ntail => done\n',
        stderr: '',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'handshake + frame through Readable.pipe(socket): client':
          'net/http-objects-stream-lifecycle',
        'handshake + frame through Readable.pipe(socket): server':
          'net/http-objects-stream-lifecycle',
        'server socket.destroy(err) after the handshake: client':
          'net/http-objects-stream-lifecycle',
      },
    },
    'g-net-server': {
      outcome: {
        exitCode: 0,
        stdout:
          'connection socket: request bytes, reply with end(data), finished: socket => Stream:false Readable:false Writable:false Duplex:false isReadable:null isWritable:null, first chunk Buffer:false, request line "GET /x HTTP/1.1", end, finished cb args=1 null\nconnection socket: request bytes, reply with end(data), finished: client => (none)\nconnection socket: request bytes, reply with end(data), finished: TIMEOUT => 3000 ms, nothing for client\nconnection socket: destroy(err): socket => close destroyed=undefined\nconnection socket: destroy(err): client => (none)\nconnection socket: destroy(err): TIMEOUT => 3000 ms, nothing for client\nnew net.Socket(): socket => Stream:false Readable:false Writable:false Duplex:false isReadable:null isWritable:null destroyed=undefined\nserver.close(): cb => args=0\ntail => done\n',
        stderr:
          '[rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.\n',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'connection socket: destroy(err): TIMEOUT': 'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: destroy(err): client': 'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: destroy(err): socket': 'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: request bytes, reply with end(data), finished: TIMEOUT':
          'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: request bytes, reply with end(data), finished: client':
          'net/net-framed-socket-sync-data-write-dropped',
        'connection socket: request bytes, reply with end(data), finished: socket':
          'net/net-framed-socket-sync-data-write-dropped',
        'new net.Socket(): socket': 'net/net-framed-socket-sync-data-write-dropped',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw: [rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.':
          'net/net-framed-socket-sync-data-write-dropped',
      },
    },
    'g-process-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'process.stdout shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw TypeError compose:threw ERR_INVALID_ARG_TYPE\nprocess.stderr shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw TypeError compose:threw ERR_INVALID_ARG_TYPE\npiped\nReadable.pipe(process.stdout): source => end data/end listeners 0/1\nReadable.pipe(process.stdout): stdout => writableEnded=undefined\nreadline over a Readable: lines => a, b, c, close\nprocess.stdin shape: shape => Stream:false Readable:false Writable:false isReadable:null isWritable:null finished:ok addAbortSignal:ok Readable.from:threw NotImplementedError compose:threw ERR_INVALID_ARG_TYPE\nfinished(process.stdin): cb => (none)\nfinished(process.stdin): TIMEOUT => 10000 ms, nothing for cb\ntail => done\n',
        stderr: '',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'Readable.pipe(process.stdout): stdout': 'runtime-js/process-stdio-writable-end-surface',
        'finished(process.stdin): TIMEOUT': 'runtime-js/process-stdin-no-input-never-ends',
        'finished(process.stdin): cb': 'runtime-js/process-stdin-no-input-never-ends',
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'process.stderr shape: shape': 'runtime-js/process-stdio-writable-end-surface',
        'process.stdin shape: shape': 'runtime-js/process-stdio-writable-end-surface',
        'process.stdout shape: shape': 'runtime-js/process-stdio-writable-end-surface',
      },
    },
    'g-process-stderr-pipeline': {
      outcome: {
        exitCode: 0,
        stdout:
          'pipeline(src, process.stderr): cb => (none)\npipeline(src, process.stderr): stderr => (none)\npipeline(src, process.stderr): uncaught => TypeError:dst.end is not a function\nuncaught: TypeError:dst.end is not a function => seen\ntail => done\n',
        stderr: 'to stderr\n',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(src, process.stderr): cb': 'runtime-js/process-stdio-writable-end-surface',
        'pipeline(src, process.stderr): stderr': 'runtime-js/process-stdio-writable-end-surface',
        'pipeline(src, process.stderr): uncaught': 'runtime-js/process-stdio-writable-end-surface',
        'uncaught: TypeError:dst.end is not a function':
          'runtime-js/process-stdio-writable-end-surface',
      },
    },
    'g-class-chain': {
      outcome: {
        exitCode: 0,
        stdout:
          'zlib.Gzip: chain => prototype instanceof stream.Transform:true Stream:false\nzlib.Gzip: construct => ok instanceof stream.Transform:true\nzlib.Gunzip: chain => prototype instanceof stream.Transform:false Stream:false\nzlib.Gunzip: construct => threw NotImplementedError\nzlib.Deflate: chain => prototype instanceof stream.Transform:false Stream:false\nzlib.Deflate: construct => threw NotImplementedError\nzlib.Inflate: chain => prototype instanceof stream.Transform:false Stream:false\nzlib.Inflate: construct => threw NotImplementedError\nnet.Socket: chain => prototype instanceof stream.Duplex:false Stream:false\nnet.Socket: construct => ok instanceof stream.Duplex:false\ncrypto.Hash: chain => prototype instanceof stream.Transform:false Stream:false\ncrypto.Hash: construct => ok instanceof stream.Transform:false\ncrypto.Hmac: chain => prototype instanceof stream.Transform:false Stream:false\ncrypto.Hmac: construct => ok instanceof stream.Transform:false\nhttp.IncomingMessage: chain => prototype instanceof stream.Readable:true Stream:false\nhttp.IncomingMessage: construct => threw TypeError\nhttp.OutgoingMessage: chain => undefined\nhttp.OutgoingMessage: construct => (none)\nhttp.ServerResponse: chain => prototype instanceof stream.Stream:false Stream:false\nhttp.ServerResponse: construct => ok instanceof stream.Stream:false\nhttp.ClientRequest: chain => undefined\nhttp.ClientRequest: construct => (none)\npipeline(Readable.from, createHash(sha256)): cb => threw TypeError\ntail => done\n',
        stderr:
          '[rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.\n',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'crypto.Hash: chain': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hash: construct': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hmac: chain': 'runtime-js/crypto-hash-not-transform',
        'crypto.Hmac: construct': 'runtime-js/crypto-hash-not-transform',
        'http.ClientRequest: chain': 'net/http-module-export-list',
        'http.ClientRequest: construct': 'net/http-module-export-list',
        'http.IncomingMessage: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'http.IncomingMessage: construct': 'net/http-objects-stream-lifecycle',
        'http.OutgoingMessage: chain': 'net/http-module-export-list',
        'http.OutgoingMessage: construct': 'net/http-module-export-list',
        'http.ServerResponse: chain': 'net/http-objects-stream-lifecycle',
        'http.ServerResponse: construct': 'net/http-objects-stream-lifecycle',
        'net.Socket: chain': 'net/http-objects-stream-lifecycle',
        'net.Socket: construct': 'net/http-objects-stream-lifecycle',
        'pipeline(Readable.from, createHash(sha256)): cb': 'runtime-js/crypto-hash-not-transform',
        'stderr: order':
          'follows the owned row keys of this program (rows added, missing or moved)',
        'stderr: raw: [rifty/net] `net.Socket` is a deprecated alias for `HttpFramedSocket`. The class carries HTTP/1.1-framed bytes, not raw TCP. Update imports to `HttpFramedSocket` or use `fetch()` for client traffic.':
          'net/net-framed-socket-sync-data-write-dropped',
        'zlib.Deflate: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Deflate: construct':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
        'zlib.Gunzip: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Gunzip: construct':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
        'zlib.Gzip: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Inflate: chain':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'zlib.Inflate: construct':
          "runtime-js/zlib-node-lib-port (Node's lib/zlib.js: the other zlib classes, backpressure)",
      },
    },
    'g-web-streams': {
      outcome: {
        exitCode: 0,
        stdout:
          'Readable.fromWeb(new Response(...).body): values => "response body"\nReadable.fromWeb(blob.stream()): values => "blob body"\nReadable.fromWeb: a reader error: events => error Error:werr, close\nReadable.toWeb: values => "toweb"\nWritable.fromWeb: events => finish, close\nWritable.fromWeb: sink => close "ab"\npipeline(webReadable, sink): cb => threw TypeError\nfinished(webReadable): cb => (none)\nfinished(webReadable): TIMEOUT => 3000 ms, nothing for cb\nuncaught: TypeError:stream.on is not a function => seen\ntail => done\n',
        stderr: '',
        output: null,
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'no', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'finished(webReadable): TIMEOUT':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'finished(webReadable): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'pipeline(webReadable, sink): cb':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'uncaught: TypeError:stream.on is not a function':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
      },
    },
    'g-child-stdio': {
      outcome: {
        exitCode: 0,
        stdout:
          'spawn echo: pipeline in and out: stdin => pipeline cb args=1 null\nspawn echo: pipeline in and out: stdout => end\nspawn echo: pipeline in and out: stderr => data e:4, finished args=1 null, end\nspawn echo: pipeline in and out: child => exit 0 null, close 0 null\nspawn echo: pipeline in and out: after close => stdin.destroyed=true, write cb Error:Cannot call write after a stream was destroyed\nchild.stdout.destroy(err) mid-run: stdout => data a, destroyed=true, error Error:boom, close\nchild.stdout.destroy(err) mid-run: child => exit 3 null, close 3 null\nchild.stdin.destroy() before a write: stdin => destroyed=true, close\nchild.stdin.destroy() before a write: child => (none)\nchild.stdin.destroy() before a write: TIMEOUT => 10000 ms, nothing for child\nspawn in a missing cwd: ended stdout: stdout => end, finished args=1 null\nspawn in a missing cwd: ended stdout: child => error ENOENT, close -2 null\nspawn in a missing cwd: ended stdout: TIMEOUT => 10000 ms, nothing for (every sub had a value)\nspawn kill -USR2 <own pid>: stdout => end\nspawn kill -USR2 <own pid>: child => close 1 null\nspawn kill -USR2 <own pid>: signal => (none)\nspawn kill -USR2 <own pid>: TIMEOUT => 10000 ms, nothing for signal\nspawn a missing command: stdout => end\nspawn a missing command: child => close 127 null\nspawn a missing command: TIMEOUT => 10000 ms, nothing for (every sub had a value)\nexec: buffered output: ok => none stdout="IN\\n" stderr="e:3"\nexec: buffered output: failing => code=2 killed=false stdout="partial" stderr="bad thing"\ninherited line\n\nspawn with stdio \'inherit\': child => stdout=null, close 0 null\nexecSync: ok => threw NotImplementedError\nexecSync: failing => status=undefined stderr="undefined" stdout="undefined"\nreadline over child.stdout: lines => one, two, three\nreadline over child.stdout: child => exit 0 null, close 0 null\nlate: child.stdin.destroy() before a write: child => close null SIGTERM\nlate: child.stdin.destroy() before a write: child => exit null SIGTERM\nlate: readline over child.stdout: lines => rl close\nlate: spawn echo: pipeline in and out: stdout => pipeline cb args=1 null body="X\\nY\\n"\ntail => done\n',
        stderr: '',
        output:
          'echo.cjs sha256 a940efa7f30e1c3c8ae827ff72cdad41341ed15702a26553b481a5fd91e85407\nfail.cjs sha256 02898fa0adef91f0d8ca7e0b5792c93732b6d060e11e1934ca0d63b6deca2956\nhold.cjs sha256 fadffb24ce0efcb0335fd3eb358cb39a7b338710eb7a6ceac455cf64d174750f\nlines.cjs sha256 7733fcc636ec89ba5e81700d98da1ca9cdd88fbe7727ca466caeb03ea55c6e3d\nsay.cjs sha256 d107137fc7ab6ceac0a84b1002e969130148c48dcfe4f840c4b260aeb2d3e335\n',
        status: 'exited',
        worker: 'retained',
        effects: { applied: 'yes', persistence: 'flushed' },
        failure: null,
      },
      rows: {
        'child.stdin.destroy() before a write: TIMEOUT': 'runtime-js/child-stdin-destroy-no-eof',
        'child.stdin.destroy() before a write: child': 'runtime-js/child-stdin-destroy-no-eof',
        'execSync: failing': 'runtime-js/exec-sync-failure-error-shape',
        'execSync: ok': 'runtime-js/exec-sync-failure-error-shape',
        'late: child.stdin.destroy() before a write: child':
          'runtime-js/child-stdin-destroy-no-eof',
        'late: child.stdin.destroy() before a write: child #2':
          'runtime-js/child-stdin-destroy-no-eof',
        'late: readline over child.stdout: lines':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'late: spawn echo: pipeline in and out: stdout':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        order: 'follows the owned row keys of this program (rows added, missing or moved)',
        'readline over child.stdout: lines':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn a missing command: TIMEOUT': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn a missing command: child': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn a missing command: stdout': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn echo: pipeline in and out: after close':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn echo: pipeline in and out: stderr':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn echo: pipeline in and out: stdin':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn echo: pipeline in and out: stdout':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn in a missing cwd: ended stdout: TIMEOUT':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn in a missing cwd: ended stdout: stdout':
          "8c (Node's stream core: callback arguments, autoDestroy 'close', error codes, Stream chain, web streams; map 8c, I1/I3/I7)",
        'spawn kill -USR2 <own pid>: TIMEOUT': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn kill -USR2 <own pid>: child': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn kill -USR2 <own pid>: signal': 'runtime-js/same-realm-child-async-throw-ownership',
        'spawn kill -USR2 <own pid>: stdout': 'runtime-js/same-realm-child-async-throw-ownership',
      },
    },
  },
};
