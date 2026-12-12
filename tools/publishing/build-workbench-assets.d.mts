export interface WorkbenchWorkerGraphOptions {
  readonly outdir: string;
  readonly extraEntries?: Readonly<Record<string, string>>;
  readonly includeNoCoiToolchain?: boolean;
  readonly entryNames?: string;
  readonly chunkNames?: string;
  readonly minify?: boolean;
  readonly sourcemap?: boolean;
  readonly footer?: string;
}

export interface WorkbenchWorkerOutputFile {
  readonly path: string;
  readonly contents: Uint8Array;
}

export interface WorkbenchWorkerGraphResult {
  readonly workerResult: {
    readonly outputFiles: readonly WorkbenchWorkerOutputFile[];
  };
  readonly entryOutputs: Readonly<Record<string, string>>;
  readonly wasmSources: Readonly<Record<'quickjs.wasm' | 'sql-wasm.wasm', string>>;
}

export function buildWorkbenchWorkerGraph(
  options: WorkbenchWorkerGraphOptions,
): Promise<WorkbenchWorkerGraphResult>;
