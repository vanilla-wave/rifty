// Every name the core's text declares, as a global of the guest's, before and after it loads: the text
// sees none. (The realm's own intrinsics among them keep their value here: `p1` replaces those.)
const names = `
$ AbortController AbortError AbortSignal AggregateError Array ArrayIsArray ArrayPrototypeFilter
ArrayPrototypeIncludes ArrayPrototypeIndexOf ArrayPrototypeJoin ArrayPrototypeMap
ArrayPrototypePop ArrayPrototypePush ArrayPrototypeSlice ArrayPrototypeSplice
ArrayPrototypeUnshift AsyncResource BINDINGS Boolean Buffer ByteLengthQueuingStrategy
CountQueuingStrategy Duplex DuplexSide Duplexify E EE ERR_FS_EISDIR ERR_ILLEGAL_CONSTRUCTOR
ERR_INCOMPATIBLE_OPTION_PAIR ERR_INTERNAL_ASSERTION ERR_INVALID_ARG_TYPE ERR_INVALID_ARG_VALUE
ERR_INVALID_RETURN_VALUE ERR_INVALID_STATE ERR_METHOD_NOT_IMPLEMENTED ERR_MISSING_ARGS
ERR_MULTIPLE_CALLBACK ERR_OUT_OF_RANGE ERR_STREAM_ALREADY_FINISHED ERR_STREAM_CANNOT_PIPE
ERR_STREAM_DESTROYED ERR_STREAM_NULL_VALUES ERR_STREAM_PREMATURE_CLOSE ERR_STREAM_PUSH_AFTER_EOF
ERR_STREAM_UNABLE_TO_PIPE ERR_STREAM_UNSHIFT_AFTER_END_EVENT ERR_STREAM_WRITE_AFTER_END
ERR_SYSTEM_ERROR ERR_UNKNOWN_ENCODING ErrClass ErrnoException Error ErrorCaptureStackTrace
FastBuffer FileHandle FileHandleOperations FunctionPrototypeBind FunctionPrototypeCall
FunctionPrototypeSymbolHasInstance HideStackFramesError INTERNAL_BINDINGS JSONStringify MAX_HWM
MapPrototypeGet MathAbs MathFloor MathMin NodeError Number NumberIsInteger NumberIsNaN
NumberMAX_SAFE_INTEGER NumberMIN_SAFE_INTEGER NumberParseInt ObjectDefineProperties
ObjectDefineProperty ObjectFreeze ObjectGetOwnPropertyDescriptor ObjectGetOwnPropertyDescriptors
ObjectGetPrototypeOf ObjectIs ObjectIsExtensible ObjectKeys ObjectPrototypeHasOwnProperty
ObjectSetPrototypeOf ObjectValues PRIMORDIALS PROCESS_MEMBERS PassThrough Promise
PromisePrototypeThen PromiseReject PromiseResolve PromiseWithResolvers RangeError ReadStream
Readable ReadableState ReadableStream ReduceAwareErrMissingArgs ReflectApply ReflectConstruct
ReflectOwnKeys RegExpPrototypeExec SafeArrayIterator SafeMap SafePromiseAllReturnVoid
SafePromisePrototypeFinally SafeSet ShutdownWrap Stream String StringDecoder
StringPrototypeEndsWith StringPrototypeIncludes StringPrototypeIndexOf StringPrototypeSlice
StringPrototypeStartsWith StringPrototypeToLowerCase Symbol SymbolAsyncDispose
SymbolAsyncIterator SymbolDispose SymbolFor SymbolHasInstance SymbolIterator SymbolSpecies
SystemError TextEncoder Transform TypeError TypedArrayPrototypeGetBuffer
TypedArrayPrototypeGetByteLength TypedArrayPrototypeGetByteOffset TypedArrayPrototypeIncludes
TypedArrayPrototypeSet UVException UV_EOF Uint8Array Writable WritableState WritableStream
WriteStream WriteWrap ZLIB_FAILURES _close _construct _destroy _duplexify _promise _resolve
_uint8ArrayToBuffer _willEmitClose _write abort ac addAbortListener addAbortSignal
addAbortSignalNoValidate addChunk addNumericalSeparator afterItemProcessed afterWrite
afterWriteTick aggregateTwoErrors allowHalfOpen allowed argumentNames assert assertEncoding
autoCleanup autoDestroy backpressurePromise bindAsyncResource buf buffer buffered bufferedIndex
bufferedLength but cache cached callFinishedCallbacks callback called canPushMore causeCode cb
changeToAsyncValues checkError checkIfWritableOrOutgoingMessage chunk chunks classRegExp
cleanedUp cleanup clearBuffer close closeReader closeWriter closed cnt code codes codesWarned
combinedError compose composeImpl composedStream computeNewHighWaterMark concurrency construct
constructNT content controller copyObject createAsyncIterator createNodeStreamCore
createWriteWrap current custom customPromisify d data debug decodeStrings decoder def
defaultEncoding defaultHighWaterMarkBytes defaultHighWaterMarkObjectMode defs deprecate
deprecated desc descriptors dest destroy destroyImpl destroyer destroys dests
determineSpecificType didOnEnd disposable doEnd doRead doWrite done drop dst duplex duplexPair
duplexify emitCloseLegacy emitCloseNT emitDeprecationWarning emitErrorCloseLegacy
emitErrorCloseNT emitErrorNT emitReadable emitReadable_ emitWarning enc encoder encoding end
endCallback endFn endReadable endReadableNT endWritableNT ended eos eosWeb err error errorBuffer
errorOrDestroy errored evaluateStrategyOrFallback eventNames every expectedLength fail false
fileURLToPath filter filterFn final find finish finishCount finishImpl finishMaybe
finishOnlyHandleError finished flatMap flow fn forEach forEachFn formatList from fromAsyncGen
fromList fromReadable fs getBuffer getDefaultHighWaterMark getDeprecationWarningEmitter
getExpectedArgumentLength getHighWaterMark getMessage getOptions getValidatedFd
gotAnyItemFromStream hadError handleKnownInternalErrors hasInitialValue hasThrow head
hideStackFrames highWaterMark highWaterMarkFrom howMuchToRead hwm i idx importFd index inspected
instances internalBuffer internalUtilInspect isAborted isAnyArrayBuffer isArrayBufferView
isAsync isAsyncValues isBYOB isBlob isClosed isDestroyed isDisturbed isDuplexNodeStream
isErrorStackTraceLimitWritable isErrored isFinished isIterable isLastStream isNativeError
isNodeStream isOutgoingMessage isPromise isReadable isReadableEnded isReadableErrored
isReadableFinished isReadableNodeStream isReadableStream isRequest isServerRequest
isServerResponse isTransformStream isURL isUint8Array isWebStream isWindows isWritable
isWritableEnded isWritableErrored isWritableFinished isWritableNodeStream isWritableStream iter
iterator j kAfterWritePending kAfterWriteTickInfo kAfterWriteTickInfoValue kAllBuffers kAllNoop
kAutoDestroy kBufferProcessing kBuffered kBufferedValue kCallback kCloseEmitted kClosed
kConstruct kConstructed kControllerErrorFunction kCorked kCustomPromisifiedSymbol
kCustomPromisifyArgsSymbol kDataEmitted kDataListening kDecodeStrings kDecoder kDecoderValue
kDefaultEncodingValue kDefaultUTF8Encoding kDestroy kDestroyOnSyncError kDestroyed kEmitClose
kEmittedReadable kEmpty kEmptyObject kEncoding kEncodingValue kEndEmitted kEnded kEnding kEof
kErrorEmitted kErrored kErroredValue kExpectWriteCb kFinalCalled kFinished kFlowing kFs kHandle
kHasFlowing kHasPaused kHasWritable kInitOtherSide kIoDone kIsClosedPromise kIsDestroyed
kIsDisturbed kIsErrored kIsNodeError kIsPerformingIO kIsReadable kIsWritable kLastWriteWasAsync
kMultiAwaitDrain kNeedDrain kNeedReadable kObjectMode kOnConstructed kOnFinished
kOnFinishedValue kPaused kPrefinished kReadBytesOrError kReadableListening kReading kReadingMore
kRef kResistStopPropagation kResumeScheduled kState kSync kTypes kUnref kValidateChunk
kValidateObjectAllowArray kValidateObjectAllowFunction kValidateObjectAllowNullable
kValidateObjectNone kWeakHandler kWritable kWriteCb kWriteCbValue kWriting key keys lastArg
lastStreamCleanup lazyBuffer lazyError lazyInternalUtilInspect lazyUv lazyWebStreams len length
limit load makeAsyncIterable makeBitMapDescriptor makeNodeErrorForHideStackFrame
makeNodeErrorWithCode makeSystemErrorWithCode map max maybeReadMore maybeReadMore_ maybeResume
message messages method min module msg n nOrig nReadingNextTick name names needDrain needFinish
needTick newReadableStreamFromStreamBase newReadableStreamFromStreamReadable
newReadableWritablePairFromDuplex newStreamDuplexFromReadableWritablePair
newStreamReadableFromReadableStream newStreamWritableFromWritableStream
newWritableStreamFromStreamBase newWritableStreamFromStreamWritable next nextAsync
nextSyncWithAsyncValues nextSyncWithSyncValues nop normalizeEncoding nread obj objectMode
onAbort onCatch onConstruct onConstructed onData onDestroy onDrain onEofChunk onError onFinish
onWriteComplete once onclose onclosed ondata ondone ondrain onend onerror onfinish
onfinishCallbacks onfinished onlegacyfinish onreadable onrequest onresolve onunpipe onwrite
onwriteError op openReadFs openWriteFs operator options opts orgEmit orgStreams originalCallback
originalDestroy other otherSide outerSignal path pathIsString pathIsUint8Array pause paused pipe
pipeOnDrain pipeOnDrainFunctionResult pipeline pipelineImpl pl popCallback pos prefinish prefix
prependListener promise promiseKeys promiseReturningOperators promises promisify prop
propertiesValues pt pump pumpToNode pumpToWeb queue queueMicrotask r rState readable
readableAddChunkPushByteMode readableAddChunkPushObjectMode readableAddChunkUnshiftByteMode
readableAddChunkUnshiftObjectMode readableAddChunkUnshiftValue readableClosed readableFinished
readableHighWaterMark readableOptions readableStream reader reading reason received reduce regex
removeEventListener req res resetBuffer resolve resolverFn resource result resume resume_ ret
retLen returnValue s setDefaultEncoding setDefaultHighWaterMark setOwnProperty side0 side1
signal signalOpt size slowCases some source src start state str strategy stream streamBaseState
streamKeys streamReturningOperators streamToAsyncIterator suffix sync tail take target then
throwOnArray throwOnFunction throwOnNullable toArray toIntegerOrInfinity toPathIfFileURL toRead
true type typeofValue types undestroy unpipe unpipeInfo unused updateReadableListening util
utils uvBinding uvErrmapGet uvUnmappedError uvmsg val validateAbortSignal validateBoolean
validateFunction validateInt32 validateInteger validateObject validateOneOf validatePath
validateString validateThisInternalField validateUint32 value values w wState wait warned
wasCanceled webStreamsAdapters willEmitClose wrap wrappedFn writable writableClosed
writableFinished writableOptions writableStream write writeAll writeOrBuffer writer writevAll
writing zlib`
  .split(/\s+/)
  .filter((n) => n !== '');
