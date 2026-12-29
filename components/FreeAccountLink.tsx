'use client';

import { useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { AuthModal } from '@/components/AuthModal';
import { Button } from '@/components/ui/button';
import { PREVIEW_RETURN_PATHS } from '@/lib/lookup-view';

export function FreeAccountLink() {
  const { user, isLoading } = useAuth();
  const [open, setOpen] = useState(false);
  if (isLoading || user) return <>A free account includes</>;
  return (
    <>
      <AuthModal
        open={open}
        onOpenChange={setOpen}
        next={PREVIEW_RETURN_PATHS.home}
        trigger={
          <Button
            variant="link"
            size="inline"
            type="button"
            className="font-semibold underline"
          >
            Create a free account
          </Button>
        }
      />{' '}
      for
    </>
  );
}
