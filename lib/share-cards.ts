import { FREE_MATCHES_PER_WINDOW, FREE_WINDOW_DAYS } from './packs';
import { INDEXED_WALLETS_PLUS } from './public-figures';

type Card = {
  topic: string;
  lead: string;
  emphasis: string;
  description: string;
  facts: [string | number, string, 'confirmed'?][];
};

// Text and alternative text share one source. Keep the dated study separate
// from rolling product figures. Its sample is frozen in public/research.
export const cards = {
  home: {
    topic: 'Wallet lookup',
    lead: 'Find profiles by',
    emphasis: 'wallet',
    description:
      'Look up X and Farcaster accounts. See which links the owner published and which are correlated.',
    facts: [
      [INDEXED_WALLETS_PLUS, 'wallets indexed'],
      ['CSV', 'upload and export'],
      [FREE_MATCHES_PER_WINDOW, 'free matches', 'confirmed'],
    ],
  },
  finder: {
    topic: 'Wallet finder',
    lead: 'Find an',
    emphasis: 'X handle',
    description:
      'Check one EVM wallet for a linked X or Farcaster account and see the evidence behind it.',
    facts: [
      [1, 'wallet at a time'],
      [2, 'social networks'],
      ['Free', 'no sign-in required', 'confirmed'],
    ],
  },
  claim: {
    topic: 'Owner claims',
    lead: 'Link your wallet to',
    emphasis: 'X',
    description:
      'Choose whether to publish your wallet and X handle in Walletlink’s commercial index.',
    facts: [
      ['EVM', 'sign a wallet message'],
      ['X', 'confirm your handle'],
      ['Optional', 'withdraw at any time'],
    ],
  },
  check: {
    topic: 'Handle checker',
    lead: 'Check an',
    emphasis: 'X handle',
    description:
      'See the last known status and when it was checked. Even an active handle can change hands.',
    facts: [
      ['Active', 'at last check'],
      ['Unavailable', 'at last check'],
      ['Unknown', 'no status yet'],
    ],
  },
  api: {
    topic: 'Bulk lookup API',
    lead: 'Estimate',
    emphasis: 'batch cost',
    description:
      'Check X and Farcaster coverage before you spend a match. Try the sample CSV.',
    facts: [
      [12, 'sample rows'],
      [10, 'distinct wallets'],
      [0, 'credits to estimate', 'confirmed'],
    ],
  },
  mcp: {
    topic: 'MCP server',
    lead: 'Connect your',
    emphasis: 'AI agent',
    description:
      'Ask your agent to estimate a wallet list before fetching X or Farcaster profiles.',
    facts: [
      [1, 'MCP endpoint'],
      ['OAuth', 'or an API key'],
      [0, 'credits to estimate', 'confirmed'],
    ],
  },
  pricing: {
    topic: 'Pricing',
    lead: 'Pay per',
    emphasis: 'match',
    description:
      'A wallet with X, Farcaster or both counts once per lookup. Misses cost nothing.',
    facts: [
      [FREE_MATCHES_PER_WINDOW, 'free matches'],
      [FREE_WINDOW_DAYS + ' days', 'rolling window'],
      [0, 'credits per miss', 'confirmed'],
    ],
  },
  'base-2026-12-21': {
    topic: 'Base · December 21, 2026',
    lead: 'How',
    emphasis: 'collection mix matters',
    description: 'Share of holder records linked to X or Farcaster.',
    facts: [
      ['100,517', 'records across all eight'],
      ['38.3%', 'all eight collections', 'confirmed'],
      ['26.0%', 'excluding the Farcaster collection', 'confirmed'],
    ],
  },
} satisfies Record<string, Card>;

export type ShareCard = keyof typeof cards;
export const shareSize = { width: 1200, height: 630 };

export function shareImage(key: ShareCard) {
  const { lead, emphasis, description, facts } = cards[key];
  const labels = facts.map(([value, label]) => value + ' ' + label);
  return {
    url: key === 'home' ? '/opengraph-image' : '/share/' + key + '.png',
    ...shareSize,
    alt: [cards[key].topic, lead + ' ' + emphasis, description, ...labels].join(
      ' · '
    ),
  };
}
