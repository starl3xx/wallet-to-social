'use client';

import { useMemo, useRef, useState } from 'react';
import { Copy, DownloadSimple, Key, UploadSimple } from '@phosphor-icons/react';
import { EstimatePreview } from '@/components/EstimatePreview';
import { useAuth } from '@/components/AuthProvider';
import { ApiKeysModal } from '@/components/ApiKeysModal';
import { AuthModal } from '@/components/AuthModal';
import { Button, FOCUS_RING } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InlineError } from '@/components/ui/inline-error';
import { Segmented } from '@/components/ui/segmented';
import { WalletColumnPicker } from '@/components/WalletColumnPicker';
import type { ColumnChoice } from '@/lib/csv-parser';
import { parseFile } from '@/lib/file-parser';
import type { PreviewSource } from '@/lib/lookup-view';
import { ESTIMATE_MIN_WALLETS } from '@/lib/api-plans';
import {
  DEFAULT_PLAN,
  SAMPLE_WALLETS,
  prepareBatch,
  requestExample,
  type Language,
  type Operation,
} from '@/lib/batch-example';

function KeyAction() {
  const { user, isLoading } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="soft"
        disabled={isLoading}
        onClick={() => setOpen(true)}
      >
        <Key aria-hidden /> {user ? 'Open API keys' : 'Sign in for a key'}
      </Button>
      {open &&
        (user ? (
          <ApiKeysModal open onOpenChange={setOpen} tier={user.tier} />
        ) : (
          <AuthModal open onOpenChange={setOpen} next="/dashboard" />
        ))}
    </>
  );
}

function CopyCode({ code }: { code: string }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'failed'>('ready');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="soft"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setStatus('copied');
          } catch {
            setStatus('failed');
          }
        }}
      >
        <Copy aria-hidden />{' '}
        <span aria-live="polite">
          {status === 'copied' ? 'Copied' : 'Copy code'}
        </span>
      </Button>
      {status === 'failed' && (
        <InlineError>Select the code and copy it manually.</InlineError>
      )}
    </div>
  );
}

const languages: Language[] = ['Python', 'curl', 'TypeScript'];

