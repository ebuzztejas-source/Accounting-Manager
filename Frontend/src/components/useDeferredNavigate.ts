import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Navigate from an effect instead of synchronously inside an event handler.
 * Editors call setDirty(false) right before navigating; the state update only
 * commits on the next render, and UnsavedChangesGuard re-registers its blocker
 * in a passive effect during that commit. Navigating from a later effect
 * guarantees the guard already sees isDirty=false and doesn't block the
 * post-save redirect with a "Discard unsaved changes?" dialog.
 */
export function useDeferredNavigate(): (to: string, opts?: { replace?: boolean }) => void {
  const navigate = useNavigate();
  const [pending, setPending] = useState<{ to: string; replace?: boolean } | null>(null);

  useEffect(() => {
    if (!pending) return;
    setPending(null);
    navigate(pending.to, pending.replace ? { replace: true } : undefined);
  }, [pending, navigate]);

  return (to, opts) => setPending({ to, replace: opts?.replace });
}
