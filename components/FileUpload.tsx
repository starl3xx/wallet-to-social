'use client';

import { useCallback, useRef, useState } from 'react';
import { CloudArrowUp } from '@phosphor-icons/react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

interface FileUploadProps {
  onFileLoaded: (file: File) => void;
  fileName: string | null;
  onClear: () => void;
  disabled?: boolean;
  compact?: boolean;
}

export function FileUpload({
  onFileLoaded,
  fileName,
  onClear,
  disabled,
  compact,
}: FileUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);

      const file = e.dataTransfer.files[0];
      if (file) {
        onFileLoaded(file);
      }
    },
    [onFileLoaded]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        onFileLoaded(file);
      }
    },
    [onFileLoaded]
  );

  return (
    <Card
      className={`border-2 border-dashed transition-control ${
        isDragging
          ? 'border-accent-brand bg-accent-brand-tint'
          : 'border-border hover:border-accent-brand'
      } ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
    >
      <CardContent className={compact ? 'p-4' : 'p-8'}>
        <div
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          className="flex flex-col items-center justify-center text-center"
        >
          {/* Phosphor at display scale, duotone for the illustrative moment.
              This was a hand-drawn Heroicons path at a 1.5 stroke and 48px,
              sitting beside Phosphor regular on the same panel. */}
          {!compact && (
            <CloudArrowUp
              className="mb-4 h-10 w-10 text-muted-foreground"
              weight="duotone"
              aria-hidden
            />
          )}

          {fileName ? (
            <div className="space-y-2">
              <p className="break-all text-sm font-medium">{fileName}</p>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={onClear}
              >
                Choose different file
              </Button>
            </div>
          ) : (
            <>
              <p
                className={`${compact ? 'text-sm' : 'text-lg'} font-medium mb-2`}
              >
                {compact
                  ? 'Drop file or click to upload'
                  : 'Drop your file with Ethereum addresses here'}
              </p>
              {!compact && (
                <div className="text-sm text-muted-foreground mb-4">
                  <p>We&rsquo;ll find the wallets and do the rest</p>
                  <p className="text-xs mt-1">Supports CSV and Excel (.xlsx)</p>
                </div>
              )}
              {/* A real button, not a span inside a label.
                  This was `<Button asChild><span>Upload file</span></Button>`,
                  and a span is not focusable, so a keyboard, switch-control or
                  screen-reader user could not start an upload at all. The
                  input stays hidden and the button drives it, which is the
                  arrangement InputMethodPicker already ships. */}
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx"
                onChange={handleInputChange}
                className="hidden"
                disabled={disabled}
              />
              <Button
                variant="outline"
                size={compact ? 'sm' : 'default'}
                type="button"
                disabled={disabled}
                onClick={() => fileInputRef.current?.click()}
              >
                Upload file
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
