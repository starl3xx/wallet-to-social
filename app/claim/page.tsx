/**
 * Claim the record we hold for an address you control.
 *
 * ## Readable without signing in, deliberately
 *
 * The page explains what we would write before it asks for anything. Somebody
 * arriving from a search result or a link in a row modal should be able to
 * read what this does, decide it is not for them, and leave without having
 * created an account. Putting the explanation behind a sign-in would make the
 * first thing we ask of a stranger an account, for a page whose whole subject
 * is what we already hold about them.
 *
 * ## The control comes first, and the explanation still comes before the ask
 *
 * The first version put three sections and about six hundred words above the
 * claim card, so the one thing the page is for sat below the fold on every
 * laptop. Keep commercial use, account access and withdrawal above the
 * control, with the details one click away underneath.
 *
 * Underneath, not elsewhere. The detail stays on this URL rather than moving
 * to a separate FAQ page, because a disclosure a person has to navigate away
 * to find is weaker ground if anybody ever disputes what they agreed to, and
 * two copies of the same copy drift apart.
 *
 * Keep the optional community invitation separate from the owner's actions.
 */
import type { Metadata } from 'next';
import { PageShell } from '@/components/ui/page-shell';
import { FOCUS_RING } from '@/components/ui/button';
import { Eyebrow } from '@/components/ui/eyebrow';
import { ClaimFlow } from '@/components/ClaimFlow';
import { ClaimInvitation } from '@/components/ClaimInvitation';
import { ClaimOutcome } from '@/components/ClaimOutcome';
import { shareImage } from '@/lib/share-cards';
import { PRODUCTION_URL } from '@/lib/site-url';
import { CURRENT_CONSENT } from '@/lib/attestation-consent';
import {
  ATTESTATION_GRANT_MATCHES,
  ATTESTATION_CUTOFF_HUMAN,
} from '@/lib/attestation';

const url = `${PRODUCTION_URL}/claim`;
const title = 'Link your wallet to your X account | Walletlink';
const description =
  'Choose whether to publish your EVM wallet and X handle in Walletlink’s commercial index. See what customers can download and how to withdraw a claim.';
const images = [shareImage('claim')];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url, images },
  twitter: { card: 'summary_large_image', title, description, images },
};

/**
 * One disclosure, closed by default.
 *
 * Native `details`, not a state hook: this page is a server component and the
 * browser has done open-and-close for years. It also means every answer is in
 * the HTML rather than behind a click for a crawler, which matters because
 * `/claim` is in the sitemap and these answers are the page's actual subject.
 */
function Detail({
  question,
  children,
}: {
  question: string;
  children: React.ReactNode;
}) {
  return (
    <details className="group border-b border-border py-4">
      {/* `list-none` plus the webkit marker rule removes the platform
          triangle, which is drawn differently in every browser and is the one
          element here that cannot be made to match the type scale. */}
      {/* `FOCUS_RING`, the shared one, because a keyboard lands here as
          readily as a pointer and every other disclosure on the site uses
          it. Without it this fell back to the base outline, which is the
          one the offset ring exists to replace.

          Not `components/HomeFaq.tsx` reused wholesale: that takes no
          props, carries the homepage entries and emits its own FAQPage
          structured data, so using it here would publish this page's
          disclosures as the homepage's questions. The shape is shared;
          the content and the schema are not. */}
      <summary
        className={`flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium transition-control [&::-webkit-details-marker]:hidden ${FOCUS_RING}`}
      >
        {question}
        {/* Rotates rather than swapping glyphs, so open and closed read as one
            control in two states rather than two controls. */}
        <span
          aria-hidden
          className="transition-control flex-none text-muted-foreground group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted-foreground">
        {children}
      </div>
    </details>
  );
}

export default function ClaimPage() {
  return (
    <PageShell>
      <div className="mx-auto max-w-[68ch] py-12">
        {/* Above everything, because somebody arriving from x.com is here
            for one answer and should not have to find it. */}
        <ClaimOutcome />

        <Eyebrow className="text-muted-foreground">Claim your address</Eyebrow>
        <h1 className="mt-3 text-4xl font-extralight leading-[1.02] tracking-[var(--tracking-display)]">
          Link your wallet to X
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          You can publish or confirm your X handle for an EVM wallet you
          control. The pair goes into{' '}
          <strong className="font-medium text-foreground">
            an index we sell
          </strong>
          . Customers can see it in lookups, retrieve it through the paid API
          and download it in a CSV.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          We read your handle and account ID once and discard the token. We keep
          no access to your X account. You can withdraw here with the same
          Walletlink account and wallet. We can’t recall copies customers
          already downloaded.
        </p>

        <div className="mt-8">
          <ClaimFlow consentVersion={CURRENT_CONSENT.id} />
        </div>

        <section className="mt-12">
          <h2 className="text-2xl font-light tracking-[var(--tracking-title)]">
            How claims work
          </h2>
          <div className="mt-4 border-t border-border">
            <Detail question="What does a claim change?">
              <p>
                If the address has no X handle in our index, a claim adds yours.
                If the handle matches, you confirm it as the owner. The numeric
                account ID lets us recognize the same X account after a rename.
              </p>
            </Detail>

            <Detail question="What if a different X handle is listed?">
              <p>
                We record the disagreement. A signature proves control of the
                wallet today, but keys can change hands. The existing handle
                stays in place while it still reaches someone.
              </p>
            </Detail>

            <Detail question="Can I remove my claim?">
              <p>
                Sign in to the same Walletlink account, choose “Withdraw
                instead” and sign with the same wallet. This removes the pair
                from our index and stops us collecting it again. You don’t need
                to sign in to X to withdraw.
              </p>
            </Detail>
            <Detail question="Can a claim earn matches?">
              <p>
                You may earn {ATTESTATION_GRANT_MATCHES} matches if we indexed
                your address before {ATTESTATION_CUTOFF_HUMAN} and your claim
                supplies a missing X account ID. The grant is limited to once
                per X account and depends on the remaining grant budget. We
                record the claim even if it earns no matches.
              </p>
            </Detail>

            <Detail question="What do you keep?">
              <p>
                We keep your wallet address, X handle and numeric account ID,
                signature and record of consent. Claiming gives us no permission
                to post, follow accounts or read your messages.
              </p>
            </Detail>
          </div>
        </section>
        <ClaimInvitation />
      </div>
    </PageShell>
  );
}
