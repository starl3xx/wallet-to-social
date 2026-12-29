'use client';

import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  useReducer,
} from 'react';
import { useCredits } from '@/lib/use-credits';
import { countResults } from '@/lib/result-counts';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ProgressBar } from '@/components/ProgressBar';
import { ResultsTable } from '@/components/ResultsTable';
import { ExportButton } from '@/components/ExportButton';
import {
  XListMenuItem,
  XListDialog,
  XListStatus,
} from '@/components/XListAction';
import { reachableHandlesInPriorityOrder } from '@/lib/reachable-handles';
import { ShareButtons } from '@/components/ShareButtons';
import { StatsCards } from '@/components/StatsCards';
import { NoMatchesFound } from '@/components/NoMatchesFound';

import { ReverseLookup, type ReverseMeta } from '@/components/ReverseLookup';
import {
  StarterCollections,
  type StarterRun,
} from '@/components/StarterCollections';
import { RecentWins } from '@/components/RecentWins';
import { PageShell } from '@/components/ui/page-shell';
import { BulkExample } from '@/components/BulkExample';
import { HomeFaq } from '@/components/HomeFaq';
import { IdentityHero } from '@/components/IdentityHero';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Figure } from '@/components/ui/figure';
import { RollingNumber } from '@/components/ui/rolling-number';
import { Card } from '@/components/ui/card';
import { OverflowMenu, MenuItem } from '@/components/ui/overflow-menu';
import { useAuth } from '@/components/AuthProvider';
import { FreeAccountLink } from '@/components/FreeAccountLink';
import { useUpgradeModal } from '@/components/UpgradeModalProvider';
import {
  INDEXED_WALLETS_PLUS,
  WALLETS_WITH_X,
  FARCASTER_WALLETS,
} from '@/lib/public-figures';
import { CACHE_TTL_DAYS } from '@/lib/cache-constants';

// Keep the API examples out of the initial upload bundle.
const BatchRequest = dynamic(
  () => import('@/components/BatchRequest').then((m) => m.BatchRequest),
  {
    loading: () => <p role="status">Preparing example…</p>,
  }
);
const AddAddressesModal = dynamic(() =>
  import('@/components/AddAddressesModal').then((m) => ({
    default: m.AddAddressesModal,
  }))
);
const ContractImportModal = dynamic(() =>
  import('@/components/ContractImportModal').then((m) => ({
    default: m.ContractImportModal,
  }))
);
import type { ImportedContract } from '@/components/ContractImportModal';
const AuthModal = dynamic(() =>
  import('@/components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const FarcasterDMModal = dynamic(() =>
  import('@/components/FarcasterDMModal').then((m) => ({
    default: m.FarcasterDMModal,
  }))
);
import { getUserId } from '@/lib/user-id';
import { Analytics, getSessionId } from '@/lib/client-analytics';
import { TIER_LIMITS, tierCanUseENS, type UserTier } from '@/lib/access';
import {
  FREE_MATCHES_PER_WINDOW,
  FREE_WINDOW_DAYS,
  expectedMatches,
} from '@/lib/packs';
import {
  SUPPORTED_CHAINS,
  CHAIN_LABELS,
  type SupportedChain,
} from '@/lib/chains';
import { parseContractDeepLink } from '@/lib/contract-deep-link';
import {
  parseStarterParam,
  STARTER_WALLET_CAP,
} from '@/lib/starter-collections';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import {
  SCAN_DEPTHS,
  scanDepthOptions,
  type ScanDepth,
} from '@/lib/scan-depth';
import {
  PencilSimple as Pencil,
  ArrowRight,
  Plus,
  Check,
  X,
  PaperPlaneTilt as Send,
  Warning as AlertTriangle,
  ArrowsClockwise as RefreshCw,
  Lightning,
  Binoculars,
  Swap,
  MagnifyingGlass,
  Lock,
} from '@phosphor-icons/react';
import { InlineError } from '@/components/ui/inline-error';
import { InputMethodPicker } from '@/components/InputMethodPicker';
import type { ParseResult } from '@/lib/csv-parser';
import {
  canNotify,
  requestPermission,
  sendNotification,
  getPermissionStatus,
} from '@/lib/notifications';
import type { WalletSocialResult, LookupProgress } from '@/lib/types';
import { asSourceList } from '@/lib/api-sources';
import {
  isLookupForm,
  lookupView,
  scheduleStarterLink,
} from '@/lib/lookup-view';

/**
 * Drop `lookup=` from the URL.
 *
 * The deep link deliberately does not clear this on read, because the
 * parameter is the address of what is on screen rather than a payload that
 * must not replay. This is the other half of that bargain: it has to stop
 * naming a lookup the moment the screen stops showing one.
 *
 * Left behind it survives a reset and a new run, and the next refresh is then
 * worse than not having the feature at all: the mount restore bails on
 * `lookup=` by design, so instead of recovering the job in progress the page
 * reopens the lookup the person had already moved on from.
 *
 * `replaceState`, not `pushState`: leaving a saved lookup is not a place in
 * history to go back to.
 */
function forgetLookupParam(): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('lookup')) return;
  params.delete('lookup');
  const rest = params.toString();
  window.history.replaceState(
    {},
    '',
    window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash
  );
}

