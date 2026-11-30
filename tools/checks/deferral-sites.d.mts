export interface DeferralSite {
  readonly file: string;
  readonly site: string;
  readonly node: string;
  readonly gates: number;
  readonly cells?: Readonly<Record<string, string>>;
  readonly family?: 'stream';
  readonly unreachable?: string;
}
export const SITES: readonly DeferralSite[];
