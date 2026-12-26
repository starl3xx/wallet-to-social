import { id } from 'ethers';

// Private feasibility check, only on ordinary incremental runs. Discard the
// node sets at the end of each invocation. No values, addresses or per-node
// results belong in the event, and no survey key may trigger resolution.
const STOP = Date.parse('2027-01-24T00:00:00Z');
const MAX_NODES = 5_000;
const TWITTER = id('com.twitter');
const X = id('com.x');
const FARCASTER = id('xyz.farcaster');

export type NameLog = { topics: string[]; blockNumber: string };
type ReadPage = (keys: string[]) => Promise<NameLog[]>;

export function dailyCoverage(chain: 'base' | 'ens', now = Date.now()) {
  return now < STOP ? new NameRecordCoverage(chain) : undefined;
}

export class NameRecordCoverage {
  private readonly twitter = new Set<string>();
  private readonly x = new Set<string>();
  private readonly farcaster = new Set<string>();
  private skipped?: 'busy' | 'unavailable';

  constructor(private readonly chain: 'base' | 'ens') {}

  async read(primary: string[], readPage: ReadPage) {
    const ordinary = async () =>
      (await readPage(primary)).filter(({ topics }) =>
        primary.includes(topics[2].toLowerCase())
      );
    if (this.skipped) return ordinary();
    const extra = this.chain === 'base' ? [X, FARCASTER] : [X];
    try {
      const logs = await readPage([...primary, ...extra]);
      // If a wider filter risks reaching a response cap, discard it and
      // re-read this exact page with the original filter before advancing.
      if (logs.length >= MAX_NODES) {
        this.skipped = 'busy';
      } else {
        for (const { topics } of logs) {
          const node = topics[1]?.toLowerCase();
          const key = topics[2]?.toLowerCase();
          if (!node || !key) throw new Error('Missing indexed topic');
          if (key === TWITTER) this.twitter.add(node);
          if (key === X) this.x.add(node);
          if (key === FARCASTER) this.farcaster.add(node);
        }
        if (this.twitter.size + this.x.size + this.farcaster.size > MAX_NODES)
          this.skipped = 'busy';
        return logs.filter(({ topics }) =>
          primary.includes(topics[2].toLowerCase())
        );
      }
    } catch {
      this.skipped = 'unavailable';
    }
    // Only one fallback per run. Any error on the ordinary request still
    // reaches the caller's existing window reduction and checkpoint logic.
    return ordinary();
  }

  summary() {
    if (this.skipped) return { skipped: this.skipped };
    return {
      twitterNodes: this.twitter.size,
      xNodes: this.x.size,
      xWithoutTwitter: [...this.x].filter((node) => !this.twitter.has(node))
        .length,
      ...(this.chain === 'base' && {
        farcasterNodes: this.farcaster.size,
        farcasterWithoutX: [...this.farcaster].filter(
          (node) => !this.twitter.has(node) && !this.x.has(node)
        ).length,
      }),
    };
  }
}