export default function Home() {
  const [{ screen, form }, setState] = useReducer(lookupView, {
    screen: 'upload',
    form: '',
  });
  const state = form ? 'upload' : screen;
  const [wallets, setWallets] = useState<string[]>([]);
  const [showApiExample, setShowApiExample] = useState(false);
  const [originalData, setOriginalData] = useState<
    Record<string, Record<string, string>>
  >({});
  const [extraColumns, setExtraColumns] = useState<string[]>([]);
  const [results, setResults] = useState<WalletSocialResult[]>([]);
  const [progress, setProgress] = useState<LookupProgress>({
    total: 0,
    processed: 0,
    twitterFound: 0,
    farcasterFound: 0,
    status: 'idle',
  });
  const [error, setError] = useState<string | null>(null);
  const [cacheHits, setCacheHits] = useState(0);
  const [saveToHistory, setSaveToHistory] = useState(true);
  /**
   * Deep is the default, and it is the one the product is sold on: onchain ENS
   * records are the only source where the wallet's owner published the handle
   * themselves, so they are what makes a row attested rather than inferred.
   * Fast is there for the person who wants an answer now and already knows most
   * of their list is in the index.
   */
  const [scanDepth, setScanDepth] = useState<ScanDepth>('deep');
  const [lookupName, setLookupName] = useState('');
  const [notifyOnComplete, setNotifyOnComplete] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('notifyOnComplete') === 'true';
  });
  const [startTime, setStartTime] = useState<number | null>(null);
  const [jobId, setJobIdState] = useState<string | null>(null);

  /**
   * The match gate, client side. Locked rows arrive marked by the server
   * (`locked: true`, billable identities already stripped), so the count is
   * derived rather than plumbed through every path that can set results:
   * live polls, resumes, merges and history loads all agree by construction.
   * `unlockJobId` is the job the unlock endpoint needs; it survives the
   * post-completion `setJobId(null)` and rides along on a history load.
   */
  const [unlockJobId, setUnlockJobId] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Live index size for the header stat strip.
  // The constant is the fallback when the live stats fetch fails. It is the
  // same figure, kept in lib/public-figures.ts so static copy agrees with it.
  const [indexedWallets, setIndexedWallets] = useState<string | null>(null);
  const [linkedWallets, setLinkedWallets] = useState<{
    x: string;
    farcaster: string;
  } | null>(null);
  const [newWallets, setNewWallets] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/public-stats')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data.total_wallets !== 'number')
          return;
        // Only trust index-scale numbers; dev/empty databases keep the fallback
        if (data.total_wallets >= 1_000_000) {
          const compact = new Intl.NumberFormat('en-US', {
            notation: 'compact',
            maximumFractionDigits: 2,
          });
          setIndexedWallets(compact.format(data.total_wallets));
          if (
            Number.isInteger(data.twitter) &&
            data.twitter >= 0 &&
            Number.isInteger(data.farcaster) &&
            data.farcaster >= 0
          )
            setLinkedWallets({
              x: compact.format(data.twitter),
              farcaster: compact.format(data.farcaster),
            });
          if (Number.isInteger(data.new_wallets_7d) && data.new_wallets_7d >= 0)
            setNewWallets(data.new_wallets_7d);
        }
      })
      .catch(() => {
        // Keep the static fallback
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // User access state from AuthProvider
  const { user, isLoading: authLoading } = useAuth();

  /**
   * Whether "Save this lookup" can actually do what it says.
   *
   * It could not, signed out, and the failure was silent in both directions.
   * The box is checked by default; the job wrote a `lookup_history` row keyed
   * to the anonymous browser uuid; and `/api/history` answers 401 without a
   * session and filters by the session's user id when it has one, so nothing
   * could ever read that row back. There is no path that adopts it on
   * sign-up either.
   *
   * The second half is the one that cost people work. The `beforeunload`
   * guard below stays quiet when a forward lookup is saved, which is right,
   * so a checked box that saved nothing also switched OFF the warning that
   * would have said "export this before you leave". A signed-out visitor ran
   * a lookup, was told it was kept, was not warned, closed the tab, and had
   * nothing.
   *
   * Signed out, the box is gone entirely rather than unchecked: an unchecked
   * box invites you to check it, and checking it would still do nothing. What
   * replaces it says results are not kept and offers the account that would
   * keep them, which is the truth and is also the one moment in the product
   * where an account is obviously worth having.
   */
  const canSaveHistory = Boolean(user);

  /**
   * Whether the run currently on screen was actually submitted as saved.
   *
   * Recorded at submit time from the value that was sent, never recomputed
   * from the current auth state, and that distinction is the whole point.
   * `canSaveHistory` answers "could we save right now"; the unload guard has
   * to answer "did we save this one", and those come apart in two real ways:
   *
   * - `/?collection=…` submits on mount, while `useAuth` is still loading and
   *   `user` is null. A signed-in visitor arriving on such a link sent
   *   `saveToHistory: false`, so nothing was stored; a moment later auth
   *   resolved, `canSaveHistory` flipped true, and the guard went quiet over
   *   a result that was never saved.
   * - Signing in after a signed-out run does the same thing to the run that
   *   is already on screen.
   *
   * Both cases removed the warning in precisely the situation it exists for,
   * which is worse than not having added it.
   */
  const [savedThisRun, setSavedThisRun] = useState(false);
  const userTier: UserTier = user?.tier || 'free';

  /**
   * Entitlement, which `userTier` can no longer answer.
   *
   * A pack purchase does not change `users.tier`, so every gate written as
   * `userTier === 'pro' || userTier === 'unlimited'` refused a paying customer
   * the features they had just been sold. See lib/use-credits.ts.
   */
  const credits = useCredits(!!user);
  const entitled = credits.entitled;
  const isWhitelisted = user?.isWhitelisted || false;
  const userEmail = user?.email || null;
  const upgradeModal = useUpgradeModal();

  /**
   * The per-lookup ceiling the server will apply, mirrored here so the person
   * hears about a too-large file before the upload rather than from a 403
   * after it. The rule is the one in app/api/jobs/route.ts, in the same order:
   *
   * - A legacy tier keeps the cap it was sold (TIER_LIMITS), and the whitelist
   *   has none. Neither is metered, so credits say nothing about them.
   * - A pack holder has no per-lookup cap; a submission may be at most ten
   *   times the remaining matches, which is an anti-enumeration guard rather
   *   than a quota. `/api/credits` reports that number as `maxWallets`.
   * - The free allowance keeps the demo's 500-wallet cap, and cannot submit
   *   more than its remaining matches cover either.
   * - An anonymous caller has no ledger, so the demo cap alone applies.
   *
   * Null means "do not block here". The balance is still loading for a
   * signed-in account, and a wrong block is worse than a late one, because the
   * server checks the same rule on submit anyway.
   */
  const walletLimit: number | null = (() => {
    if (!user) return TIER_LIMITS.free;
    if (credits.loading) return null;
    if (credits.unmetered) {
      return isWhitelisted ? Number.POSITIVE_INFINITY : TIER_LIMITS[userTier];
    }
    if (!credits.onFreeAllowance) return credits.maxWallets;
    return Math.min(TIER_LIMITS.free, credits.maxWallets ?? TIER_LIMITS.free);
  })();
  const overWalletLimit = walletLimit !== null && wallets.length > walletLimit;

  /**
   * What this list is likely to cost, against what is held.
   *
   * Separate from `overWalletLimit`, which is the enumeration bound and a
   * refusal. This one is a warning about money and never blocks: a wallet
   * count inside the ceiling can still resolve past the balance, and until
   * the submit path learned that, the two numbers were on screen together in
   * different units with nothing comparing them.
   *
   * Unmetered and free-allowance accounts are excluded: the first is not
   * metered at all, and the second is already told about locked rows by the
   * results banner in terms that fit it.
   */
  const likelyMatches = expectedMatches(wallets.length);
  const overBalance =
    !credits.loading &&
    !credits.unmetered &&
    !credits.onFreeAllowance &&
    credits.available !== null &&
    wallets.length > 0 &&
    likelyMatches > credits.available;

  // Paste addresses mode
  const [showPasteInput, setShowPasteInput] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [inputSource, setInputSource] = useState<
    'file_upload' | 'text_input' | 'contract_import'
  >('file_upload');
  // The contract behind a contract import. Sent with the job so the admin Jobs
  // table can name what was looked up, not only how many wallets it held.
  const [sourceContract, setSourceContract] = useState<ImportedContract | null>(
    null
  );
  // The uploaded file's name without its extension, for the lookup name.
  // A default is never a generic noun where a real one can be derived
  // (docs/DESIGN-LANGUAGE.md), and the file name is the one the person chose.
  const [sourceFileName, setSourceFileName] = useState<string | null>(null);

  // Add addresses modal state
  const [showAddAddressesModal, setShowAddAddressesModal] = useState(false);

  // Contract import modal state (needs credits: included in every pack)
  const [showContractImportModal, setShowContractImportModal] = useState(false);
  const [addAddressesLookupId, setAddAddressesLookupId] = useState<
    string | null
  >(null);
  const [addAddressesExistingWallets, setAddAddressesExistingWallets] =
    useState<string[]>([]);

  // Auth modal for rate limit prompts
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [rateLimitMessage, setRateLimitMessage] = useState<string | null>(null);

  // Farcaster DM modal. Any pack, or a legacy tier, the same as every other
  // paid feature (decided 2026-08-22; it had stayed legacy-only after the
  // pricing change because it was not on the pack feature list). The route
  // behind it checks the same entitlement.
  const [showFarcasterDMModal, setShowFarcasterDMModal] = useState(false);
  const [enrichingFids, setEnrichingFids] = useState(false);

  // Current lookup tracking (for results view)
  const [currentLookupId, setCurrentLookupId] = useState<string | null>(null);
  /**
   * The X list dialog's open state lives here, not in the menu row.
   *
   * `OverflowMenu` renders its panel as `{open && ...}` and closes on any
   * click inside it, so a dialog owned by a menu item is unmounted by the very
   * click that opens it. The page outlives the menu; the dialog belongs to it.
   */
  const [xListOpen, setXListOpen] = useState(false);
  const [currentLookupName, setCurrentLookupName] = useState<string | null>(
    null
  );
  // The name decided when the job was submitted, read back when it completes.
  // A ref, because the polling effect must not re-subscribe on a rename.
  const submittedNameRef = useRef<string | null>(null);
  // Set only for reverse lookups. Drives the truncation notice, which matters
  // because the endpoint caps at 100 with no pagination, so a popular handle
  // silently returns a partial answer unless we say so.
  const [reverseMeta, setReverseMeta] = useState<ReverseMeta | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState('');
  const [enrichedWallets, setEnrichedWallets] = useState<Set<string>>(
    new Set()
  );
  /**
   * A merge that resolved but could not be saved back to the lookup.
   *
   * Deliberately not `error`. That one means the run failed and swaps the
   * whole view for a failure screen, which would throw away results that are
   * real and already on screen. This is the narrower case: the addresses
   * resolved, and only the write to the saved lookup was refused. It renders
   * as a notice above the results rather than in place of them.
   */
  const [mergeWarning, setMergeWarning] = useState<string | null>(null);

  /**
   * Whether this run's results have left the page as a file. An unsaved
   * complete lookup exists only in this tab, so navigation is guarded until
   * the person saves or exports it; the flag resets when the view leaves
   * 'complete', so it never carries over to the next run.
   */
  const [exportedThisRun, setExportedThisRun] = useState(false);

  useEffect(() => {
    if (screen !== 'complete') setExportedThisRun(false);
  }, [screen]);

  // The copy under "Save this lookup" says to export before leaving; this
  // makes leaving ask first. Guarded only while the results exist nowhere
  // else: not saved to history, not saved server-side, not yet exported. The
  // browser ignores the prompt text, so none is written.
  useEffect(() => {
    // What counts as "saved" differs by path. A reverse lookup and a loaded
    // history entry set currentLookupId (or fail to, and should warn). A
    // forward job saves server-side during the run and never reports an id
    // back, so for forward results the checkbox is the only signal there is,
    // and it must not apply to reverse results, which never touch it:
    // reverseMeta says which kind is on screen.
    // What was actually sent, not what could be sent now. See
    // `savedThisRun`: reading the live auth state here silenced the warning
    // over runs that were never stored.
    const savedForward = savedThisRun && reverseMeta === null;
    if (
      screen !== 'complete' ||
      results.length === 0 ||
      currentLookupId !== null ||
      savedForward ||
      exportedThisRun
    ) {
      return;
    }
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Chrome still requires returnValue for the prompt to appear.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [
    screen,
    results.length,
    currentLookupId,
    savedThisRun,
    reverseMeta,
    exportedThisRun,
  ]);

  const handleExported = useCallback(() => setExportedThisRun(true), []);

  /**
   * The gated job, kept separately from `currentJobId`.
   *
   * `currentJobId` is cleared the moment a job completes, which is correct: it
   * means "a job is in flight". But completion is exactly when a gated result
   * appears, and the buy button then LEAVES the page
   * (`window.location.href = data.url`). So an anonymous visitor who met the
   * match gate, clicked buy, and either paid or cancelled came back to a
   * homepage with no memory of the lookup at all. History cannot recover it
   * either: that route requires a session, and checkout takes no account.
   *
   * Cancelling is the larger share of this: Stripe's `cancel_url` is the bare
   * domain, so every abandoned checkout also lost the result.
   *
   * Only the anonymous rail needs it. A signed-in buyer already gets back
   * through the saved-lookups list on /dashboard, which opens a lookup by id
   * and carries the gate stored on it.
   */
  const GATED_KEY = 'gatedJobId';
  const GATED_AT_KEY = 'gatedJobSavedAt';
  /** Job payloads are purged at 30 days while the row survives. */
  const GATED_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

  const rememberGatedJob = (id: string) => {
    try {
      localStorage.setItem(GATED_KEY, id);
      localStorage.setItem(GATED_AT_KEY, String(Date.now()));
    } catch {
      // Storage can throw outright where site data is blocked. A lost
      // recovery hint must never break a completed lookup.
    }
  };

  const forgetGatedJob = () => {
    try {
      localStorage.removeItem(GATED_KEY);
      localStorage.removeItem(GATED_AT_KEY);
    } catch {
      // Same reasoning as above.
    }
  };

  // Persist jobId to localStorage so it survives page refresh
  const setJobId = (id: string | null) => {
    setJobIdState(id);
    if (id) {
      // A new job must not inherit a paused job's merge destination.
      // Only Add addresses supplies one after registering the new job.
      localStorage.removeItem('pendingMergeLookupId');
      localStorage.setItem('currentJobId', id);
    } else {
      localStorage.removeItem('currentJobId');
    }
  };

  // A same-document link never runs the mount effect again. Show the form
  // without resetting the lookup or erasing either recovery key. The browser
  // already tried to scroll before the form existed, so scroll after commit.
  const resumeRequest = useRef<AbortController | null>(null);
  // The dashboard link can still be waiting for auth when a visitor
  // supplies their own list. Retire it on replacement, not on a form link.
  const [historyRequest] = useState(() => new AbortController());
  // A link covers the current lookup. Replacing or cancelling it retires
  // its submissions and merges, even when a response is already in flight.
  const lookupVersion = useRef(0);
  useEffect(() => {
    const navigate = () => {
      const { hash } = window.location;
      if (isLookupForm(hash)) resumeRequest.current?.abort();
      setState({ hash });
    };
    window.addEventListener('hashchange', navigate);
    return () => {
      lookupVersion.current += 1;
      window.removeEventListener('hashchange', navigate);
    };
  }, []);

  useEffect(() => {
    if (form) document.getElementById(form.slice(1))?.scrollIntoView();
  }, [form]);

  // Following a link is reversible. Once the visitor accepts a new list
  // or receives a reverse result, the old result's metadata must go too.
  const clearResultDetails = useCallback(() => {
    lookupVersion.current += 1;
    resumeRequest.current?.abort();
    historyRequest.abort();
    forgetGatedJob();
    setJobId(null);
    setReverseMeta(null);
    setMergeWarning(null);
    setUnlocking(false);
    setUnlockJobId(null);
    setEnrichingFids(false);
    setUnlockError(null);
    setExportedThisRun(false);
    setIsEditingName(false);
    setEditNameValue('');
    setEnrichedWallets(new Set());
    setLookupName('');
    setCacheHits(0);
  }, [historyRequest, setIsEditingName, setEditNameValue]);

  // Restore jobId from localStorage on mount
  useEffect(() => {
    /**
     * A `?collection=` arrival submits its own job, and this effect must not
     * race it.
     *
     * This effect is declared first, so React flushes it first, and it reads
     * `currentJobId` before `runStarterCollection` clears it. Both then drive
     * the same `state`, `results` and `jobId`, and whichever resolves last
     * wins: the visitor who followed a link to run a collection gets last
     * week's lookup instead, or watches the right job while the poller follows
     * the wrong one. The parameter is still on the URL here, because the
     * starter effect below has not called `replaceState` yet, and the test is
     * the same one it uses so the two cannot disagree about what an arrival is.
     */
    if (window.location.search.includes('collection=')) return;

    /**
     * `lookup=` is the same arrival and the same race.
     *
     * A deep-linked saved lookup paints `state`, `results` and the unlock
     * wiring, and this restore paints the same three from whatever job was in
     * localStorage. Whichever response lands last wins, so a slower jobs
     * response overwrites the lookup somebody asked for by name and takes its
     * id and unlock wiring with it. `handleLoadHistory` calls
     * `forgetGatedJob()`, which clears the key and does nothing about a fetch
     * already in flight.
     *
     * Bailing here rather than cancelling there, because the deep link is the
     * explicit request and the restore is the guess.
     */
    if (window.location.search.includes('lookup=')) return;

    // Leave both saved-job pointers intact for an ordinary visit.
    if (isLookupForm(window.location.hash)) return;

    const controller = new AbortController();
    resumeRequest.current = controller;
    const { signal } = controller;
    const savedJobId = localStorage.getItem('currentJobId');
    if (savedJobId) {
      // Check if job still exists and get its status
      fetch(
        `/api/jobs/${savedJobId}?userId=${encodeURIComponent(getUserId())}`,
        { signal }
      )
        .then((res) => res.json())
        .then((data) => {
          if (signal.aborted) return;
          if (data.status === 'completed') {
            // Job finished while away - show results
            setResults(data.results || []);
            setUnlockJobId(savedJobId);
            setCacheHits(data.stats?.cacheHits || 0);
            // Note: We don't have the lookup ID here, but the name would need to be stored
            // For now, load from history to get full edit/add functionality
            setState('complete');
            localStorage.removeItem('currentJobId');

            // Update title to show completion (job finished while away)
            document.title = `✓ Lookup complete | walletlink.social`;
            const resetTitle = () => {
              document.title = 'walletlink.social';
              window.removeEventListener('focus', resetTitle);
            };
            window.addEventListener('focus', resetTitle);
          } else if (data.status === 'failed') {
            // Job failed
            setError(data.error || 'Job failed');
            setState('error');
            localStorage.removeItem('currentJobId');
          } else if (
            data.status === 'pending' ||
            data.status === 'processing'
          ) {
            // Job still running - resume watching
            setJobIdState(savedJobId);

            // Build message with stage info (same format as polling)
            const message = data.progress.stage
              ? `Processing: ${data.progress.stage} (${data.progress.processed}/${data.progress.total})`
              : `Processing ${data.progress.processed}/${data.progress.total} wallets...`;

            setProgress({
              total: data.progress.total,
              processed: data.progress.processed,
              twitterFound: data.stats.twitterFound,
              farcasterFound: data.stats.farcasterFound,
              status: 'processing',
              message,
            });

            // Estimate start time based on progress for time remaining calculation
            const progressRatio =
              data.progress.total > 0
                ? data.progress.processed / data.progress.total
                : 0;
            setStartTime(Date.now() - progressRatio * 60000);
            setState('processing');
          } else {
            // Unknown status or job not found - clear
            localStorage.removeItem('currentJobId');
          }
        })
        .catch(() => {
          if (signal.aborted) return;
          // Job not found - clear
          localStorage.removeItem('currentJobId');
        });
      return () => controller.abort();
    }

    /**
     * No job in flight, so look for a gated one to bring back.
     *
     * This is the anonymous buyer returning from Stripe, paid or cancelled.
     * Guarded hard, because the failure mode of getting it wrong is painting a
     * months-old lookup over the upload form somebody came here to use:
     *
     * - only a completed job that still HAS rows. Payloads are purged at 30
     *   days while the row survives, so a bare completed row would otherwise
     *   render an empty results screen.
     * - only a job with something still locked. Once it is unlocked there is
     *   nothing to come back for.
     * - only inside the payload retention window.
     *
     * Anything else forgets the key rather than half-restoring.
     */
    let gatedId: string | null = null;
    let savedAt = 0;
    try {
      gatedId = localStorage.getItem(GATED_KEY);
      savedAt = Number(localStorage.getItem(GATED_AT_KEY) ?? 0);
    } catch {
      gatedId = null;
    }
    if (!gatedId) return;
    if (!savedAt || Date.now() - savedAt > GATED_MAX_AGE_MS) {
      forgetGatedJob();
      return;
    }

    fetch(`/api/jobs/${gatedId}?userId=${encodeURIComponent(getUserId())}`, {
      signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (signal.aborted) return;
        if (
          !data ||
          data.status !== 'completed' ||
          !data.results?.length ||
          (data.lockedMatches ?? 0) <= 0
        ) {
          forgetGatedJob();
          return;
        }
        setResults(data.results);
        setUnlockJobId(gatedId);
        setCacheHits(data.stats?.cacheHits || 0);
        setState('complete');
      })
      .catch(() => {
        if (!signal.aborted) forgetGatedJob();
      });
    return () => controller.abort();
  }, []);

  // Once the forms disappear, a reload should resume the job again.
  useEffect(() => {
    if (state === 'upload' || !isLookupForm(window.location.hash)) return;
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search
    );
  }, [state]);

  // The buy-credits modal is owned by the layout (see UpgradeModalProvider),
  // so the header can open it on every page. This wrapper is what every call
  // site on this page goes through: it passes the loaded list, which the
  // modal uses to mark the smallest pack whose headroom covers the file, and
  // forwards the gate name so the analytics can say which gate converts.
  const handleOpenUpgradeModal = useCallback(
    (source?: string) => {
      upgradeModal.open(
        wallets.length > 0 ? wallets.length : undefined,
        source
      );
    },
    [upgradeModal, wallets.length]
  );

  /**
   * The match gate's client half: rows the server marked locked, and the
   * matches it left open. `lockedMatches` drives the banner; `openMatches`
   * is the "covered" number beside it. Derived from the rows so every path
   * that sets results (poll, resume, merge, history) agrees for free.
   */
  const resultCounts = useMemo(() => countResults(results), [results]);
  const lockedMatches = resultCounts.locked;
  const openMatches = resultCounts.matched - resultCounts.locked;
  const canUnlockNow =
    entitled &&
    (credits.available === null || credits.available >= lockedMatches);

  const handleUnlock = useCallback(async () => {
    if (!unlockJobId) return;
    const version = lookupVersion.current;
    setUnlocking(true);
    setUnlockError(null);
    try {
      // The userId param is the anonymous-ownership proof: a job run
      // before signing in carries the browser's local id, and the session
      // alone matches nothing on it.
      const res = await fetch(
        `/api/jobs/${unlockJobId}/unlock?userId=${encodeURIComponent(getUserId())}`,
        { method: 'POST' }
      );
      const data = await res.json().catch(() => ({}));
      if (version !== lookupVersion.current) return;
      if (!res.ok) {
        if (data.upgradeRequired) {
          handleOpenUpgradeModal('match_gate');
        }
        setUnlockError(
          typeof data.error === 'string'
            ? data.error
            : 'Unlock failed. Retry shortly.'
        );
        return;
      }
      // Reload from whichever surface is on screen; both serve the full
      // payload once the gate is cleared.
      const refreshed = currentLookupId
        ? await fetch(`/api/history/${currentLookupId}`)
        : await fetch(
            `/api/jobs/${unlockJobId}?userId=${encodeURIComponent(getUserId())}`
          );
      if (refreshed.ok) {
        const payload = await refreshed.json();
        if (version !== lookupVersion.current) return;
        setResults(payload.results || []);
      }
      // The gate is open, so the recovery hint has done its job. Left behind,
      // it would restore this same lookup over whatever the user does next.
      if (version === lookupVersion.current) forgetGatedJob();
    } catch {
      if (version !== lookupVersion.current) return;
      setUnlockError('Unlock failed. Retry shortly.');
    } finally {
      if (version === lookupVersion.current) setUnlocking(false);
    }
  }, [unlockJobId, currentLookupId, handleOpenUpgradeModal]);

  const handlePasteToggle = useCallback(() => setShowPasteInput((v) => !v), []);

  // The contract card is shown to everyone. Accounts without credits get the
  // buy-credits modal instead of the importer, so the feature is discoverable
  // before it is bought rather than invisible until after.
  const handleContractCardClick = useCallback(() => {
    if (entitled) {
      setShowContractImportModal(true);
    } else {
      handleOpenUpgradeModal('contract-import');
    }
  }, [entitled, handleOpenUpgradeModal]);

  /**
   * `/?contract=0x…&chain=base` opens the importer with the contract filled in.
   *
   * It exists so a link can carry a contract: from a bookmarklet on a
   * marketplace page, from a shared message, from our own docs. The page is
   * statically rendered, so this reads `window.location` in an effect rather
   * than using `useSearchParams`, which would force a Suspense boundary and
   * push the whole route to dynamic for one query string.
   *
   * Read once, on mount, and clear the URL immediately. Clearing before doing
   * anything with the value means a refresh cannot replay the import, and the
   * address does not sit in history or get copied out of the address bar with
   * the rest of a shared link.
   */
  const [deepLinkContract, setDeepLinkContract] = useState<{
    address: string;
    chain: SupportedChain;
  } | null>(null);
  const deepLinkRead = useRef(false);
  const deepLinkActed = useRef(false);

  useEffect(() => {
    if (deepLinkRead.current) return;
    deepLinkRead.current = true;

    const search = window.location.search;
    if (!search.includes('contract=')) return;

    window.history.replaceState({}, '', window.location.pathname);
    setDeepLinkContract(parseContractDeepLink(search));
  }, []);

  /**
   * Act on it only once the session has resolved.
   *
   * `userTier` falls back to 'free' while `useAuth` is still loading, so acting
   * on mount would show a paying customer the buy-credits modal for a feature
   * they already have. The ref makes it fire once: without it, buying credits
   * later would silently open an importer the person had moved on from.
   */
  useEffect(() => {
    // Wait for credits as well as auth. `entitled` is false while the balance
    // is still loading, and this effect acts exactly once, so acting early
    // would send a paying customer to the buy-credits modal and never correct it.
    if (
      !deepLinkContract ||
      authLoading ||
      credits.loading ||
      deepLinkActed.current
    )
      return;
    deepLinkActed.current = true;
    if (entitled) {
      setShowContractImportModal(true);
    } else {
      handleOpenUpgradeModal('contract-import-link');
    }
  }, [
    deepLinkContract,
    authLoading,
    credits.loading,
    entitled,
    handleOpenUpgradeModal,
  ]);

  const [displayedProcessed, setDisplayedProcessed] = useState(0);
  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  /**
   * Estimate processing time, per scan depth.
   *
   * Deep: ~10s per 1,000 across the live sources (measured ~7s worst case,
   * ~4.5s with typical cache hits, since they run in parallel), plus ~8s per
   * 1,000 for onchain ENS: reverse resolution runs 50 at a time, and only the
   * wallets that resolve go on to read text records. 18s per 1,000 is the
   * conservative sum, and it is deliberately conservative: an estimate that
   * runs under is a pleasant surprise, one that runs over is a support ticket.
   *
   * Fast: two indexed queries against our own tables. Wall clock is the round
   * trip rather than the row count, so the number barely moves with list size.
   */
  const estimateTime = (walletCount: number, depth: ScanDepth): string => {
    const seconds =
      depth === 'fast'
        ? Math.ceil((walletCount / 5000) * 5) + 3
        : Math.ceil((walletCount / 1000) * 18) + 5;
    if (seconds < 30) return 'less than 30 seconds';
    if (seconds < 60) return 'less than a minute';
    const minutes = Math.ceil(seconds / 60);
    if (minutes === 1) return '~1 minute';
    if (minutes < 60) return `~${minutes} minutes`;
    const hours = Math.floor(minutes / 60);
    const remainingMins = minutes % 60;
    if (remainingMins === 0) return `~${hours} hour${hours > 1 ? 's' : ''}`;
    return `~${hours}h ${remainingMins}m`;
  };

  // Extract all valid Ethereum addresses from text (anywhere in the text)
  const extractAddresses = (text: string): string[] => {
    if (!text.trim()) return [];
    const matches = text.match(/0x[a-fA-F0-9]{40}/gi) || [];
    return [...new Set(matches.map((addr) => addr.toLowerCase()))];
  };

  // Count valid Ethereum addresses in pasted text
  const countValidAddresses = (text: string): number => {
    return extractAddresses(text).length;
  };

  // Handle loading addresses from paste input
  const handlePasteAddresses = useCallback(() => {
    const unique = extractAddresses(pasteText);

    if (unique.length === 0) {
      setError('No valid Ethereum addresses found');
      return;
    }

    clearResultDetails();
    setWallets(unique);
    setOriginalData({});
    setExtraColumns([]);
    setInputSource('text_input');
    setSourceContract(null);
    setSourceFileName(null);
    // Opting out of growing the saved lookup means the page stops being about
    // it: the id goes, and the rule below drops it from the URL.
    setCurrentLookupId(null);
    setCurrentLookupName(null);
    setState({ replace: 'ready' });
    setShowPasteInput(false);
  }, [clearResultDetails, pasteText]);

  // Calculate time remaining based on actual processing rate
  const getTimeRemaining = (): string | null => {
    if (!startTime || progress.processed === 0) return null;
    const elapsed = (Date.now() - startTime) / 1000; // seconds
    const rate = progress.processed / elapsed; // wallets per second
    if (rate <= 0) return null;
    const remaining = (progress.total - progress.processed) / rate;
    const minutes = Math.ceil(remaining / 60);
    if (minutes < 1) return 'less than a minute';
    if (minutes === 1) return '~1 minute remaining';
    if (minutes < 60) return `~${minutes} minutes remaining`;
    const hours = Math.floor(minutes / 60);
    const remainingMins = minutes % 60;
    if (remainingMins === 0) return `~${hours}h remaining`;
    return `~${hours}h ${remainingMins}m remaining`;
  };

  /**
   * What a screen reader hears while a lookup runs, and at the end of one.
   *
   * Computed here rather than inside `ProgressBar` because a live region only
   * announces a change it is mounted for. The progress card renders under
   * `state === 'processing'` and the results under `state === 'complete'`, so a
   * `role="status"` living inside the card is removed from the document in the
   * same commit that would have changed its text: the completion, the one event
   * actually worth speaking, is the one a card-local region can never say. The
   * region this feeds sits outside both branches and outlives the swap.
   *
   * Quarters, not percent. Polite announcements queue rather than interrupt, so
   * a per-tick reading of a ten-thousand-wallet job speaks a hundred sentences
   * and buries the two that matter. Four is enough to tell a stalled run from a
   * moving one, and the bar itself still carries the exact figure as
   * `aria-valuenow` for a reader that asks.
   *
   * The completion sentence is the notification's wording, deliberately: the X
   * and Farcaster counts are reported separately because a wallet can carry
   * both, so their sum is a count of accounts and never a count of wallets.
   */
  const runNarration = useMemo(() => {
    if (state === 'complete' && progress.total > 0) {
      return `Lookup complete. ${progress.twitterFound.toLocaleString()} 𝕏 and ${progress.farcasterFound.toLocaleString()} Farcaster accounts from ${progress.total.toLocaleString()} wallets.`;
    }
    if (state !== 'processing' || progress.total === 0) return '';
    const quarter = Math.floor((progress.processed / progress.total) * 4);
    if (quarter <= 0) return '';
    /**
     * Nothing in this string may move between quarters, which is why the
     * running count is not in it.
     *
     * The quarter gate decides only what the number rounds to; the live region
     * reacts to the TEXT changing. An earlier version interpolated
     * `progress.processed`, which advances on every poll, so the region
     * re-announced continuously from 25% on and buried the completion sentence
     * it was moved out of the card to deliver. `total` is safe: it is fixed for
     * the run.
     */
    return `${quarter * 25}% of ${progress.total.toLocaleString()} wallets processed.`;
  }, [
    state,
    progress.processed,
    progress.total,
    progress.twitterFound,
    progress.farcasterFound,
  ]);

  const handleFileLoaded = useCallback(
    (file: File, result: ParseResult) => {
      setError(null);
      clearResultDetails();
      setCurrentLookupId(null);
      setCurrentLookupName(null);
      const walletList = result.rows.map((r) => r.wallet);
      setWallets(walletList);

      // The funnel's second step. `Analytics.csvUpload` existed since January
      // and was never called, so `csv_upload` had zero rows and the step below
      // "page views" was permanently empty. Recorded after the parse succeeds,
      // so a rejected file is not counted as an upload.
      Analytics.csvUpload(file.size, result.rows.length);

      // Store original data (extra columns)
      const dataMap: Record<string, Record<string, string>> = {};
      const cols: string[] = [];

      for (const row of result.rows) {
        const extra: Record<string, string> = {};
        for (const [key, value] of Object.entries(row)) {
          if (key !== 'wallet' && value) {
            extra[key] = value;
            if (!cols.includes(key)) cols.push(key);
          }
        }
        dataMap[row.wallet] = extra;
      }

      setOriginalData(dataMap);
      setExtraColumns(cols);
      setInputSource('file_upload');
      setSourceContract(null);
      setSourceFileName(file.name.replace(/\.[^.]+$/, '') || null);
      setState({ replace: 'ready' });
    },
    [clearResultDetails]
  );

  /**
   * The one place a job is submitted.
   *
   * Two things start a lookup now: a list the person brought, and a collection
   * we supplied. They post the same body to the same route and get the same
   * three refusals back, so the refusals are handled once, here. What differs
   * is where the view returns to afterwards, which is why this reports a
   * refusal rather than deciding the state itself.
   */
  const submitJob = useCallback(
    async (
      body: Record<string, unknown>
    ): Promise<
      | {
          ok: true;
          jobId: string;
          walletCount: number;
          collectionName?: string;
        }
      | { ok: false }
    > => {
      const version = lookupVersion.current;
      const response = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorData = await response.json();
        if (
          version !== lookupVersion.current ||
          isLookupForm(window.location.hash)
        ) {
          return { ok: false };
        }
        // Credits needed. `upgradeRequired` is the field name the server still
        // uses; what it opens is the buy-credits modal.
        if (errorData.upgradeRequired) {
          handleOpenUpgradeModal('submit-blocked');
          return { ok: false };
        }
        // Handle rate limit response
        if (response.status === 429) {
          setRateLimitMessage(
            errorData.error ||
              `Rate limit exceeded. Sign in for ${FREE_MATCHES_PER_WINDOW} free matches in a rolling ${FREE_WINDOW_DAYS}-day window.`
          );
          setShowAuthModal(true);
          return { ok: false };
        }
        throw new Error(errorData.error || `HTTP error: ${response.status}`);
      }

      const data = await response.json();
      /**
       * A 200 that names no job started nothing, and is not an error.
       *
       * It is what `/api/jobs` answers a crawler with (STA-56): a
       * `?collection=` arrival from a crawler submits on mount like any
       * other, and the server declines it. Read as a refusal, so the caller
       * goes back to where it was rather than polling a job that does not
       * exist or showing an error to a page nobody is looking at. A person is
       * never answered this way, so nobody sees the quiet return either.
       */
      if (typeof data.jobId !== 'string') return { ok: false };
      return {
        ok: true,
        jobId: data.jobId,
        walletCount: data.walletCount,
        collectionName: data.collectionName,
      };
    },
    [handleOpenUpgradeModal]
  );

  const startLookup = useCallback(async () => {
    // The same per-lookup rule the server applies, checked before the upload.
    // The caution banner above the button already says why and what to do;
    // this only opens the matching way forward.
    if (overWalletLimit && walletLimit !== null) {
      // limitHit existed in client-analytics but was never called, so we had no
      // idea how often the ceiling was actually the blocker.
      Analytics.limitHit(userTier, walletLimit, wallets.length);
      if (!user) {
        setShowAuthModal(true);
      } else if (!credits.unmetered) {
        handleOpenUpgradeModal('limit');
      }
      // A legacy account over its cap has nothing to buy: the banner tells it
      // to split the file, and that is the whole answer.
      return;
    }

    /**
     * The lookup's name, decided here from what is known at submit time.
     *
     * The person's own name wins. Otherwise the CSV's file name, or the count
     * of pasted wallets, or the token a contract import named: the same
     * derivation the reverse path already does with `Wallets for ${label}`.
     * It used to fall through to "Results", which DESIGN-LANGUAGE names as
     * the violation: a fallback doing duty as the feature's self-explanation.
     * The derived name is also what history saves, so a saved lookup is never
     * nameless either.
     */
    const typedName = lookupName.trim();
    const derivedName =
      inputSource === 'file_upload' && sourceFileName
        ? sourceFileName
        : inputSource === 'contract_import' && sourceContract
          ? `Holders of ${
              sourceContract.tokenName ||
              sourceContract.tokenSymbol ||
              sourceContract.contractAddress
            }`
          : `${wallets.length.toLocaleString()} pasted wallets`;
    const submittedName = typedName || derivedName;
    submittedNameRef.current = submittedName;

    // A new run is not the saved lookup that was on screen. Until this, the id
    // survived, so Rename and Add addresses stayed bound to the old lookup
    // while new results were displayed, and the URL went on naming it.
    setCurrentLookupId(null);
    setCurrentLookupName(null);

    const version = ++lookupVersion.current;
    setState({ replace: 'processing' });
    setResults([]);
    setCacheHits(0);
    setMergeWarning(null);
    setJobId(null);
    setDisplayedProcessed(0);
    setStartTime(Date.now());
    setProgress({
      total: wallets.length,
      processed: 0,
      twitterFound: 0,
      farcasterFound: 0,
      status: 'processing',
      message: 'Submitting job…',
    });

    /**
     * Decided once, sent, and remembered. The unload guard reads
     * `savedThisRun` rather than recomputing this, because auth can resolve
     * or change after the submit and the guard must answer for the run that
     * happened.
     */
    const willSave = saveToHistory && canSaveHistory;
    setSavedThisRun(willSave);

    try {
      // Submit job to queue
      const submitted = await submitJob({
        wallets,
        originalData,
        /**
         * Gated on the account, not on the checkbox alone. Sending `true`
         * without a session writes a `lookup_history` row keyed to the
         * anonymous browser uuid that nothing can ever read back: the history
         * route filters by the session's user id and 401s without one, and
         * no path adopts the row on sign-up. Storing a stranger's results
         * where only a migration could reach them is worse than not storing
         * them, so it does not.
         */
        saveToHistory: willSave,
        historyName: submittedName,
        ...scanDepthOptions(scanDepth),
        userId: getUserId(),
        sessionId: getSessionId(),
        email: userEmail || undefined,
        inputSource,
        sourceContract:
          inputSource === 'contract_import' ? sourceContract : undefined,
      });

      // Refused, and already explained by the modal submitJob opened, or
      // declined for a crawler, which has nobody to explain it to. Back to
      // the list, which is still loaded and still submittable once it is not.
      if (version !== lookupVersion.current) return;
      if (!submitted.ok) {
        setState('ready');
        return;
      }

      setJobId(submitted.jobId);
      setProgress((prev) => ({
        ...prev,
        message: 'Job queued: processing will start shortly…',
      }));
    } catch (err) {
      if (version !== lookupVersion.current) return;
      console.error('Job submission error:', err);
      setError(err instanceof Error ? err.message : 'Failed to submit job');
      setProgress((prev) => ({ ...prev, status: 'error' }));
      setState('error');
    }
    // `sourceContract` has to be here even though every setter that changes it
    // also sets `inputSource`. Two contract imports in a row set inputSource to
    // the same value twice, React bails out of that update, and without this
    // dependency the callback keeps the first contract: the second import would
    // be filed in the admin panel under the first one's name.
  }, [
    wallets,
    originalData,
    saveToHistory,
    canSaveHistory,
    lookupName,
    sourceFileName,
    scanDepth,
    userTier,
    user,
    credits.unmetered,
    walletLimit,
    overWalletLimit,
    userEmail,
    handleOpenUpgradeModal,
    inputSource,
    sourceContract,
    submitJob,
  ]);

  /**
   * The first action for somebody who has brought nothing.
   *
   * The wallet list is the only part we supply: the server expands the
   * collection and then runs it through the same rate limit, the same meter
   * and the same per-lookup cap as an uploaded file, and it comes back on the
   * one polling loop below like every other job. That is the whole feature.
   *
   * The name is taken from the response rather than the click, because a
   * `?collection=` link carries an address and no name.
   */
  const runStarterCollection = useCallback(
    async (collection: StarterRun) => {
      if (collection.name) {
        submittedNameRef.current = `Holders of ${collection.name}`;
      }

      // A new run, same reason as startLookup.
      setCurrentLookupId(null);
      setCurrentLookupName(null);

      clearResultDetails();
      const version = lookupVersion.current;
      setState({ replace: 'processing' });
      setResults([]);
      setDisplayedProcessed(0);
      setStartTime(Date.now());
      setProgress({
        // The cap, until the response says how many holders the collection
        // actually had. It is the ceiling, so the bar can only ever shorten.
        total: STARTER_WALLET_CAP,
        processed: 0,
        twitterFound: 0,
        farcasterFound: 0,
        status: 'processing',
        message: 'Submitting job…',
      });

      // Same decision as the list path, taken before the request and kept.
      const willSave = saveToHistory && canSaveHistory;
      setSavedThisRun(willSave);

      try {
        const submitted = await submitJob({
          collection: { chain: collection.chain, address: collection.address },
          // Same gate as the list path above, for the same reason.
          saveToHistory: willSave,
          ...scanDepthOptions(scanDepth),
          userId: getUserId(),
          sessionId: getSessionId(),
          email: userEmail || undefined,
        });

        // Back to the front page, not to 'ready': there is no list on this
        // side of the click for a ready panel to be ready with.
        if (version !== lookupVersion.current) return;
        if (!submitted.ok) {
          setState('upload');
          return;
        }

        if (submitted.collectionName) {
          submittedNameRef.current = `Holders of ${submitted.collectionName}`;
        }
        setJobId(submitted.jobId);
        setProgress((prev) => ({
          ...prev,
          total: submitted.walletCount,
          message: 'Job queued: processing will start shortly…',
        }));
      } catch (err) {
        if (version !== lookupVersion.current) return;
        console.error('Starter collection submission error:', err);
        setError(err instanceof Error ? err.message : 'Failed to submit job');
        setProgress((prev) => ({ ...prev, status: 'error' }));
        setState('error');
      }
    },
    [
      clearResultDetails,
      submitJob,
      saveToHistory,
      canSaveHistory,
      scanDepth,
      userEmail,
    ]
  );

  /**
   * `/?collection=base:0x…` runs that collection on arrival.
   *
   * A separate parameter from `?contract=`, deliberately. That one opens the
   * paid importer, and routes a visitor without credits to the buy-credits
   * modal; this one must not, because a link that promises a first action and
   * delivers a price is worse than no link. It is also why this acts on mount
   * instead of waiting for the session and the balance the way the contract
   * link does: there is no entitlement question here to wait for the answer to.
   *
   * Read once and the URL cleared first, as the contract link is, so a refresh
   * cannot replay the run and the parameter does not travel with a shared URL.
   */
  const starterLinkRead = useRef(false);

  const runStarterLink = useCallback(() => {
    if (starterLinkRead.current) return;
    starterLinkRead.current = true;

    const search = window.location.search;
    if (!search.includes('collection=')) return;

    window.history.replaceState({}, '', window.location.pathname);

    const link = parseStarterParam(
      new URLSearchParams(search).get('collection')
    );
    // Null covers every rejection, as the contract link's parse does: there is
    // nothing useful to say to somebody who arrived on a URL they did not type.
    if (!link) return;

    runStarterCollection({
      chain: link.chain,
      address: link.address,
      name: '',
    });
  }, [runStarterCollection]);

  useEffect(() => {
    if (!window.location.search.includes('collection=')) return;
    return scheduleStarterLink(runStarterLink);
  }, [runStarterLink]);

  // Adaptive polling interval (starts at 2s, increases to 5s if no progress)
  const pollIntervalRef = useRef(2000);
  const lastProgressRef = useRef(0);
  const pollStartTimeRef = useRef(0);
  const consecutiveErrorsRef = useRef(0);

  // Max time to poll before giving up (10 minutes)
  const MAX_POLL_DURATION_MS = 10 * 60 * 1000;

  // Poll for job status when jobId is set
  useEffect(() => {
    if (!jobId || state !== 'processing') {
      return;
    }

    // Leaving the progress view also retires any response still in flight.
    // A late response must not replace a requested form or restart polling.
    let stopped = false;
    const version = lookupVersion.current;
    const superseded = () => version !== lookupVersion.current;
    // Reset polling state when starting
    pollIntervalRef.current = 2000;
    lastProgressRef.current = 0;
    pollStartTimeRef.current = Date.now();
    consecutiveErrorsRef.current = 0;

    const pollJobStatus = async () => {
      // Safety net: stop polling after MAX_POLL_DURATION_MS
      if (Date.now() - pollStartTimeRef.current > MAX_POLL_DURATION_MS) {
        if (pollingRef.current) {
          clearTimeout(pollingRef.current);
          pollingRef.current = null;
        }
        setJobId(null);
        setError(
          'Lookup timed out. Please try again or check History for results.'
        );
        setProgress((prev) => ({ ...prev, status: 'error' }));
        setState('error');
        return;
      }

      try {
        const response = await fetch(
          `/api/jobs/${jobId}?userId=${encodeURIComponent(getUserId())}`
        );
        if (!response.ok) {
          throw new Error(`HTTP error: ${response.status}`);
        }

        // Successful response: reset error counter
        consecutiveErrorsRef.current = 0;

        const data = await response.json();

        if (stopped || superseded()) return;
        // Adaptive backoff: if no progress, increase interval (up to 5s)
        // Reset to 2s when progress is detected
        if (data.progress.processed === lastProgressRef.current) {
          // No progress - increase polling interval
          pollIntervalRef.current = Math.min(
            pollIntervalRef.current + 500,
            5000
          );
        } else {
          // Progress detected - reset to fast polling
          pollIntervalRef.current = 2000;
          lastProgressRef.current = data.progress.processed;
        }

        // Only update progress if values actually changed - prevents unnecessary re-renders
        setProgress((prev) => {
          const newMessage = data.progress.stage
            ? `Processing: ${data.progress.stage} (${data.progress.processed}/${data.progress.total})`
            : `Processing ${data.progress.processed}/${data.progress.total} wallets...`;

          // Check if any values changed
          if (
            prev.processed === data.progress.processed &&
            prev.total === data.progress.total &&
            prev.twitterFound === data.stats.twitterFound &&
            prev.farcasterFound === data.stats.farcasterFound &&
            prev.message === newMessage
          ) {
            return prev; // Return same reference - no re-render
          }

          return {
            ...prev,
            processed: data.progress.processed,
            total: data.progress.total,
            twitterFound: data.stats.twitterFound,
            farcasterFound: data.stats.farcasterFound,
            message: newMessage,
          };
        });

        if (data.status === 'completed') {
          // Job complete - stop polling and show results
          if (pollingRef.current) {
            clearTimeout(pollingRef.current);
            pollingRef.current = null;
          }

          setUnlockJobId(jobId);
          // Remembered BEFORE currentJobId is cleared, and only when something
          // is actually locked: an ungated result needs no recovery path.
          if ((data.lockedMatches ?? 0) > 0) rememberGatedJob(jobId);
          setJobId(null); // Clear localStorage

          // Check if we need to merge with an existing lookup
          const pendingMergeLookupId = localStorage.getItem(
            'pendingMergeLookupId'
          );
          // setJobId(null) retires the poll effect. A merge still belongs
          // to this lookup until new input, a reset or a cancellation.
          if (pendingMergeLookupId) {
            localStorage.removeItem('pendingMergeLookupId');

            // Fetch existing results and merge
            try {
              const existingRes = await fetch(
                `/api/history/${pendingMergeLookupId}`
              );
              if (superseded()) return;
              if (existingRes.ok) {
                const existingData = await existingRes.json();
                if (superseded()) return;
                const existingResults: WalletSocialResult[] =
                  existingData.results || [];
                const newResults: WalletSocialResult[] = data.results || [];

                // Merge results (new takes precedence, merge sources)
                const resultMap = new Map<string, WalletSocialResult>();
                existingResults.forEach((r) =>
                  resultMap.set(r.wallet.toLowerCase(), r)
                );
                newResults.forEach((r) => {
                  const key = r.wallet.toLowerCase();
                  const existing = resultMap.get(key);
                  if (existing) {
                    // Merge sources.
                    //
                    // Through `asSourceList` on both sides, because spreading
                    // this field is only safe once something has established
                    // it is a list. A `source` column in an uploaded CSV used
                    // to land here as a comma-joined string, and spreading a
                    // string spreads its characters, so the merged set became
                    // single letters with no error anywhere. The writer is
                    // fixed in lib/job-processor.ts; a job that ran before
                    // that fix can still be loaded from history.
                    const mergedSources = [
                      ...new Set([
                        ...asSourceList(existing.source),
                        ...asSourceList(r.source),
                      ]),
                    ];
                    resultMap.set(key, {
                      ...existing,
                      ...r,
                      source: mergedSources,
                    });
                  } else {
                    resultMap.set(key, r);
                  }
                });
                const mergedResults = Array.from(resultMap.values());

                // Update the lookup in the database.
                //
                // The response is checked rather than fired and forgotten. A
                // rejected save used to leave the merged list on screen looking
                // saved, and it survived until the next reload took it away
                // with no explanation. Showing the new addresses without the
                // old ones is the honest failure: it matches what is stored.
                const saved = await fetch(
                  `/api/history/${pendingMergeLookupId}`,
                  {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ results: mergedResults }),
                  }
                );

                if (superseded()) return;
                if (saved.ok) {
                  setMergeWarning(null);
                  setResults(mergedResults);
                } else {
                  const reason = await saved.json().catch(() => null);
                  if (superseded()) return;
                  console.error('Merge save rejected:', reason);
                  setMergeWarning(
                    reason?.error ||
                      'These addresses were resolved, but could not be added to the saved lookup.'
                  );
                  setResults(data.results || []);
                }
              } else {
                // Fallback to just showing new results
                setResults(data.results || []);
              }
            } catch (err) {
              if (superseded()) return;
              console.error('Failed to merge results:', err);
              setResults(data.results || []);
            }
          } else {
            setResults(data.results || []);
          }

          setCacheHits(data.stats.cacheHits || 0);
          setProgress((prev) => ({
            ...prev,
            status: 'complete',
            processed: data.progress.total,
          }));
          // The name decided at submit (but no ID means no edit/add
          // addresses until loaded from history). A merge keeps the name of
          // the lookup it merged into.
          if (!pendingMergeLookupId) {
            setCurrentLookupName(submittedNameRef.current);
          }
          setState('complete');

          // Send browser notification if enabled
          if (notifyOnComplete) {
            const permissionStatus = getPermissionStatus();
            if (permissionStatus === 'granted') {
              sendNotification('Lookup complete', {
                // "X", never "Twitter", in anything a person reads; a
                // notification and a tab title are copy too.
                body: `Found ${data.stats.twitterFound} 𝕏 and ${data.stats.farcasterFound} Farcaster accounts from ${data.progress.total} wallets`,
              });
            } else {
              console.log(
                'Notification permission not granted:',
                permissionStatus
              );
            }

            // Also update page title as a reliable fallback (works when tab is backgrounded)
            const originalTitle = document.title;
            document.title = `✓ Lookup complete: ${data.stats.twitterFound} 𝕏, ${data.stats.farcasterFound} Farcaster`;
            // Reset title when user focuses the window
            const resetTitle = () => {
              document.title = originalTitle;
              window.removeEventListener('focus', resetTitle);
            };
            window.addEventListener('focus', resetTitle);
            // Also reset after 30 seconds in case they don't switch back
            setTimeout(() => {
              if (document.title.startsWith('✓')) {
                document.title = originalTitle;
              }
            }, 30000);
          }
          return;
        } else if (data.status === 'failed') {
          // Job failed - stop polling and show error
          if (pollingRef.current) {
            clearTimeout(pollingRef.current);
            pollingRef.current = null;
          }

          setJobId(null); // Clear localStorage
          setError(data.error || 'Job failed');
          setProgress((prev) => ({ ...prev, status: 'error' }));
          setState('error');
          return;
        }
        // If still pending/processing, schedule next poll with adaptive interval
        scheduleNextPoll();
      } catch (err) {
        if (stopped || superseded()) return;
        console.error('Poll error:', err);
        consecutiveErrorsRef.current++;
        // Exponential backoff for errors: 2s, 4s, 8s, 16s, cap at 30s
        pollIntervalRef.current = Math.min(
          2000 * Math.pow(2, consecutiveErrorsRef.current - 1),
          30000
        );
        scheduleNextPoll();
      }
    };

    // Schedule next poll with adaptive interval (using setTimeout for dynamic timing)
    const scheduleNextPoll = () => {
      if (pollingRef.current) {
        clearTimeout(pollingRef.current);
      }
      pollingRef.current = setTimeout(
        pollJobStatus,
        pollIntervalRef.current
      ) as unknown as NodeJS.Timeout;
    };

    // Poll immediately, then use adaptive interval
    pollJobStatus();

    return () => {
      stopped = true;
      if (pollingRef.current) {
        clearTimeout(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [jobId, state, notifyOnComplete]);

  // Animate progress counter smoothly toward real value
  useEffect(() => {
    if (state !== 'processing') {
      setDisplayedProcessed(progress.processed);
      return;
    }

    // If we're behind the real progress, animate toward it
    if (displayedProcessed < progress.processed) {
      const diff = progress.processed - displayedProcessed;
      const increment = Math.max(1, Math.ceil(diff / 20)); // Catch up in ~20 frames

      const timer = setTimeout(() => {
        setDisplayedProcessed((prev) =>
          Math.min(prev + increment, progress.processed)
        );
      }, 50); // 20fps animation

      return () => clearTimeout(timer);
    }
  }, [displayedProcessed, progress.processed, state]);

  const handleCancel = useCallback(() => {
    lookupVersion.current += 1;
    // Stop polling
    if (pollingRef.current) {
      clearTimeout(pollingRef.current);
      pollingRef.current = null;
    }
    setJobId(null);
    setProgress((prev) => ({ ...prev, status: 'cancelled' }));
    setState('ready');
  }, []);

  // Reverse results land in the same `results` state as a forward lookup, so
  // the table, stats cards and CSV export all work unchanged. The only thing
  // that differs is the truncation notice.
  const handleReverseResults = useCallback(
    (
      reverseResults: WalletSocialResult[],
      label: string,
      meta: ReverseMeta,
      lookupId: string | null
    ) => {
      clearResultDetails();
      setResults(reverseResults);
      setExtraColumns([]);
      setOriginalData({});
      // Saved server-side, so the rename and add-addresses controls work on it
      // exactly as they do for a forward lookup.
      setCurrentLookupId(lookupId);
      setCurrentLookupName(`Wallets for ${label}`);
      setReverseMeta(meta);
      setError(null);
      setState({ replace: 'complete' });
    },
    [clearResultDetails]
  );

  const handleReset = useCallback(() => {
    // Stop any active polling
    if (pollingRef.current) {
      clearTimeout(pollingRef.current);
      pollingRef.current = null;
    }
    setStartTime(null);
    setShowApiExample(false);
    setWallets([]);
    setOriginalData({});
    setExtraColumns([]);
    setResults([]);
    setError(null);
    clearResultDetails();
    setSourceFileName(null);
    setScanDepth('deep');
    setShowPasteInput(false);
    setPasteText('');
    setCurrentLookupId(null);
    setCurrentLookupName(null);
    setProgress({
      total: 0,
      processed: 0,
      twitterFound: 0,
      farcasterFound: 0,
      status: 'idle',
    });
    setState({ replace: 'upload' });
  }, [clearResultDetails]);

  const handleLoadHistory = useCallback(
    (
      loadedResults: WalletSocialResult[],
      lookupId?: string,
      lookupName?: string | null,
      enrichedWalletsArray?: string[],
      gatedJobId?: string | null
    ) => {
      // Opening a saved lookup supersedes any remembered gated one, which is
      // otherwise restored on the next mount and paints over this.
      forgetGatedJob();
      // Show results immediately
      setResults(loadedResults);
      // A gated saved lookup carries the job its unlock is keyed on.
      setUnlockJobId(gatedJobId ?? null);
      setUnlockError(null);
      setExtraColumns([]);
      setCacheHits(0);
      setCurrentLookupId(lookupId || null);
      // A saved lookup with no name is named by its size, as the history card
      // names it, so the two agree and neither falls back to a generic noun.
      setCurrentLookupName(
        lookupName || `${loadedResults.length.toLocaleString()} wallets`
      );
      setEnrichedWallets(
        new Set(enrichedWalletsArray?.map((w) => w.toLowerCase()) || [])
      );
      // The notice belonged to a different run; it must not follow a lookup
      // the user has just opened from history.
      setMergeWarning(null);
      // A saved lookup carries its rows but not the truncation metadata, which
      // only ever existed in memory. Leaving a stale banner up would claim
      // "showing 100 of N" over a list that is no longer that query's result.
      setReverseMeta(null);
      setState('complete');

      // Check for results that have farcaster username but no fc_fid
      const version = lookupVersion.current;
      const needsFidEnrichment = loadedResults.filter(
        (r) => r.farcaster && !r.fc_fid
      );

      // Enrich FIDs in background (don't block UI)
      if (needsFidEnrichment.length > 0) {
        setEnrichingFids(true);

        const enrichFids = async () => {
          try {
            const usernames = needsFidEnrichment.map((r) => r.farcaster!);
            const BATCH_SIZE = 100;
            const allFids: Record<string, number> = {};

            // Process batches in parallel (max 3 concurrent)
            const batches: string[][] = [];
            for (let i = 0; i < usernames.length; i += BATCH_SIZE) {
              batches.push(usernames.slice(i, i + BATCH_SIZE));
            }

            const CONCURRENT = 3;
            for (let i = 0; i < batches.length; i += CONCURRENT) {
              const concurrentBatches = batches.slice(i, i + CONCURRENT);
              const responses = await Promise.all(
                concurrentBatches.map((batch) =>
                  fetch('/api/enrich-fids', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ usernames: batch }),
                  })
                    .then((r) => (r.ok ? r.json() : null))
                    .catch(() => null)
                )
              );

              if (version !== lookupVersion.current) return;
              for (const data of responses) {
                if (data?.fids) {
                  Object.assign(allFids, data.fids);
                }
              }
            }

            // Update results with enriched FIDs
            if (Object.keys(allFids).length > 0) {
              setResults((prev) =>
                prev.map((r) => {
                  if (r.farcaster && !r.fc_fid) {
                    const fid = allFids[r.farcaster.toLowerCase()];
                    if (fid) {
                      return { ...r, fc_fid: fid };
                    }
                  }
                  return r;
                })
              );
            }
          } catch (err) {
            console.error('Failed to enrich FIDs:', err);
          } finally {
            if (version === lookupVersion.current) setEnrichingFids(false);
          }
        };

        // Run in background
        enrichFids();
      }
    },
    []
  );

  /**
   * `/?lookup=<id>` opens a saved lookup.
   *
   * This is what replaced the homepage's saved-lookups card. The list lives on
   * `/dashboard` now, and a list whose rows cannot open anything is not a
   * list, so the rows link here. It is also the thing this page was missing:
   * results were in-app state with no URL, which is why a row used to have to
   * scroll somebody to a card on this page rather than open anything.
   *
   * Same shape as the contract deep link above and for the same reason: the
   * page is statically rendered, so this reads `window.location` in an effect
   * rather than through `useSearchParams`, which would force a Suspense
   * boundary and push the whole route to dynamic for one query string.
   *
   * It does NOT clear the URL, and that is the difference from the contract
   * link. There the value is a payload that must not replay; here it IS the
   * address of the thing on screen, so a refresh should reopen it and the link
   * should survive being copied. Nothing leaks by keeping it: `/api/history/[id]`
   * is session-scoped and answers 404 for a lookup that is missing and for one
   * that is not yours, without distinguishing them.
   */
  const lookupDeepLinkRead = useRef(false);
  /**
   * True from the moment a `lookup=` arrival is recognized until its fetch
   * settles. The clearing effect below reads it so a deep link is not stripped
   * from the URL before the thing it names has had a chance to open.
   */
  const lookupDeepLinkPending = useRef(
    typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('lookup')
  );

  useEffect(() => {
    if (lookupDeepLinkRead.current) return;
    // Wait for the session. History is session-scoped, so firing before
    // `useAuth` resolves asks for a lookup as nobody and gets a 401.
    if (authLoading) return;
    lookupDeepLinkRead.current = true;

    const id = new URLSearchParams(window.location.search).get('lookup');
    if (!id) return;

    lookupDeepLinkPending.current = true;
    let cancelled = false;
    fetch(`/api/history/${id}`, { signal: historyRequest.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('not found'))))
      .then((data) => {
        lookupDeepLinkPending.current = false;
        if (cancelled) return;
        historyRequest.signal.throwIfAborted();
        handleLoadHistory(
          data.results,
          id,
          data.name ?? null,
          data.enrichedWallets ?? [],
          data.jobId ?? null
        );
      })
      .catch(() => {
        if (cancelled) return;
        // Settled, so the clearing effect may drop the parameter: nothing was
        // opened, so the URL must stop claiming otherwise.
        lookupDeepLinkPending.current = false;
        // Cleared here rather than left to the effect below: a failure changes
        // no state, so that effect would not re-run and the URL would go on
        // naming a lookup that never opened.
        forgetLookupParam();
        // A lookup that is gone, or was never yours, leaves the page as it
        // was: the upload view, which is a working page rather than an error.
        // Saying more would distinguish "not found" from "not yours", which
        // the endpoint deliberately does not.
      });
    return () => {
      cancelled = true;
    };
  }, [authLoading, handleLoadHistory, historyRequest]);

  /**
   * And it stops naming one the moment one is not on screen.
   *
   * This is the other half of not clearing the parameter on read. An address
   * that outlives the thing it addresses is worse than no address at all: the
   * mount restore bails on `lookup=` by design, so a stale one makes the next
   * refresh reopen a lookup somebody had moved on from instead of resuming the
   * job they had started.
   *
   * Keyed on `currentLookupId`, which is the one value that means "the results
   * on this screen are that saved lookup". Not on a list of exits: the first
   * version called a helper from three of them and review found a fourth the
   * same day, with two more behind it. A list of the ways to leave a screen is
   * never finished; the condition for being on it is.
   *
   * It is not keyed on `state` either, which the version before this one got
   * wrong: growing a lookup goes to `processing` and is still that lookup, so
   * a `state === 'complete'` term dropped the URL of the thing still on
   * screen. `currentLookupId` survives the merge and says so.
   *
   * That only works because a new run now clears the id, which it did not
   * before. The variable claimed to mean this and did not: after viewing a
   * saved lookup and starting another, it kept pointing at the old one, which
   * left Rename and Add addresses bound to a lookup nobody was looking at.
   *
   * `lookupDeepLinkPending` starts true when the URL arrives carrying the
   * parameter, read during the first render rather than in an effect. It has
   * to: this effect runs on mount, the deep-link effect waits for the session
   * first, and a flag set there would be set too late. The earlier version was
   * exactly that, and it deleted the parameter before anything could read it,
   * which made every dashboard row a silent no-op: the bug this whole change
   * exists to fix, reintroduced by its fix.
   */
  useEffect(() => {
    if (lookupDeepLinkPending.current) return;
    if (currentLookupId) return;
    forgetLookupParam();
  }, [currentLookupId]);

  // Handle adding addresses to existing lookup
  const handleAddToLookup = useCallback(
    async (lookupId: string, newAddresses: string[]) => {
      if (newAddresses.length === 0) return;

      // Set up for processing the new addresses
      setWallets(newAddresses);
      setOriginalData({});
      setExtraColumns([]);
      // The cap notice described the reverse query, not this grown list. Once
      // addresses are added the row count no longer matches what it claims.
      setReverseMeta(null);
      const version = ++lookupVersion.current;
      setState({ replace: 'processing' });
      setResults([]);
      // A retry is a fresh attempt, so the previous verdict must not survive it.
      setMergeWarning(null);
      setCacheHits(0);
      setJobId(null);
      setDisplayedProcessed(0);
      setStartTime(Date.now());
      setProgress({
        total: newAddresses.length,
        processed: 0,
        twitterFound: 0,
        farcasterFound: 0,
        status: 'processing',
        message: 'Submitting job…',
      });

      try {
        // Submit job for new addresses only (don't save to history, we'll merge)
        const response = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            wallets: newAddresses,
            originalData: {},
            saveToHistory: false, // Don't save - we'll merge
            ...scanDepthOptions(scanDepth),
            userId: getUserId(),
            sessionId: getSessionId(),
            email: userEmail || undefined,
          }),
        });

        if (!response.ok) {
          const errorData = await response.json();
          if (version !== lookupVersion.current) return;
          if (isLookupForm(window.location.hash)) {
            setState('ready');
            return;
          }
          if (errorData.upgradeRequired) {
            handleOpenUpgradeModal('deep-scan');
            setState('ready');
            return;
          }
          // Handle rate limit response
          if (response.status === 429) {
            setRateLimitMessage(
              errorData.error ||
                `Rate limit exceeded. Sign in for ${FREE_MATCHES_PER_WINDOW} free matches in a rolling ${FREE_WINDOW_DAYS}-day window.`
            );
            setShowAuthModal(true);
            setState('ready');
            return;
          }
          throw new Error(errorData.error || `HTTP error: ${response.status}`);
        }

        const { jobId: newJobId } = await response.json();
        if (version !== lookupVersion.current) return;
        // No job started (see submitJob): back to the list, nothing to poll.
        if (typeof newJobId !== 'string') {
          setState('ready');
          return;
        }

        setJobId(newJobId);
        localStorage.setItem('pendingMergeLookupId', lookupId);
        setProgress((prev) => ({
          ...prev,
          message: 'Job queued: processing will start shortly…',
        }));
      } catch (err) {
        if (version !== lookupVersion.current) return;
        console.error('Job submission error:', err);
        setError(err instanceof Error ? err.message : 'Failed to submit job');
        setProgress((prev) => ({ ...prev, status: 'error' }));
        setState('error');
      }
    },
    [scanDepth, userEmail, handleOpenUpgradeModal]
  );

  // Handle creating new lookup from modal
  const handleCreateNewFromModal = useCallback((addresses: string[]) => {
    if (addresses.length === 0) return;
    setWallets(addresses);
    setOriginalData({});
    setExtraColumns([]);
    // These describe where the PREVIOUS wallet list came from. Leaving them set
    // makes the next lookup claim the contract it no longer contains, and the
    // admin Source column then names the wrong token.
    setInputSource('text_input');
    setSourceContract(null);
    setSourceFileName(null);
    setState({ replace: 'ready' });
  }, []);

  // Handle importing wallets from contract address
  const handleContractImport = useCallback(
    (importedWallets: string[], source: ImportedContract) => {
      if (importedWallets.length === 0) return;
      clearResultDetails();
      setCurrentLookupId(null);
      setCurrentLookupName(null);
      setWallets(importedWallets);
      /**
       * Feed the bag sizes in as a "Bag" column rather than as a new field.
       *
       * `/api/lookup` already finds a holdings column by name in `originalData`
       * and parses it into `result.holdings`, which the table already renders and
       * sorts and the priority score already uses. Naming the column is the whole
       * integration; a second path for the same number would be a second thing to
       * keep in step.
       *
       * EVERY wallet carries the key, and an unmeasured one carries an empty
       * string. The map must not be sparse: `/api/lookup` detects the holdings
       * column from the keys of the FIRST wallet alone, so a first wallet with no
       * measured balance would leave it finding no column at all and silently
       * dropping every bag in the import, hiding the column and sending priority
       * scoring back to treating holdings as 1.
       *
       * An empty string is not a zero. `parseHoldingsValue` returns null for it
       * and the caller skips it before parsing, so an unmeasured wallet still
       * ends up with no holdings rather than a confident 0.
       */
      const bags = source.balances;
      setOriginalData(
        bags
          ? Object.fromEntries(
              importedWallets.map((w) => {
                const key = w.toLowerCase();
                const bag = bags[key];
                return [
                  key,
                  { Bag: typeof bag === 'number' ? String(bag) : '' },
                ];
              })
            )
          : {}
      );
      setExtraColumns([]);
      setInputSource('contract_import');
      setSourceContract(source);
      setSourceFileName(null);
      setState({ replace: 'ready' });
    },
    [clearResultDetails]
  );

  // Handle saving the lookup name
  const handleSaveLookupName = useCallback(async () => {
    if (!currentLookupId) return;
    const version = lookupVersion.current;

    try {
      const res = await fetch(`/api/history/${currentLookupId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editNameValue }),
      });

      if (res.ok && version === lookupVersion.current) {
        setCurrentLookupName(editNameValue || null);
        setIsEditingName(false);
      }
    } catch (err) {
      console.error('Failed to save lookup name:', err);
    }
  }, [currentLookupId, editNameValue, setIsEditingName]);

  // Handle opening add addresses from results view
  const handleAddAddressesFromResults = useCallback(async () => {
    if (!currentLookupId) return;

    // Use current results as the existing wallets
    const existingWallets = results.map((r) => r.wallet);
    setAddAddressesLookupId(currentLookupId);
    setAddAddressesExistingWallets(existingWallets);
    setShowAddAddressesModal(true);
  }, [currentLookupId, results]);

  return (
    <PageShell onBrandClick={handleReset}>
      {/* Owns its own bottom spacing. It used to sit in the header, where the
          separation came from main's py-12 below it; as a sibling inside main
          there is nothing between it and the upload UI. It no longer draws a
          rule of its own: that rule stopped at the container edge while the
          shell's ran edge to edge on every other page, and the shell's is the
          one that stays. */}
      <div className="mb-6 grid gap-3 border-b border-border pb-4 lg:grid-cols-[1fr_auto] lg:gap-x-8 lg:gap-y-2">
        <h1 className="text-balance text-3xl font-extralight leading-tight tracking-[var(--tracking-display)]">
          Find{' '}
          <em className="font-semibold not-italic text-accent-brand">
            <span className="sr-only">X</span>
            <span aria-hidden="true" className="before:content-['𝕏']" /> and
            Farcaster
          </em>{' '}
          profiles by wallet
        </h1>
        <div className="flex flex-col gap-4 lg:contents">
          <p className="max-w-[58ch] text-base font-light leading-snug tracking-[var(--tracking-lead)] text-muted-foreground lg:col-start-1 lg:row-start-2">
            Match Ethereum and other EVM wallet addresses to Twitter handles and
            Farcaster usernames. Export a CSV or use the API.
          </p>
          {/* Keep proof beside the complete headline block, not below it. */}
          <dl className="grid grid-cols-3 items-start gap-x-4 gap-y-4 sm:gap-x-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center">
            <div className="flex flex-col">
              <dt className="mt-1 text-xs text-muted-foreground">
                wallets indexed
              </dt>
              <dd className="order-first ml-0 text-2xl font-extralight tabular-nums tracking-[var(--tracking-title)] text-foreground">
                <RollingNumber value={indexedWallets ?? INDEXED_WALLETS_PLUS} />
              </dd>
              {newWallets !== null && newWallets > 0 && (
                <dd
                  className="ml-0 mt-1 text-xs text-attested"
                  title="Addresses first added to the graph in the past 7 days that currently have at least one indexed identity. Refreshed hourly; excludes updates to older addresses."
                >
                  +{newWallets.toLocaleString('en-US')} added ·{' '}
                  <span className="whitespace-nowrap">7 days</span>
                </dd>
              )}
            </div>
            <Figure
              value={
                <RollingNumber
                  value={
                    linkedWallets?.x ?? WALLETS_WITH_X.replace(' million', 'M')
                  }
                />
              }
              label="wallets linked to 𝕏"
            />
            <Figure
              value={
                <RollingNumber
                  value={
                    linkedWallets?.farcaster ??
                    FARCASTER_WALLETS.replace(' million', 'M')
                  }
                />
              }
              label="linked to Farcaster"
            />
          </dl>
        </div>
      </div>

      {/* Add Addresses Modal */}
      {addAddressesLookupId && (
        <AddAddressesModal
          open={showAddAddressesModal}
          onOpenChange={setShowAddAddressesModal}
          lookupId={addAddressesLookupId}
          existingWallets={addAddressesExistingWallets}
          onAddToLookup={handleAddToLookup}
          onCreateNewLookup={handleCreateNewFromModal}
        />
      )}

      {/* Auth Modal for rate limit prompts */}
      <AuthModal
        open={showAuthModal}
        onOpenChange={(open) => {
          setShowAuthModal(open);
          if (!open) setRateLimitMessage(null);
        }}
      />

      {/* Contract Import Modal (needs credits: included in every pack, gated
          on `entitled` where the card is clicked) */}
      <ContractImportModal
        open={showContractImportModal}
        // Closing drops the deep link, so a later manual open starts blank
        // rather than re-filling a contract the person has already dismissed.
        onOpenChange={(next) => {
          setShowContractImportModal(next);
          if (!next) setDeepLinkContract(null);
        }}
        onImport={handleContractImport}
        initialAddress={deepLinkContract?.address}
        initialChain={deepLinkContract?.chain}
      />

      {/* Farcaster DM Modal. Offered to any entitled account; see the state
          declaration. */}
      <FarcasterDMModal
        open={showFarcasterDMModal}
        onOpenChange={setShowFarcasterDMModal}
        results={results}
      />

      <div className="space-y-6">
        {/* The X list outcome, first in the stack and outside every state
            branch, because the person it is for arrives from somewhere else
            and lands at the top of the page.

            It used to sit inside the `complete` branch, beside the results it
            describes, which reads correctly and cannot work: the callback
            returns from x.com to the site root, and the page boots there in
            `upload` with `results` empty, so the branch holding this never
            rendered and the `x_list` parameter was never read. A list job runs
            for about sixteen minutes and then reported nothing to anybody, on
            every run, because the one component that reports it was mounted
            behind state the round trip had already discarded.

            Mounting it unconditionally is necessary and was not sufficient:
            below the upload branch it renders under the hero, the three input
            methods, the starter collections, the reverse lookup, the recent
            wins, which is off the bottom of a screen
            somebody has just been returned to the top of. Above them it is the
            first thing on the page, which is what the original comment asked
            for when it said "above the stats".

            Nothing else moves: it reads the same parameters, still strips them
            once read, and still renders nothing when there is no outcome in
            the URL, which is every other visit. */}
        <XListStatus />

        {/* Upload State */}
        {state === 'upload' && (
          <div className="space-y-6">
            {/* The three input methods as peers. Contract import shows locked
                  rather than hidden on accounts without credits, so the layout
                  is stable and the feature is discoverable before it is
                  bought. */}
            {/* The lookup widget: ONE card holding the drop target, the
                alternates and, when open, the paste panel, the way a swap
                widget is one object. The pieces used to be a bare picker
                above a separate paste Card: two surfaces for one decision. */}
            <Card
              id="bulk-lookup"
              className="scroll-mt-6 gap-6 p-4 sm:p-6 lg:grid lg:grid-cols-[1.35fr_1fr] lg:gap-8"
            >
              <div className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">Look up a wallet list</h2>
                  <Button asChild variant="link" size="inline">
                    <Link href="/wallet-to-social-api" prefetch={false}>
                      Bulk lookup API{' '}
                      <ArrowRight className="size-4" aria-hidden />
                    </Link>
                  </Button>
                </div>
                <InputMethodPicker
                  key={form}
                  onFileLoaded={handleFileLoaded}
                  onPasteClick={handlePasteToggle}
                  pasteActive={showPasteInput}
                  // Yielding to open dialogs is handled inside the component by
                  // asking the DOM, not enumerated here: dialogs also open from
                  // the access banner, which this file does
                  // not track, and any list would go stale on the next one added
                  contractLocked={!entitled}
                  onContractClick={handleContractCardClick}
                />

                {/* Paste panel, opened by the middle pill. Inside the widget
                  card rather than a Card of its own. */}
                {showPasteInput && (
                  <div className="flex flex-col gap-4 text-left">
                    <Textarea
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      aria-label="Wallet addresses"
                      placeholder={
                        'Paste wallet addresses in any format\n0x1234…, 0xabcd…\nor one per line\nor mixed with other text'
                      }
                      rows={7}
                      className="font-mono text-sm"
                    />
                    {/* Stacks on a phone, the same shape as the ready panel
                      below: at 375px the count broke into three lines beside
                      the buttons. */}
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      {/* aria-live, so the count's updates are announced as the
                        paste changes rather than only repainted. */}
                      <span
                        aria-live="polite"
                        className="text-sm text-muted-foreground"
                      >
                        {countValidAddresses(pasteText)} valid addresses
                        detected
                      </span>
                      <div className="flex gap-2 self-end sm:self-auto">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setShowPasteInput(false);
                            setPasteText('');
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          onClick={handlePasteAddresses}
                          disabled={countValidAddresses(pasteText) === 0}
                        >
                          Load addresses
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
                <p className="text-sm text-muted-foreground">
                  <FreeAccountLink /> up to {FREE_MATCHES_PER_WINDOW} matches in
                  a rolling {FREE_WINDOW_DAYS}-day window, shared across the app
                  and API.
                </p>
              </div>
              <div className="border-t border-border pt-6 lg:border-t-0 lg:border-l lg:pl-8 lg:pt-0">
                <BulkExample />
              </div>
            </Card>

            {/* The single-address answer, one line under the list tool. The
                free tool page is the one built for the main search query
                ("find twitter account from wallet address"), and it shipped
                with no link to it from anywhere, so the crawl never reached
                it.
                Rendered in the upload state, which is the server render, so
                it is in the HTML a crawler reads. The link text carries the
                search words; scripts/check-invariants.ts holds it here. */}
            <p className="text-center text-sm text-muted-foreground">
              One address rather than a list?{' '}
              <Button asChild variant="link" size="inline">
                <Link href="/find-twitter-account-from-wallet-address">
                  Find the X (Twitter) account behind a wallet
                </Link>
              </Button>
              , free and without an account.
            </p>

            <IdentityHero />

            {/* Sample collections arrive after the initial scroll. Keep them
                below the form so they cannot move #reverse-lookup off screen. */}
            <ReverseLookup
              key={form}
              locked={!entitled}
              onUpgradeClick={handleOpenUpgradeModal}
              onSignInRequired={() => setShowAuthModal(true)}
              onResults={handleReverseResults}
            />

            {/* The fourth way in, and the only one that asks for nothing.
                  It sits with the three input methods rather than lower down
                  with the proof, because it is an alternative to bringing a
                  file: a signed-in account with no history saw an empty page
                  and had to go and find data before it could find out what
                  this does. */}
            {/* Named, so the zero-match panel can send somebody here.
                `scroll-mt-24` keeps the heading clear of the sticky header. */}
            <div id="starter-collections" className="scroll-mt-24">
              <StarterCollections onRun={runStarterCollection} />
            </div>

            {/* Derived from SUPPORTED_CHAINS rather than typed out, so adding
                  a chain updates the page instead of leaving stale copy behind.

                  Wrapped as flex items rather than joined on a middot, which is
                  the ruling the proof row above already carries: the joined
                  string is 410px natural and wraps at every phone width, so
                  line one ended on a dangling separator ("… Polygon · ") at
                  360, 375 and 390. One instance of that defect was fixed and
                  its twin here was not. Gaps do the separating, so the middots
                  go at every width, as they did on the proof row. */}
            <p className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {SUPPORTED_CHAINS.map((c) => (
                <span key={c}>{CHAIN_LABELS[c]}</span>
              ))}
            </p>

            <RecentWins />
          </div>
        )}

        {/* Ready State */}
        {state === 'ready' && (
          <div className="space-y-4">
            {/* The file is larger than this account may submit at once. One
                  sentence per situation, each stating the rule that actually
                  applies (see `walletLimit`), and the control that moves it:
                  sign in, buy a pack, or for a legacy cap, split the file.
                  It used to print "the free plan allows a maximum of 500",
                  which named a ladder that no longer exists. */}
            {overWalletLimit && walletLimit !== null && (
              <div className="p-4 bg-caution-tint border border-caution rounded-lg flex items-center justify-between gap-4">
                <p className="text-sm text-caution">
                  Your file has{' '}
                  <span className="font-semibold">
                    {wallets.length.toLocaleString()}
                  </span>{' '}
                  wallets.{' '}
                  {!user ? (
                    <>
                      Lookups are capped at {TIER_LIMITS.free.toLocaleString()}{' '}
                      wallets until you buy a pack. Sign in for{' '}
                      {FREE_MATCHES_PER_WINDOW} free matches every{' '}
                      {FREE_WINDOW_DAYS} days, or split the file.
                    </>
                  ) : credits.unmetered ? (
                    <>
                      This account can look up {walletLimit.toLocaleString()}{' '}
                      wallets at a time. Split the file into smaller lists to
                      run it all.
                    </>
                  ) : credits.onFreeAllowance ? (
                    walletLimit === 0 ? (
                      <>
                        The free allowance of {FREE_MATCHES_PER_WINDOW} matches
                        is used up for this {FREE_WINDOW_DAYS}-day window. Buy a
                        pack to keep going.
                      </>
                    ) : walletLimit < TIER_LIMITS.free ? (
                      // The remaining free matches, not the demo cap, are what
                      // binds here, so the sentence names them.
                      <>
                        You have {(credits.available ?? 0).toLocaleString()}{' '}
                        free matches left this window, which covers up to{' '}
                        {walletLimit.toLocaleString()} wallets at once. Buy a
                        pack to run larger lists.
                      </>
                    ) : (
                      <>
                        A free account can look up{' '}
                        {TIER_LIMITS.free.toLocaleString()} wallets at a time.
                        Buy a pack to run larger lists.
                      </>
                    )
                  ) : (
                    <>
                      You have {(credits.available ?? 0).toLocaleString()}{' '}
                      matches left, which covers up to{' '}
                      {walletLimit.toLocaleString()} wallets at once. Buy a pack
                      for more.
                    </>
                  )}
                </p>
                {!user ? (
                  <Button
                    size="sm"
                    onClick={() => setShowAuthModal(true)}
                    className="shrink-0"
                  >
                    Sign in
                  </Button>
                ) : (
                  !credits.unmetered && (
                    <Button
                      size="sm"
                      onClick={() => handleOpenUpgradeModal('limit-banner')}
                      className="shrink-0"
                    >
                      Buy credits
                    </Button>
                  )
                )}
              </div>
            )}

            {/* Two questions, asked in words rather than in pipeline terms.
                  This was four checkboxes in one wrapping row, two of which
                  ("ENS onchain lookup", "Fast mode") named implementation
                  details and pulled in opposite directions. What a person
                  actually decides here is how long to wait and whether to keep
                  the result, so those are the two things the panel asks.

                  A Card, the one top-level panel. It was a borderless
                  `bg-muted` block at p-4 beside panels that were Card and
                  panels that were a `bg-muted/30` wash with a hairline: four
                  surfaces on one page. The segmented control inside it also
                  painted itself out on a muted ground (docs/DESIGN-LANGUAGE.md,
                  "A control carries its own edge"). Card stack `gap-4`. */}
            <Card className="gap-4 p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  {/* 600, the card-title weight: this is the preflight
                      panel's title, and it sat at 500 beside 600 card titles. */}
                  <p className="font-semibold">
                    {wallets.length.toLocaleString()} wallet addresses loaded
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Estimated processing time:{' '}
                    {estimateTime(wallets.length, scanDepth)}
                  </p>
                  {extraColumns.length > 0 && (
                    <p className="text-sm text-muted-foreground">
                      Extra columns: {extraColumns.join(', ')}
                    </p>
                  )}
                  {/* What this list is likely to COST, beside what it is.

                      The preflight card answered "how long will this take"
                      and never "what will this spend", so the balance and the
                      file sat on the same screen in different units with
                      nothing bringing them together. The arithmetic already
                      existed in the buy modal, where it is applied to packs
                      for sale and never to the pack already owned, which is
                      how somebody could load 2,500 wallets against 250
                      matches and be told nothing at all.

                      `caution` because this is approaching a limit, which is
                      the half of that token's definition in CLAUDE.md that
                      had no implementation anywhere until now. It warns and
                      does not block: the estimate can be wrong in both
                      directions, and refusing a list somebody may want run
                      partially is the angrier mistake. */}
                  {overBalance && (
                    <p className="text-sm text-caution">
                      At our sample rate this list would use about{' '}
                      {likelyMatches.toLocaleString()} matches, more than the{' '}
                      {credits.available?.toLocaleString()} you hold. We will
                      run the whole list and show what your credits cover; the
                      rest stays locked until you top up.
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  onClick={handleReset}
                  className="shrink-0"
                >
                  <Swap className="h-4 w-4" aria-hidden />
                  Choose different file
                </Button>
              </div>

              <div className="space-y-4 border-t pt-4">
                {/* How long against how thorough */}
                <div className="grid gap-2 sm:grid-cols-[8rem_1fr] sm:items-start sm:gap-4">
                  <Eyebrow className="sm:pt-2.5">Scan depth</Eyebrow>
                  <div className="space-y-2">
                    <Segmented<ScanDepth>
                      ariaLabel="Scan depth"
                      value={scanDepth}
                      onChange={setScanDepth}
                      className="w-full max-w-[17rem]"
                      options={[
                        {
                          value: 'fast',
                          label: SCAN_DEPTHS.fast.label,
                          content: (
                            <>
                              <Lightning className="h-4 w-4" aria-hidden />
                              {SCAN_DEPTHS.fast.label}
                            </>
                          ),
                        },
                        {
                          value: 'deep',
                          label: SCAN_DEPTHS.deep.label,
                          content: (
                            <>
                              <Binoculars className="h-4 w-4" aria-hidden />
                              {SCAN_DEPTHS.deep.label}
                            </>
                          ),
                        },
                      ]}
                    />
                    <p className="text-xs text-muted-foreground">
                      {SCAN_DEPTHS[scanDepth].blurb}
                    </p>
                  </div>
                </div>

                {/* Keep it, and under what name */}
                <div className="grid gap-2 sm:grid-cols-[8rem_1fr] sm:items-start sm:gap-4">
                  <Eyebrow className="sm:pt-2.5">History</Eyebrow>
                  {/**
                   * Signed out, there is no checkbox, because there was
                   * nothing behind it. See `canSaveHistory`: a checked box
                   * wrote a row keyed to the anonymous browser uuid that the
                   * history route can never return, and it switched off the
                   * "export before you leave" warning while doing so.
                   *
                   * Gone rather than unchecked and disabled. An unchecked box
                   * invites a click, and a disabled one is a control removed
                   * from the tab order with no explanation attached, which is
                   * the pattern this product spent a whole pass removing. A
                   * sentence and a way to fix it says more in less space.
                   *
                   * It is also the one place in the flow where an account is
                   * obviously worth having: the visitor is about to spend a
                   * few minutes on a list and this is the moment they learn
                   * it will not survive the tab closing.
                   */}
                  {canSaveHistory ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <label
                          htmlFor="saveHistory"
                          className="flex h-control items-center gap-2 text-sm"
                        >
                          <input
                            type="checkbox"
                            id="saveHistory"
                            checked={saveToHistory}
                            onChange={(e) => setSaveToHistory(e.target.checked)}
                            className="rounded-sm"
                          />
                          Save this lookup
                        </label>
                        {saveToHistory && (
                          <Input
                            placeholder="Name it (optional)"
                            value={lookupName}
                            onChange={(e) => setLookupName(e.target.value)}
                            className="w-full max-w-xs"
                            aria-label="Lookup name"
                          />
                        )}
                      </div>
                      {!saveToHistory && (
                        <p className="text-xs text-muted-foreground">
                          Results are not kept. Export them before you leave
                          this page.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="text-sm text-muted-foreground">
                        Results are not kept when you are signed out. Export
                        them before you leave this page.
                      </p>
                      <Button
                        variant="soft"
                        size="sm"
                        onClick={() => setShowAuthModal(true)}
                      >
                        Sign in to save
                      </Button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t pt-4">
                {canNotify() && (
                  <label
                    htmlFor="notifyOnComplete"
                    className="flex items-center gap-2 text-sm text-muted-foreground"
                    title="Get a browser notification when lookup finishes"
                  >
                    <input
                      type="checkbox"
                      id="notifyOnComplete"
                      checked={notifyOnComplete}
                      onChange={async (e) => {
                        if (e.target.checked) {
                          const granted = await requestPermission();
                          setNotifyOnComplete(granted);
                          localStorage.setItem(
                            'notifyOnComplete',
                            granted.toString()
                          );
                        } else {
                          setNotifyOnComplete(false);
                          localStorage.setItem('notifyOnComplete', 'false');
                        }
                      }}
                      className="rounded-sm"
                    />
                    Notify when done
                  </label>
                )}
                <div className="flex-1" />
                {/* The view's single primary action, at the hero tier: the
                    size gap against every 34px control around it IS the
                    hierarchy ("one primary action per view, stated at a
                    different scale"), and this is the one place on the page
                    that earns it. Icon steps up with the tier. */}
                <Button size="hero" onClick={startLookup}>
                  <MagnifyingGlass className="h-5 w-5" aria-hidden />
                  Start lookup
                </Button>
              </div>
            </Card>
            <div className="space-y-4">
              <Button
                type="button"
                variant="soft"
                aria-expanded={showApiExample}
                onClick={() => setShowApiExample((open) => !open)}
              >
                {showApiExample
                  ? 'Hide API example'
                  : 'Preview matches or use the API'}
              </Button>
              {showApiExample && (
                <BatchRequest previewSource="home" wallets={wallets} />
              )}
            </div>
          </div>
        )}

        {/* The run's narration. Mounted unconditionally so it survives the
            processing-to-complete swap; see `runNarration` for why that
            matters. `role="status"` and not `alert`: a job finishing is a
            routine update, and an assertive region would cut off whatever the
            reader was in the middle of. */}
        <p role="status" className="sr-only">
          {runNarration}
        </p>

        {/* Processing State */}
        {state === 'processing' && (
          <ProgressBar
            progress={progress}
            displayedProcessed={displayedProcessed}
            timeRemaining={getTimeRemaining()}
            onCancel={handleCancel}
            scanDepth={scanDepth}
            includesEns={entitled}
          />
        )}

        {/* Error State. The tint token and a full-opacity edge, the same
            recipe as the caution panels: the red was hand-mixed from
            `destructive/10` and `destructive/20` here and in two dialogs. */}
        {state === 'error' && (
          <div
            role="alert"
            className="p-4 bg-destructive-tint border border-destructive rounded-lg"
          >
            <p className="text-destructive font-medium mb-2">Error</p>
            <p className="text-sm text-muted-foreground mb-4">
              {error || 'An unknown error occurred'}
            </p>
            <Button variant="outline" onClick={handleReset}>
              Try again
            </Button>
          </div>
        )}

        {/* Complete State */}
        {state === 'complete' && results.length > 0 && (
          <div className="space-y-6">
            {mergeWarning && (
              <div
                role="status"
                className="flex items-start gap-3 rounded-lg border border-caution bg-caution-tint p-4"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 flex-none text-caution"
                  aria-hidden
                />
                <p className="text-sm text-caution">
                  {mergeWarning} You are looking at the new addresses only, and
                  the saved lookup still holds what it held before.
                </p>
              </div>
            )}
            {/* Stacks on a phone. A row of buttons never wraps, so when the
                  viewport cannot hold the name beside the actions the two go on
                  separate lines rather than the row reflowing. */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                {/* Lookup name with edit capability */}
                {isEditingName ? (
                  /* Every control in a row resolves to `--h-ctl`: the Input
                     at its default height and the two icon Buttons at
                     `size="icon"`. They were three 32px overrides (`h-8`,
                     `h-8 w-8 p-0`), the only controls in the product at that
                     height. The icon buttons are named, since a glyph alone
                     is not a name a screen reader can announce. */
                  <div className="flex items-center gap-2">
                    <Input
                      value={editNameValue}
                      onChange={(e) => setEditNameValue(e.target.value)}
                      placeholder="Enter lookup name…"
                      aria-label="Lookup name"
                      className="max-w-xs"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveLookupName();
                        if (e.key === 'Escape') setIsEditingName(false);
                      }}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={handleSaveLookupName}
                      aria-label="Save name"
                    >
                      <Check className="h-4 w-4" aria-hidden />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setIsEditingName(false)}
                      aria-label="Cancel renaming"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </Button>
                  </div>
                ) : (
                  <div>
                    {/* The eyebrow is what says the string below it is a name you
                          set, not a section heading. A pencil beside a word does not
                          communicate "label this so you can find it later", and the
                          affordance is visible at rest because on touch there is no
                          hover to reveal it. */}
                    <Eyebrow className="mb-1">Lookup name</Eyebrow>
                    {/* gap-2, the step: 10px is not one. */}
                    <div className="flex items-center gap-2">
                      {/* Every path that reaches here sets a name; the
                          size is the last resort, never a generic noun.
                          20px takes the title tracking token; `-0.02em` was
                          a fifth value the four-step scale does not have. */}
                      <h2 className="text-xl font-semibold tracking-[var(--tracking-title)]">
                        {currentLookupName ||
                          `${results.length.toLocaleString()} wallets`}
                      </h2>
                      {/* Any signed-in owner may rename. The server allows it
                            for whoever owns the lookup, and a history you cannot
                            label is a worse product for no reason.

                            Button outline at `size="sm"`, so it resolves to
                            `--h-ctl` like every control in a row. It was a
                            hand-rolled pill whose height came from `px-2.5
                            py-1` around 12px text, about 26px, which no other
                            control in the product agreed with. The brand edge
                            and text say it acts on the name beside it. */}
                      {currentLookupId && user && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditNameValue(currentLookupName || '');
                            setIsEditingName(true);
                          }}
                          className="border-accent-brand text-accent-brand hover:bg-accent-brand-tint hover:text-accent-brand"
                        >
                          <Pencil className="h-4 w-4" aria-hidden />
                          Rename
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                {/* The window comes from the constant the cache reads, so the
                    copy cannot say 24h while the TTL says a week. */}
                {cacheHits > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {cacheHits.toLocaleString()}{' '}
                    {cacheHits === 1 ? 'result' : 'results'} from cache (
                    {CACHE_TTL_DAYS} days)
                  </p>
                )}
              </div>
              {/* One filled action, one contextual action, everything else in the
                    menu. This was up to seven buttons of equal weight in a wrapping
                    row, which gave "Export CSV" and "\u{1D54F} Share" the same emphasis and
                    ragged onto a second line. A row of buttons never wraps. */}
              <div className="flex flex-none items-center gap-2">
                {/* Hidden below sm and offered in the menu instead. A row of
                      buttons never wraps, so on a phone the row has to get
                      shorter rather than reflow: ExportButton alone is two
                      controls, and the name sits beside all of it.

                      Entitled accounts: any pack or a legacy tier. */}
                {entitled &&
                  (results.some((r) => r.fc_fid) || enrichingFids) && (
                    <Button
                      variant="outline"
                      onClick={() => setShowFarcasterDMModal(true)}
                      disabled={enrichingFids}
                      title="Send DMs to Farcaster users"
                      className="hidden sm:inline-flex"
                    >
                      <Send className="h-4 w-4" aria-hidden />
                      {enrichingFids
                        ? 'Loading FIDs…'
                        : `DM ${results.filter((r) => r.fc_fid).length.toLocaleString()}`}
                    </Button>
                  )}

                <ExportButton
                  results={results}
                  extraColumns={extraColumns}
                  entitled={entitled}
                  onUpgradeClick={handleOpenUpgradeModal}
                  lookupName={currentLookupName}
                  onExported={handleExported}
                />

                <OverflowMenu>
                  {entitled &&
                    (results.some((r) => r.fc_fid) || enrichingFids) && (
                      <div className="sm:hidden">
                        <MenuItem onClick={() => setShowFarcasterDMModal(true)}>
                          <Send className="h-4 w-4" aria-hidden />
                          DM{' '}
                          {results
                            .filter((r) => r.fc_fid)
                            .length.toLocaleString()}{' '}
                          on Farcaster
                        </MenuItem>
                      </div>
                    )}
                  {/* Growing a saved lookup is included in every pack, and the
                        server charges the added wallets against the same
                        balance. */}
                  {currentLookupId && entitled && (
                    <MenuItem onClick={handleAddAddressesFromResults}>
                      <Plus className="h-4 w-4" aria-hidden />
                      Add addresses
                    </MenuItem>
                  )}
                  {/* The list builder sits with the other things done TO a
                      result set rather than in the button row, which the rule
                      above keeps to three controls. It reads the same
                      reachable-handle derivation the export does, so the count
                      on this item and the count in the file cannot disagree. */}
                  <XListMenuItem
                    handles={reachableHandlesInPriorityOrder(results)}
                    entitled={entitled}
                    onOpen={() => setXListOpen(true)}
                    onUpgradeClick={handleOpenUpgradeModal}
                  />
                  <MenuItem onClick={handleReset}>
                    <RefreshCw className="h-4 w-4" aria-hidden />
                    New lookup
                  </MenuItem>
                  <div className="my-1 border-t border-border" />
                  <ShareButtons
                    /* One derivation, shared with StatsCards and the export,
                       so the figure on screen and the figure posted cannot
                       disagree. The four hand-rolled filters this replaces
                       counted a gated row as a miss, so hitting the gate
                       published a worse rate than the lookup achieved. */
                    counts={resultCounts}
                    asMenuItems
                  />
                </OverflowMenu>
              </div>
            </div>

            {/* Report the cap honestly. There is no pagination behind it, so
                  the rest is genuinely unreachable rather than one click away,
                  and implying otherwise would be worse than saying nothing. */}
            {reverseMeta?.truncated && (
              <div className="flex items-start gap-2 rounded-lg border border-caution bg-caution-tint p-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-caution" />
                <p className="text-xs text-caution">
                  Showing {reverseMeta.returnedCount} of{' '}
                  {reverseMeta.totalCount.toLocaleString()} wallets, ordered by
                  Farcaster reach. Need the full set?{' '}
                  <a href="mailto:help@walletlink.social" className="underline">
                    Get in touch
                  </a>
                  .
                </p>
              </div>
            )}

            {lockedMatches > 0 && (
              /**
               * The purchase moment, and it used to be dressed as a fault.
               *
               * This was `border-caution bg-caution-tint` with a warning
               * triangle and every word of its copy in `text-caution`: the
               * exact anatomy the product uses for a truncated import and a
               * stale record. Nothing here went wrong. The lookup worked, it
               * found more than the free allowance covers, and this is the one
               * screen in the product where somebody decides to pay. Telling
               * them that in amber under a warning triangle frames the best
               * outcome the product has as a problem it caused them.
               *
               * The card treatment instead, with the result stated in plain
               * foreground and only the locked figure in `caution`, which is
               * what caution is actually for: "approaching a limit"
               * (docs/DESIGN-LANGUAGE.md, Colour). The count is the limit; the
               * sentence around it is not.
               *
               * `role="status"` rather than the implicit nothing it had. It
               * appears after a job completes, which is a change a reader has
               * no other way to learn about, and it is routine rather than
               * urgent so it must not interrupt.
               */
              <div
                role="status"
                className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <Lock
                    className="mt-0.5 h-4 w-4 flex-none text-muted-foreground"
                    aria-hidden
                  />
                  <p className="text-sm">
                    This lookup found{' '}
                    <span className="font-semibold tabular-nums">
                      {(openMatches + lockedMatches).toLocaleString()}
                    </span>{' '}
                    matches.
                    {/* "Your free allowance" was hardcoded and could never be
                        true for a buyer, because until the gate applied to
                        both meters a pack job was never locked at all. Now
                        that it can be, the sentence has to name the meter that
                        actually paid, and `credits.onFreeAllowance` is the
                        same fact the server billed against. */}
                    {user
                      ? credits.onFreeAllowance
                        ? ` Your free allowance covered ${openMatches.toLocaleString()}; `
                        : ` Your credits covered ${openMatches.toLocaleString()}; `
                      : ` The first ${openMatches.toLocaleString()} are open without an account; `}
                    <span className="text-caution">
                      <span className="tabular-nums">
                        {lockedMatches.toLocaleString()}
                      </span>{' '}
                      {lockedMatches === 1 ? 'is' : 'are'} locked
                    </span>
                    .{user ? '' : ' Sign in and buy a pack to open them.'}
                  </p>
                </div>
                <Button
                  size="sm"
                  className="flex-none"
                  disabled={unlocking || !unlockJobId}
                  onClick={
                    canUnlockNow
                      ? handleUnlock
                      : () => handleOpenUpgradeModal('match_gate')
                  }
                >
                  {unlocking
                    ? 'Unlocking…'
                    : canUnlockNow
                      ? `Unlock ${lockedMatches.toLocaleString()} matches`
                      : 'Buy a pack to unlock'}
                </Button>
              </div>
            )}
            {/* A failed unlock IS a fault, and now it looks like one. It used
                to be appended to the sentence above, so the failure inherited
                whatever tone that banner happened to wear and arrived with no
                announcement at all. */}
            {lockedMatches > 0 && unlockError && (
              <InlineError>{unlockError}</InlineError>
            )}
            {/* A lookup that matched nothing explains itself, above the
                figures rather than below them: the hero says "0 found of 500
                wallets" and a reader who gets no further than that has been
                told only that the product did not work. `found`, not
                `reachable`, so a gated lookup that DID match never sees this;
                it sees the unlock banner instead. */}
            {resultCounts.found === 0 && results.length > 0 && (
              <NoMatchesFound
                total={results.length}
                /* A callback, not a hash: `#starter-collections` lives inside
                   the `upload` block, so from this screen it did not exist and
                   the click scrolled nowhere. Reset first, then scroll on the
                   next frame, once the section has actually mounted. */
                onBrowseCollections={() => {
                  handleReset();
                  requestAnimationFrame(() => {
                    document
                      .getElementById('starter-collections')
                      ?.scrollIntoView({ block: 'start' });
                  });
                }}
              />
            )}
            {/* Outside OverflowMenu deliberately: see XListAction's header.
                A dialog inside the menu panel is unmounted by the click that
                opens it, and the symptom is a menu row that does nothing. */}
            <XListDialog
              open={xListOpen}
              onOpenChange={setXListOpen}
              handles={reachableHandlesInPriorityOrder(results)}
              defaultName={lookupName}
            />
            <StatsCards results={results} />
            <ResultsTable
              results={results}
              extraColumns={extraColumns}
              entitled={entitled}
              onUpgradeClick={handleOpenUpgradeModal}
              enrichedWallets={enrichedWallets}
              holdingsLabel={
                inputSource === 'contract_import' ? 'Bag' : 'Holdings'
              }
            />
          </div>
        )}
      </div>

      {/* The answers as prose, below the tool. They existed only inside a
          script tag until now, which meant the apex stripped to about 1,100
          characters of chrome for anything that text-extracts. The copy lives
          in `lib/faq.ts` and the FAQPage JSON-LD is built from the same array,
          so the visible and structured halves cannot disagree. */}
      <HomeFaq />
    </PageShell>
  );
}
