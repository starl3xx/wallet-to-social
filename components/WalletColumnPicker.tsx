'use client';

import { Button, FOCUS_RING } from '@/components/ui/button';
import type { ColumnChoice, ParseResult } from '@/lib/csv-parser';

interface Props {
  choice: ColumnChoice;
  onSelect: (result: ParseResult) => void;
  onCancel: () => void;
  disabled?: boolean;
  estimateMinimum?: number;
}

export function WalletColumnPicker({
  choice,
  onSelect,
  onCancel,
  disabled,
  estimateMinimum,
}: Props) {
  return (
    <fieldset disabled={disabled} className="mt-4 min-w-0 space-y-2">
      <legend className="font-semibold">
        Which column contains your wallets?
      </legend>
      <p className="text-sm text-muted-foreground">
        Choose a column on this device. No lookup runs yet. For duplicates we
        keep the last row.
      </p>
      <div className="grid max-h-72 gap-2 overflow-y-auto p-1">
        {choice.columns.map(({ index, label, valid, distinct, examples }) => {
          const duplicates = valid - distinct;
          return (
            <button
              key={index}
              type="button"
              className={`min-w-0 rounded-lg border border-border bg-surface-raised p-4 text-left transition-control hover:border-accent-brand hover:bg-accent-brand-tint ${FOCUS_RING}`}
              onClick={() => onSelect(choice.select(index))}
            >
              <span className="block break-all text-sm font-semibold">
                <span className="text-muted-foreground">
                  Column {index + 1} ·{' '}
                </span>
                {label}
              </span>
              <span className="mt-1 block text-sm tabular-nums">
                <strong className="font-semibold text-accent-brand">
                  {distinct.toLocaleString()} distinct
                </strong>{' '}
                · {valid.toLocaleString()} valid · {duplicates.toLocaleString()}{' '}
                {duplicates === 1 ? 'duplicate' : 'duplicates'}
              </span>
              <span className="mt-1 block break-words font-mono text-xs text-muted-foreground">
                {examples.join(', ')}
              </span>
              {estimateMinimum !== undefined && distinct < estimateMinimum && (
                <span className="mt-2 block text-sm text-caution">
                  Below the estimate minimum of {estimateMinimum} distinct
                  addresses.
                </span>
              )}
            </button>
          );
        })}
      </div>
      <Button type="button" variant="link" size="inline" onClick={onCancel}>
        Cancel file
      </Button>
    </fieldset>
  );
}
