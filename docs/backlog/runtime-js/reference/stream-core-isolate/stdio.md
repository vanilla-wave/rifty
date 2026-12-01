# stdio objects under Node's core (isolate, 2026-12-01)

One operation a run (`sandbox.exec`, `uncaughtException` handled; PENDING = not settled in 120 ms), live Node with stdout a pipe and
a file. `compose…`: over `compose(process.x)`; `from…`: `Duplex.from(process.x)`; `fromPair`: `Duplex.from({ readable, writable: process.x })`
(for stdin the same with `process.stdin` as `writable`).

## stdout, stderr: the accessor shipped (`defineWritable`)

Of 42 rows 16 become Node's, 20 are as without it, 6 move between two non-Node values (`isReadable` stays null; `compose(…).end()` and
`compose(PassThrough, it).end()` reach `end is not a function`, rifty's missing member, loud). None moves away from Node.

| operation | Node, a pipe | Node, a file | main | core | core + `writable` |
|---|---|---|---|---|---|
|  | predicates stdout | true,false,false,false,false | true,false,false,false,false | ,,false,false,- | ,,false,false,false | true,,false,false,false |
|  | finished stdout | PENDING | PENDING | PENDING | PENDING | PENDING |
|  | finishedOnFinish stdout | cb undefined | PENDING | cb null | cb undefined | cb undefined |
|  | pipeline stdout | (nothing) | cb undefined | uncaught TypeError: dst.end is not a function ; PENDING | uncaught TypeError: dst.end is not a function ; PENDING | uncaught TypeError: dst.end is not a function ; PENDING |
|  | pipe stdout | end ended=false | end ended=false | end ended=undefined | end ended=undefined | end ended=undefined |
|  | addAbortSignal stdout | same=true ABORT_ERR,close | same=true ABORT_ERR,close | uncaught TypeError: stream2.destroy is not a function ; same=true | uncaught TypeError: stream.destroy is not a function ; same=true | uncaught TypeError: stream.destroy is not a function ; same=true |
|  | toWeb stdout | [object WritableStream] | [object WritableStream] | threw NotImplemented isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557) | threw NotImplemented isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557) | threw NotImplemented isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557) |
|  | readableToWeb stdout | [object ReadableStream] | threw ERR_INVALID_ARG_TYPE | threw TypeError: Readable.toWeb() expects a Readable stream | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_TYPE |
|  | compose stdout | same=true readable=false writable=true ended=true/false | same=false readable=false writable=true ended=true/false | threw ERR_INVALID_ARG_TYPE | same=false readable=false writable=false ended=true/true | same=false readable=false writable=true ended=true/false |
|  | composeRead stdout | ended 0 | ended 0 | threw ERR_INVALID_ARG_TYPE | PENDING | ended 0 |
|  | composeWrite stdout | cb null | cb null | threw ERR_INVALID_ARG_TYPE | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | cb null |
|  | composeEnd stdout | same | finish | threw ERR_INVALID_ARG_TYPE | uncaught ERR_STREAM_WRITE_AFTER_END ; PENDING | error TypeError: w.end is not a function |
|  | composeFinished stdout | PENDING | PENDING | threw ERR_INVALID_ARG_TYPE | PENDING | PENDING |
|  | composeTwo stdout | readable=false writable=true | readable=false writable=true | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_VALUE | readable=false writable=true |
|  | composeTwoWrite stdout | (nothing) | finish | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_VALUE | uncaught TypeError: dst.end is not a function ; PENDING |
|  | from stdout | same=true readable=false writable=true | same=false readable=false writable=true | threw ERR_INVALID_ARG_TYPE | same=false readable=false writable=false | same=false readable=false writable=true |
|  | fromRead stdout | ended 0 | ended 0 | threw ERR_INVALID_ARG_TYPE | PENDING | ended 0 |
|  | fromPair stdout | readable=true writable=true | readable=true writable=true | readable=true writable=true | readable=true writable=false | readable=true writable=true |
|  | fromPairWrite stdout | cb null | cb null | cb null | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | cb null |
|  | forAwait stdout | ended 0 | threw TypeError: d is not async iterable | threw TypeError: d is not async iterable | threw TypeError: d is not async iterable | threw TypeError: d is not async iterable |
|  | readableFrom stdout | ended 0 | threw ERR_INVALID_ARG_TYPE | threw TypeError: Readable.from: the "iterable" argument must implement Symbol.iterator or Symbol.asyncIterator | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_TYPE |
|  | predicates stderr | true,false,false,false,false | true,false,false,false,false | ,,false,false,- | ,,false,false,false | true,,false,false,false |
|  | finished stderr | PENDING | PENDING | PENDING | PENDING | PENDING |
|  | finishedOnFinish stderr | cb undefined | PENDING | cb null | cb undefined | cb undefined |
|  | pipeline stderr | cb undefined | cb undefined | uncaught TypeError: dst.end is not a function ; PENDING | uncaught TypeError: dst.end is not a function ; PENDING | uncaught TypeError: dst.end is not a function ; PENDING |
|  | pipe stderr | end ended=false | end ended=false | end ended=undefined | end ended=undefined | end ended=undefined |
|  | addAbortSignal stderr | same=true ABORT_ERR,close | same=true ABORT_ERR,close | uncaught TypeError: stream2.destroy is not a function ; same=true | uncaught TypeError: stream.destroy is not a function ; same=true | uncaught TypeError: stream.destroy is not a function ; same=true |
|  | toWeb stderr | [object WritableStream] | [object WritableStream] | threw NotImplemented isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557) | threw NotImplemented isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557) | threw NotImplemented isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557) |
|  | readableToWeb stderr | [object ReadableStream] | threw ERR_INVALID_ARG_TYPE | threw TypeError: Readable.toWeb() expects a Readable stream | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_TYPE |
|  | compose stderr | same=true readable=false writable=true ended=true/false | same=false readable=false writable=true ended=true/false | threw ERR_INVALID_ARG_TYPE | same=false readable=false writable=false ended=true/true | same=false readable=false writable=true ended=true/false |
|  | composeRead stderr | ended 0 | ended 0 | threw ERR_INVALID_ARG_TYPE | PENDING | ended 0 |
|  | composeWrite stderr | cb null | cb null | threw ERR_INVALID_ARG_TYPE | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | cb null |
|  | composeEnd stderr | same | finish | threw ERR_INVALID_ARG_TYPE | uncaught ERR_STREAM_WRITE_AFTER_END ; PENDING | error TypeError: w.end is not a function |
|  | composeFinished stderr | PENDING | PENDING | threw ERR_INVALID_ARG_TYPE | PENDING | PENDING |
|  | composeTwo stderr | readable=false writable=true | readable=false writable=true | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_VALUE | readable=false writable=true |
|  | composeTwoWrite stderr | finish | finish | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_VALUE | uncaught TypeError: dst.end is not a function ; PENDING |
|  | from stderr | same=true readable=false writable=true | same=false readable=false writable=true | threw ERR_INVALID_ARG_TYPE | same=false readable=false writable=false | same=false readable=false writable=true |
|  | fromRead stderr | ended 0 | ended 0 | threw ERR_INVALID_ARG_TYPE | PENDING | ended 0 |
|  | fromPair stderr | readable=true writable=true | readable=true writable=true | readable=true writable=true | readable=true writable=false | readable=true writable=true |
|  | fromPairWrite stderr | cb null | cb null | cb null | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | cb null |
|  | forAwait stderr | ended 0 | threw TypeError: d is not async iterable | threw TypeError: d is not async iterable | threw TypeError: d is not async iterable | threw TypeError: d is not async iterable |
|  | readableFrom stderr | ended 0 | threw ERR_INVALID_ARG_TYPE | threw TypeError: Readable.from: the "iterable" argument must implement Symbol.iterator or Symbol.asyncIterator | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_TYPE |