let set = 0;
for (const n of names)
  if (!(n in globalThis)) {
    Object.defineProperty(globalThis, n, {
      get() {
        throw new Error(`read ${n}`);
      },
      set() {
        throw new Error(`wrote ${n}`);
      },
      configurable: true,
    });
    set++;
  }
const stream = require('node:stream');
const sp = require('node:stream/promises');
const { Readable, Writable, Transform, Duplex, PassThrough, finished, addAbortSignal } = stream;
const e2s = (e) => (e ? `${e.name}|${e.code}|${e.message}` : String(e));
(async () => {
  const out = [];
  await sp.pipeline(
    Readable.from(['a', 'b']),
    async function* (source) {
      for await (const c of source) yield `${c}!`;
    },
    new Transform({ transform: (c, _e, cb) => cb(null, `${c}`.toUpperCase()) }),
    new Writable({
      write(c, _e, cb) {
        out.push(String(c));
        cb();
      },
    }),
  );
  console.log('pipeline', out.join());
  console.log(
    'map',
    await Readable.from([1, 2, 3])
      .filter((x) => x > 1)
      .map((x) => x * 2)
      .toArray(),
  );
  console.log(
    'compose',
    await Readable.from(['x']).compose(new PassThrough()).toArray().then(String),
  );
  console.log('from', await Duplex.from(Promise.resolve('v')).toArray().then(String));
  const ac = new AbortController();
  const r = addAbortSignal(ac.signal, new Readable({ read() {} }));
  const closed = new Promise((done) => finished(r, (e) => done(e2s(e))));
  ac.abort();
  console.log('abort', await closed);
  for (const bad of [
    () => new Readable({ highWaterMark: 'x' }),
    () => new Writable().write(5),
    () => finished(5),
  ])
    try {
      bad();
    } catch (e) {
      console.log('threw', e2s(e));
    }
  console.log('collisions', set > 500);
})();
