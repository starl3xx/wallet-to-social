/**
 * The width of the next `eth_getLogs` range, in blocks, for a scan that pages.
 *
 * Every harvester here widens over quiet blocks and halves when the provider
 * refuses. What each one forgot is the refusal: it widened again on the next
 * quiet page, was refused again, and paid a failed request on every step.
 * That cost nothing while the provider allowed wide ranges. From 2027-02-01 it
 * caps a range at 10,000 blocks, and every second request of every scan would
 * have been a refusal (STA-79).
 *
 * So a refusal sets a ceiling for the rest of the scan. The ceiling never goes
 * below `CAPPED_RANGE`, which every provider we use accepts, so one dropped
 * connection cannot leave a scan crawling at the minimum.
 */
export const CAPPED_RANGE = 10_000;

export class LogWindow {
  private ceiling: number;
  private width: number;

  constructor(
    start: number,
    private readonly min: number,
    max: number
  ) {
    this.width = start;
    this.ceiling = max;
  }

  /** The last block of a range starting at `from`, inclusive. */
  upper(from: number, end: number): number {
    return Math.min(from + this.width - 1, end);
  }

  /** The provider answered and the range was quiet. */
  widen(): void {
    this.width = Math.min(this.width * 2, this.ceiling);
  }

  /** The provider answered and the range was busy: narrow before it refuses. */
  narrow(): void {
    this.width = Math.max(Math.floor(this.width / 2), this.min);
  }

  /** The provider refused. False when there is nothing narrower to try. */
  refused(): boolean {
    if (this.width <= this.min) return false;
    this.narrow();
    this.ceiling = Math.min(this.ceiling, Math.max(this.width, CAPPED_RANGE));
    return true;
  }
}