// The guide can replace the sample with an actual file. The homepage
// already has a parsed list and renders BatchRequest directly.
export function BatchGuide() {
  const input = useRef<HTMLInputElement>(null);
  const [duplicates, setDuplicates] = useState(0);
  const [choice, setChoice] = useState<ColumnChoice>();
  const [wallets, setWallets] = useState<string[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const canChangeColumn = Boolean(choice && wallets);

  async function load(file: File) {
    setLoading(true);
    setChoice(undefined);
    setError('');
    setWallets(undefined);
    try {
      const result = await parseFile(file);
      if ('columns' in result) setChoice(result);
      else if (result.error) setError(result.error);
      else {
        setDuplicates(result.duplicates ?? 0);
        setWallets(result.rows.map((row) => row.wallet));
      }
    } catch {
      setError(
        'We could not read that file. Choose a CSV or Excel file with a wallet column.'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3" id="prepare">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="soft"
          disabled={loading}
          onClick={() => input.current?.click()}
        >
          <UploadSimple aria-hidden />{' '}
          {loading ? 'Reading file…' : 'Use my CSV or Excel file'}
        </Button>
        <input
          type="file"
          ref={input}
          accept=".csv,.xlsx"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void load(file);
          }}
        />
        {canChangeColumn && (
          <Button
            type="button"
            variant="link"
            size="inline"
            onClick={() => setWallets(undefined)}
          >
            Change column
          </Button>
        )}
        {(wallets || error) && (
          <Button
            type="button"
            variant="link"
            size="inline"
            onClick={() => {
              setWallets(undefined);
              setChoice(undefined);
              setError('');
            }}
          >
            Use sample data
          </Button>
        )}
        <p className="text-sm text-muted-foreground">
          Reading the file stays local. A preview sends only the selected wallet
          addresses.
        </p>
      </div>
      {choice && !wallets ? (
        <WalletColumnPicker
          choice={choice}
          estimateMinimum={ESTIMATE_MIN_WALLETS}
          onCancel={() => setChoice(undefined)}
          onSelect={({ rows, duplicates }) => {
            setDuplicates(duplicates ?? 0);
            // Keep the local choice until the reader cancels or replaces the
            // file. Switching columns remounts the request in estimate mode.
            setWallets(rows.map((row) => row.wallet));
          }}
        />
      ) : error ? (
        <InlineError>{error}</InlineError>
      ) : (
        !loading && (
          <BatchRequest
            key={wallets ? 'file' : 'sample'}
            previewSource="guide"
            wallets={wallets}
            duplicates={wallets ? duplicates : 0}
            canChangeColumn={canChangeColumn}
          />
        )
      )}
    </div>
  );
}

export function BatchRequest({
  previewSource,
  wallets,
  canChangeColumn = false,
  duplicates = 0,
}: {
  previewSource: PreviewSource;
  wallets?: string[];
  duplicates?: number;
  canChangeColumn?: boolean;
}) {
  const batch = useMemo(
    () => prepareBatch(wallets ?? SAMPLE_WALLETS),
    [wallets]
  );
  const [operation, setOperation] = useState<Operation>('estimate');
  const [language, setLanguage] = useState<Language>('Python');
  if (!batch)
    return (
      <InlineError>
        Check the wallet column for invalid addresses before generating an API
        request.
      </InlineError>
    );

  const { file, code } = requestExample(language, operation, !wallets);
  const estimate = operation === 'estimate';
  const tooSmall = estimate && batch.count < ESTIMATE_MIN_WALLETS;

  return (
    <Card className="min-w-0 gap-4 p-4 sm:p-6">
      <div className="grid min-w-0 gap-6 lg:grid-cols-[1fr_1.45fr] lg:gap-8">
        <div className="min-w-0 space-y-4 text-sm">
          <h2 className="text-base font-semibold">Prepare a request</h2>
          <p role="status">
            {wallets
              ? batch.total > batch.count
                ? `This example uses the first ${batch.count} of ${batch.total.toLocaleString()} distinct wallets. Split the rest into batches or use an async job.`
                : `Prepared ${batch.count} distinct wallet${batch.count === 1 ? '' : 's'}.`
              : `Start with ${batch.count} example addresses. Results depend on the current index.`}{' '}
            {duplicates > 0 &&
              `Removed ${duplicates.toLocaleString()} duplicate ${duplicates === 1 ? 'row' : 'rows'}. `}
            The JSON includes only wallet addresses.
          </p>
          {wallets && estimate && !tooSmall && (
            <EstimatePreview
              source={previewSource}
              body={batch.body}
              count={batch.count}
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <a
                download={file}
                href={`data:application/json;charset=utf-8,${encodeURIComponent(batch.body)}`}
              >
                <DownloadSimple aria-hidden /> Download JSON
              </a>
            </Button>
            <KeyAction />
          </div>
          <details className="min-w-0">
            <summary
              className={`cursor-pointer text-accent-brand ${FOCUS_RING}`}
            >
              View {file}
            </summary>
            <pre
              className="mt-2 max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs"
              tabIndex={0}
            >
              {batch.body}
            </pre>
          </details>
          <p className="text-muted-foreground">
            To run the code, create a free key under <strong>API keys</strong>{' '}
            in the account menu. Set{' '}
            <code className="wrap-anywhere">WALLETLINK_API_KEY</code> in your
            local environment. Save the download as{' '}
            <code className="wrap-anywhere">{file}</code> in a new folder, then
            run the code there. Keep your key out of browser code.
          </p>
          <p className="text-muted-foreground">
            Each API key call uses {batch.count} of the default{' '}
            {DEFAULT_PLAN.requestsPerMinute} rate units per minute.
            {batch.count * 2 > DEFAULT_PLAN.requestsPerMinute &&
              ' Wait for the rate window to reset between calls.'}
          </p>
        </div>
        <div className="min-w-0 space-y-3">
          <Segmented<Operation>
            ariaLabel="Request type"
            className="w-full"
            value={operation}
            onChange={setOperation}
            options={[
              { value: 'estimate', label: 'Estimate', content: 'Estimate' },
              {
                value: 'batch',
                label: 'Batch lookup',
                content: 'Batch lookup',
              },
            ]}
          />
          <div aria-live="polite">
            <h3 className="font-mono text-sm">POST /api/v1/{operation}</h3>
            {tooSmall ? (
              <p className="mt-2 text-sm">
                An estimate needs {ESTIMATE_MIN_WALLETS} distinct addresses.{' '}
                {canChangeColumn
                  ? 'Choose a different column or load a larger list.'
                  : 'Use a larger list for a free estimate.'}{' '}
                Select Batch lookup to see the metered request.
              </p>
            ) : (
              <p
                className={`mt-1 text-sm ${estimate ? 'text-muted-foreground' : 'text-caution'}`}
              >
                {estimate
                  ? 'Returns counts only. No match credits spent.'
                  : 'Running this code spends one match credit per wallet with X or Farcaster. Review your file before running it.'}
              </p>
            )}
          </div>
          {!tooSmall && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Segmented<Language>
                  ariaLabel="Code language"
                  className="w-full max-w-[20rem]"
                  value={language}
                  onChange={setLanguage}
                  options={languages.map((value) => ({
                    value,
                    label: value,
                    content: value,
                  }))}
                />
                <CopyCode key={code} code={code} />
              </div>
              <pre
                className="max-w-full overflow-auto rounded-lg bg-muted p-4 font-mono text-xs leading-relaxed"
                tabIndex={0}
                aria-label={`${language} example`}
              >
                <code>{code}</code>
              </pre>
              {language === 'TypeScript' && (
                <p className="text-xs text-muted-foreground">
                  Run as a Node.js ES module with fetch support.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
