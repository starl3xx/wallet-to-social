import type { SupportedChain } from '../lib/chains';

/**
 * The collections the published match rates are measured on.
 *
 * Written down because a rate measured on an unrecorded sample cannot be
 * measured again. The per-chain table of 2026-08-17 came from whatever ranked
 * highest that day, and its Base contracts were never recorded, so when the
 * figures check asked for a new measurement 126 days later there was nothing to
 * compare it with. Today's highest-ranked Ethereum collections gave 8.5% and
 * August's gave 17.9% on the same day, so an unrecorded change of sample can
 * move a published rate further than any change in the index.
 *
 * Re-measure this list. Add to it if you need to; do not swap entries out, or
 * the next figure and the last one describe different populations.
 */
export interface BenchmarkCollection {
  chain: SupportedChain;
  address: string;
  name: string;
}

/** On record since 2026-08-13. The pipeline sample draws from these 18. */
export const SAMPLE_COLLECTIONS: BenchmarkCollection[] = [
  {
    chain: 'ethereum',
    address: '0x160629982602c135a92775e33771938d02dd79a5',
    name: 'Fuego',
  },
  {
    chain: 'ethereum',
    address: '0x201ed6c53fe2ab2eaa7550a3cff0c06bf410781c',
    name: 'ROCKATERAL',
  },
  {
    chain: 'ethereum',
    address: '0xa9cadbc8364cd1dd6c6c9f4172ab80d09b5c1ca3',
    name: 'Unusual Society',
  },
  {
    chain: 'ethereum',
    address: '0x38793a3fdfd098e820ddf59706280681354341fc',
    name: 'BRAINROT',
  },
  {
    chain: 'ethereum',
    address: '0x160960fe96d3d61d606c4ce5d39d0bb63758303a',
    name: 'Rilato',
  },
  {
    chain: 'ethereum',
    address: '0xe21ebcd28d37a67757b9bc7b290f4c4928a430b1',
    name: 'The Saudis',
  },
  {
    chain: 'ethereum',
    address: '0xed346cef754407662144336fd2835d3600168d1f',
    name: 'Compas',
  },
  {
    chain: 'ethereum',
    address: '0x155ae5eec7bf1dc2dbee07ef0577fa74e8d8ecb8',
    name: 'Rock Bottom',
  },
  {
    chain: 'ethereum',
    address: '0xb8ea78fcacef50d41375e44e6814ebba36bb33c4',
    name: 'Good Vibes Club',
  },
  {
    chain: 'robinhood',
    address: '0xd6577124f96394faee65afd2408f2ffa88445f63',
    name: 'Spritehood Wisp',
  },
  {
    chain: 'robinhood',
    address: '0x93facfffc40edd42898aa74a1f2ba8ff28662799',
    name: 'fuwa',
  },
  {
    chain: 'robinhood',
    address: '0xf08c65564eb07d880021105489552080b08e4319',
    name: 'Robinhood Punks',
  },
  {
    chain: 'robinhood',
    address: '0xb92a3a91849ebff6ed2ecc4a8a79c62a5106c7aa',
    name: 'RoboBrokers',
  },
  {
    chain: 'robinhood',
    address: '0x14924807ff03f410f0965a25d66bf44e1e926841',
    name: 'H00dle',
  },
  {
    chain: 'robinhood',
    address: '0xe3b34c4bb0f12c82143745eee6a6cf4e3154b1fa',
    name: 'CASHCAT',
  },
  {
    chain: 'robinhood',
    address: '0x0130adfd81393dcb5f510469635413bae1cd6402',
    name: 'Script Kiddies',
  },
  {
    chain: 'robinhood',
    address: '0xc06a2fa2dc084017e5c06a1ed0941042ab363784',
    name: 'Hoodrats',
  },
  {
    chain: 'robinhood',
    address: '0x57069d845701b50f41327362c1c23789043f8dec',
    name: 'PitBoys',
  },
];

