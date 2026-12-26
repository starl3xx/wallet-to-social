'use client';

import { useState } from 'react';
import { Copy } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { PRODUCTION_URL } from '@/lib/site-url';

// A return visit from X can have callback parameters. Never copy the current
// URL, any of the signed-in owner's claims or the referring collection.
const invitation =
  'Want people to find your X handle from your wallet? Linking them is optional. ' +
  'Walletlink customers can look up the pair through its paid API or download it in a CSV. ' +
  'You can withdraw with the same Walletlink account and wallet. ' +
  `Learn more or opt in at ${PRODUCTION_URL}/claim`;

export function ClaimInvitation() {
  const [status, setStatus] = useState<
    'idle' | 'copying' | 'copied' | 'failed'
  >('idle');

  async function copy() {
    setStatus('copying');
    try {
      await navigator.clipboard.writeText(invitation);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <section
      id="community"
      aria-labelledby="community-title"
      className="mt-12 scroll-mt-8"
    >
      <h2
        id="community-title"
        className="text-2xl font-light tracking-[var(--tracking-title)]"
      >
        Invite your community
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Share this message in your community channel. Each member decides
        whether to participate. Walletlink sends nothing.
      </p>
      <blockquote className="mt-4 select-all rounded-lg border border-border bg-card p-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
        {invitation}
      </blockquote>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="soft"
          onClick={copy}
          disabled={status === 'copying'}
        >
          <Copy aria-hidden />
          Copy invitation
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {status === 'copied' && 'Invitation copied.'}
          {status === 'failed' &&
            'Select the message above and copy it manually.'}
        </span>
      </div>
    </section>
  );
}