## stdin: not shipped (an own `readable: true` tried by the program)

| operation | Node, a pipe | Node, a file | main | core | core + `readable` |
|---|---|---|---|---|---|
|  | predicates stdin | false,true,false,false,false | ,true,false,false,false | ,,false,false,- | ,,false,false,false | ,true,false,false,false |
|  | finished stdin | PENDING | PENDING | PENDING | PENDING | PENDING |
|  | finishedOnFinish stdin | PENDING | PENDING | cb null | PENDING | PENDING |
|  | pipeline stdin | cb ERR_STREAM_WRITE_AFTER_END | uncaught TypeError: dst.end is not a function ; cb TypeError: dest.write is not a function | uncaught TypeError: dest.write is not a function ; PENDING | uncaught TypeError: dest.destroy is not a function ; uncaught TypeError: dst.end is not a function ; PENDING | uncaught TypeError: dest.destroy is not a function ; uncaught TypeError: dst.end is not a function ; PENDING |
|  | pipe stdin | uncaught ERR_STREAM_WRITE_AFTER_END ; end ended=true | uncaught TypeError: dest.end is not a function ; uncaught TypeError: dest.write is not a function ; end ended=undefined | uncaught TypeError: dest.write is not a function ; PENDING | uncaught TypeError: dest.destroy is not a function ; uncaught TypeError: dest.end is not a function ; end ended=undefined | uncaught TypeError: dest.destroy is not a function ; uncaught TypeError: dest.end is not a function ; end ended=undefined |
|  | addAbortSignal stdin | same=true ABORT_ERR,close | same=true ABORT_ERR,close | uncaught TypeError: stream2.destroy is not a function ; same=true | uncaught TypeError: stream.destroy is not a function ; same=true | uncaught TypeError: stream.destroy is not a function ; same=true |
|  | toWeb stdin | [object WritableStream] | threw ERR_INVALID_ARG_TYPE | threw NotImplemented isolate-host.WritableStream (not available in the rifty isolate host, ADR-0557) | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_TYPE |
|  | readableToWeb stdin | [object ReadableStream] | [object ReadableStream] | threw TypeError: Readable.toWeb() expects a Readable stream | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_TYPE |
|  | compose stdin | same=true readable=true writable=false ended=false/true | same=false readable=true writable=false ended=false/true | threw ERR_INVALID_ARG_TYPE | same=false readable=false writable=false ended=true/true | threw NotImplemented process.stdin.readable |
|  | composeRead stdin | ended 0 | ended 0 | threw ERR_INVALID_ARG_TYPE | PENDING | threw NotImplemented process.stdin.readable |
|  | composeWrite stdin | cb ERR_STREAM_WRITE_AFTER_END | cb ERR_STREAM_WRITE_AFTER_END | threw ERR_INVALID_ARG_TYPE | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | threw NotImplemented process.stdin.readable |
|  | composeEnd stdin | same | error ERR_STREAM_WRITE_AFTER_END | threw ERR_INVALID_ARG_TYPE | uncaught ERR_STREAM_WRITE_AFTER_END ; PENDING | threw NotImplemented process.stdin.readable |
|  | composeFinished stdin | PENDING | PENDING | threw ERR_INVALID_ARG_TYPE | PENDING | threw NotImplemented process.stdin.readable |
|  | composeTwo stdin | threw ERR_INVALID_ARG_VALUE | threw ERR_INVALID_ARG_VALUE | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_VALUE | threw ERR_INVALID_ARG_VALUE |
|  | composeTwoWrite stdin | threw ERR_INVALID_ARG_VALUE | threw ERR_INVALID_ARG_VALUE | threw ERR_INVALID_ARG_TYPE | threw ERR_INVALID_ARG_VALUE | threw ERR_INVALID_ARG_VALUE |
|  | from stdin | same=true readable=true writable=false | same=false readable=true writable=false | threw NotImplemented process.stdin[Symbol.asyncIterator] | same=false readable=false writable=false | threw NotImplemented process.stdin.readable |
|  | fromRead stdin | ended 0 | ended 0 | threw NotImplemented process.stdin[Symbol.asyncIterator] | PENDING | threw NotImplemented process.stdin.readable |
|  | fromPair stdin | readable=true writable=false | readable=true writable=false | threw ERR_INVALID_ARG_TYPE | readable=true writable=false | threw NotImplemented process.stdin.readable |
|  | fromPairWrite stdin | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | threw ERR_INVALID_ARG_TYPE | uncaught ERR_STREAM_WRITE_AFTER_END ; cb ERR_STREAM_WRITE_AFTER_END | threw NotImplemented process.stdin.readable |
|  | forAwait stdin | ended 0 | ended 0 | threw NotImplemented process.stdin[Symbol.asyncIterator] | threw NotImplemented process.stdin[Symbol.asyncIterator] | threw NotImplemented process.stdin[Symbol.asyncIterator] |
|  | readableFrom stdin | ended 0 | ended 0 | threw NotImplemented process.stdin[Symbol.asyncIterator] | threw NotImplemented process.stdin[Symbol.asyncIterator] | threw NotImplemented process.stdin[Symbol.asyncIterator] |
