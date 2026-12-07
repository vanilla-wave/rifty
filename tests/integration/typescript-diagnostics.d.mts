import type ts from 'typescript';

export interface TypeCheckSpec {
  readonly rootNames: readonly string[];
  readonly options: ts.CompilerOptions;
  /** Absolute path → source text served instead of the file on disk. */
  readonly sources?: Readonly<Record<string, string>>;
}

export interface TypeCheckDiagnostic {
  readonly code: number;
  readonly file?: string;
  readonly message: string;
}

export function typeCheckInChild(spec: TypeCheckSpec): Promise<TypeCheckDiagnostic[]>;
export function killTypeChecks(): void;
