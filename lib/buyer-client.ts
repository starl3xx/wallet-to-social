/**
 * Which software sent an onchain purchase, and from where.
 *
 * ## Why this exists
 *
 * The first three x402 sales (2026-12-09 and 2026-12-11) were traced on
 * 2026-12-24, and the trace ended at our own door. The chain showed where
 * each payer's USDC came from; nothing we held said which client had sent
 * the purchase or which directory had listed us. One of the two buyers paid
 * 3,788 other x402 services the same way and never used its key, and a
 * crawler's test purchase and a real agent's first purchase look identical in
 * `credit_lots`. The request carried the answer in two headers, and the route
 * read neither.
 *
 * ## What is kept, and what is deliberately thrown away
 *
 * - **The user agent**, as the client names itself, with every email address
 *   and wallet address in it masked (`redact`, lib/redact.ts). Bot user agents
 *   routinely carry a contact address (`+mailto:...`), and the privacy page
 *   promises that what our code writes masks both. Non-printable characters
 *   are removed, so the value cannot forge a second line in the log the
 *   challenge writes. Capped at USER_AGENT_MAX_LENGTH, so it cannot become a
 *   place to store text.
 * - **The referrer's domain** and nothing else, through `referrerHost`
 *   (lib/first-touch.ts). The rule is the one the first-touch capture keeps
 *   and the privacy page states: a full referring address carries other
 *   people's search terms and session tokens, so the path, query, fragment
 *   and credentials are discarded before anything reads them. Null for none,
 *   for one that does not parse, and for our own pages.
 *
 * A header that is absent is recorded as null, not omitted. A sale booked
 * before this existed has no `userAgent` key at all, so "the client sent
 * none" and "we were not measuring" stay distinguishable, the same
 * distinction `(untagged)` keeps from `direct` in the acquisition report.
 *
 * Pure: it takes the headers rather than the request, so the invariants can
 * run it without a server.
 */
import { referrerHost } from '@/lib/first-touch';
import { redact } from '@/lib/redact';
import { PRODUCTION_URL } from '@/lib/site-url';

/** Long enough for any real client string; short enough to hold no essay. */
export const USER_AGENT_MAX_LENGTH = 200;

const SELF_HOST = new URL(PRODUCTION_URL).hostname;

export interface BuyerClient {
  /** The User-Agent header, masked and capped, or null when none was sent. */
  userAgent: string | null;
  /** The referring domain, lowercased, no `www.`, or null. */
  referrer: string | null;
}

/**
 * A user agent reduced to something safe to store and print.
 *
 * Masked before it is cut, so a cap that lands inside an email address cannot
 * leave a fragment the mask no longer recognises.
 */
export function safeUserAgent(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const printable = raw
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleaned = redact(printable).slice(0, USER_AGENT_MAX_LENGTH).trim();
  return cleaned.length > 0 ? cleaned : null;
}

/** The client behind a purchase request, from its headers. */
export function buyerClientFrom(headers: Headers): BuyerClient {
  return {
    userAgent: safeUserAgent(headers.get('user-agent')),
    referrer: referrerHost(headers.get('referer'), SELF_HOST),
  };
}