/** The highest-ranked collections on each chain on 2026-12-21. */
const TOP_COLLECTIONS: BenchmarkCollection[] = [
  {
    chain: 'base',
    address: '0xba5e05cb26b78eda3a2f8e3b3814726305dcac83',
    name: 'BasePaint',
  },
  {
    chain: 'base',
    address: '0x07152bfde079b5319e5308c43fb1dbc9c76cb4f9',
    name: 'Chonks',
  },
  {
    chain: 'base',
    address: '0x1649cd37f4748807b4882fc48765ba0b2affa94a',
    name: 'Loopers',
  },
  {
    chain: 'base',
    address: '0x699727f9e01a822efdcf7333073f0461e5914b4e',
    name: 'The Warplets',
  },
  {
    chain: 'base',
    address: '0x41dc69132cce31fcbf6755c84538ca268520246f',
    name: 'DX Terminal',
  },
  {
    chain: 'base',
    address: '0xc9376fc32bfdbdb039cc86542f0974d61d127a2a',
    name: 'DYLI',
  },
  {
    chain: 'base',
    address: '0x1ffd5353ae2f29758b811fa9f9146c1f59e6e9e7',
    name: 'Collector Crypt - Base',
  },
  {
    chain: 'base',
    address: '0x6bb33db533dcc47d26570408559228d180bcd67c',
    name: 'Book Games by VeeFriends',
  },
  {
    chain: 'ethereum',
    address: '0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d',
    name: 'Bored Ape Yacht Club',
  },
  {
    chain: 'ethereum',
    address: '0xbd3531da5cf5857e7cfaa92426877b022e612cf8',
    name: 'Pudgy Penguins',
  },
  {
    chain: 'ethereum',
    address: '0xed5af388653567af2f388e6224dc7c4b3241c544',
    name: 'Azuki',
  },
  {
    chain: 'ethereum',
    address: '0x5af0d9827e0c53e4799bb226655a1de152a425a5',
    name: 'Milady Maker',
  },
  {
    chain: 'ethereum',
    address: '0x8a90cab2b38dba80c64b7734e58ee1db38b8992e',
    name: 'Doodles',
  },
  {
    chain: 'ethereum',
    address: '0x60e4d786628fea6478f785a6d7e704777c86a7c6',
    name: 'Mutant Ape Yacht Club',
  },
  {
    chain: 'ethereum',
    address: '0x79fcdef22feed20eddacbb2587640e45491b757f',
    name: 'mfers',
  },
  {
    chain: 'ethereum',
    address: '0x23581767a106ae21c074b2276d25e5c3e136a68b',
    name: 'Moonbirds',
  },
  {
    chain: 'ethereum',
    address: '0xd774557b647330c91bf44cfeab205095f7e6c367',
    name: 'Nakamigos',
  },
  {
    chain: 'robinhood',
    address: '0x08a72b0ad0ab7ffd1599d4b5a1b6373126ad0f68',
    name: 'Enter The Anime',
  },
  {
    chain: 'robinhood',
    address: '0x505a22ffed8d37ebe580ffd98d2cdb0021189146',
    name: 'CCFF00',
  },
  {
    chain: 'robinhood',
    address: '0x09d540a877a1bd07e4808e54e9de33e634cd5119',
    name: 'PERPs',
  },
  {
    chain: 'robinhood',
    address: '0x9224ab1dac093a8062119457c94a6c439e595a4c',
    name: 'Companions by WFit',
  },
  {
    chain: 'robinhood',
    address: '0xe6f39752438d607390b339cdb609144acea6d6db',
    name: 'Broker Punks',
  },
  {
    chain: 'robinhood',
    address: '0xc21159f412c294ca2c38f2a9ecaaccf9d93ec929',
    name: 'Goat Street',
  },
  {
    chain: 'robinhood',
    address: '0x0d58589536f442da1c192c89232448c23d8b41bb',
    name: 'TMO: Initiates',
  },
  {
    chain: 'robinhood',
    address: '0xe423e4565ec9196f5b3e1319aa7175a82a00d858',
    name: 'QuoPull',
  },
  {
    chain: 'robinhood',
    address: '0x23708e501cbeaa92f45183197c673fdabf993484',
    name: 'Vaultlings',
  },
];

/** The per-chain table is measured on all of them. */
export const BENCHMARK_COLLECTIONS: BenchmarkCollection[] = [
  ...SAMPLE_COLLECTIONS,
  ...TOP_COLLECTIONS,
];
