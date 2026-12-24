'use client';

import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
} from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { FileUpload } from '@/components/FileUpload';
import { WalletColumnPicker } from '@/components/WalletColumnPicker';
import { InlineError } from '@/components/ui/inline-error';
import type { ColumnChoice } from '@/lib/csv-parser';
import { parseFile } from '@/lib/file-parser';
import { CircleNotch as Loader2, Plus, FileText } from '@phosphor-icons/react';

interface AddAddressesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lookupId: string;
  existingWallets: string[];
  onAddToLookup: (lookupId: string, newAddresses: string[]) => void;
  onCreateNewLookup: (addresses: string[]) => void;
}

// Extract all valid Ethereum addresses from text
const extractAddresses = (text: string): string[] => {
  if (!text.trim()) return [];
  const matches = text.match(/0x[a-fA-F0-9]{40}/gi) || [];
  return [...new Set(matches.map((addr) => addr.toLowerCase()))];
};

export function AddAddressesModal({
  open,
  onOpenChange,
  lookupId,
  existingWallets,
  onAddToLookup,
  onCreateNewLookup,
}: AddAddressesModalProps) {
  const read = useRef(0);
  const [fileName, setFileName] = useState<string | null>(null);
  const [choice, setChoice] = useState<ColumnChoice>();
  const [error, setError] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [newAddresses, setNewAddresses] = useState<string[]>([]);
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<'input' | 'confirm'>('input');

  const existingSet = useMemo(
    () => new Set(existingWallets.map((w) => w.toLowerCase())),
    [existingWallets]
  );

  const resetFile = useCallback(() => {
    read.current++;
    setFileName(null);
    setChoice(undefined);
    setError('');
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!open) resetFile();
    return () => {
      read.current++;
    };
  }, [open, resetFile]);

  const confirmAddresses = useCallback(
    (addresses: string[]) => {
      resetFile();
      const unique = addresses.filter((addr) => !existingSet.has(addr));
      setNewAddresses(unique);
      setDuplicateCount(addresses.length - unique.length);
      setStep('confirm');
    },
    [existingSet, resetFile]
  );

  const handleFileLoaded = useCallback(
    async (file: File) => {
      const version = ++read.current;
      setFileName(file.name);
      setChoice(undefined);
      setError('');
      setLoading(true);
      try {
        const result = await parseFile(file);
        if (version !== read.current) return;
        if ('columns' in result) setChoice(result);
        else if (result.error) setError(result.error);
        else confirmAddresses(result.rows.map((row) => row.wallet));
      } catch {
        if (version === read.current) setError('We could not read that file.');
      } finally {
        if (version === read.current) setLoading(false);
      }
    },
    [confirmAddresses]
  );

  // Reset and close
  const handleClose = useCallback(() => {
    resetFile();
    setPasteText('');
    setNewAddresses([]);
    setDuplicateCount(0);
    setStep('input');
    onOpenChange(false);
  }, [onOpenChange, resetFile]);

  // Handle adding to existing lookup
  const handleAddToLookup = useCallback(() => {
    onAddToLookup(lookupId, newAddresses);
    handleClose();
  }, [lookupId, newAddresses, onAddToLookup, handleClose]);

  // Handle creating new lookup
  const handleCreateNew = useCallback(() => {
    onCreateNewLookup(newAddresses);
    handleClose();
  }, [newAddresses, onCreateNewLookup, handleClose]);

  // Go back to input step
  const handleBack = useCallback(() => {
    setStep('input');
    setNewAddresses([]);
    setDuplicateCount(0);
  }, []);

  const validCount = extractAddresses(pasteText).length;

  return (
    <Modal open={open} onOpenChange={handleClose}>
      <ModalContent className="max-w-lg">
        <ModalHeader>
          <ModalTitle>Add addresses</ModalTitle>
          <ModalDescription>
            {step === 'input'
              ? 'Upload a file or paste addresses to add to this lookup.'
              : `Found ${newAddresses.length} new addresses to add.`}
          </ModalDescription>
        </ModalHeader>

        {step === 'input' && (
          <div className="space-y-4">
            {/* File upload */}
            <div className="space-y-2">
              <label className="text-sm font-medium">Upload file</label>
              <FileUpload
                onFileLoaded={handleFileLoaded}
                fileName={fileName}
                onClear={resetFile}
                compact
              />
              {error && <InlineError>{error}</InlineError>}
              {choice && (
                <WalletColumnPicker
                  choice={choice}
                  onCancel={resetFile}
                  onSelect={({ rows }) =>
                    confirmAddresses(rows.map((row) => row.wallet))
                  }
                />
              )}
            </div>

            {/* Divider */}
            <div className="flex items-center gap-4">
              <div className="flex-1 h-px bg-border" />
              <span className="text-sm text-muted-foreground">or</span>
              <div className="flex-1 h-px bg-border" />
            </div>

            {/* Paste input */}
            <div className="space-y-2">
              <label
                htmlFor="add-addresses-paste"
                className="text-sm font-medium"
              >
                Paste addresses
              </label>
              <Textarea
                id="add-addresses-paste"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Paste wallet addresses in any format…"
                rows={5}
                className="font-mono text-sm"
              />
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">
                  {validCount > 0
                    ? `${validCount} addresses detected`
                    : 'No addresses detected'}
                </span>
                <Button
                  size="sm"
                  onClick={() => confirmAddresses(extractAddresses(pasteText))}
                  disabled={validCount === 0 || loading}
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Processing…
                    </>
                  ) : (
                    'Continue'
                  )}
                </Button>
              </div>
            </div>
          </div>
        )}

        {step === 'confirm' && (
          <div className="space-y-4">
            {/* Summary */}
            <div className="p-4 bg-muted rounded-lg space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm">New addresses:</span>
                <span className="font-medium">{newAddresses.length}</span>
              </div>
              {duplicateCount > 0 && (
                <div className="flex items-center justify-between text-muted-foreground">
                  <span className="text-sm">Duplicates skipped:</span>
                  <span className="text-sm">{duplicateCount}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-sm">Existing addresses:</span>
                <span className="font-medium">{existingWallets.length}</span>
              </div>
              <div className="pt-2 border-t">
                <div className="flex items-center justify-between font-medium">
                  <span className="text-sm">After merge:</span>
                  <span>
                    {existingWallets.length + newAddresses.length} total
                  </span>
                </div>
              </div>
            </div>

            {newAddresses.length === 0 ? (
              <div className="text-center py-4">
                <p className="text-muted-foreground">
                  All addresses are already in this lookup.
                </p>
                <Button variant="outline" onClick={handleBack} className="mt-4">
                  Try different addresses
                </Button>
              </div>
            ) : (
              <>
                {/* Action buttons */}
                <div className="space-y-2">
                  <Button className="w-full" onClick={handleAddToLookup}>
                    <Plus className="h-4 w-4" />
                    Add to this lookup
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={handleCreateNew}
                  >
                    <FileText className="h-4 w-4" />
                    Create new lookup instead
                  </Button>
                </div>

                {/* Back button */}
                <button
                  className="w-full text-sm text-muted-foreground hover:text-foreground underline"
                  onClick={handleBack}
                >
                  Back to input
                </button>
              </>
            )}
          </div>
        )}
      </ModalContent>
    </Modal>
  );
}
