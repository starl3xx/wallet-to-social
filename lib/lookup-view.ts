type Screen = 'upload' | 'ready' | 'processing' | 'complete' | 'error';
type View = { screen: Screen; form: string };

// Only the originating form travels through sign-in. The list stays in the tab.
export const PREVIEW_RETURN_PATHS = {
  home: '/#bulk-lookup',
  guide: '/wallet-to-social-api#prepare',
} as const;
export type PreviewSource = keyof typeof PREVIEW_RETURN_PATHS;

export function isLookupForm(hash: string) {
  return hash === '#bulk-lookup' || hash === '#reverse-lookup';
}

// Strict Mode may clean up and replay a mount effect synchronously. Leave
// the URL untouched until the surviving effect can own the entire run.
export function scheduleStarterLink(run: () => void) {
  let cancelled = false;
  queueMicrotask(() => {
    if (!cancelled) run();
  });
  return () => {
    cancelled = true;
  };
}

// An async update belongs to the screen it started on. It can finish
// under a linked form, so Back still works. Only an explicit replacement
// (accepted input, a new result or reset) takes over the whole view.
export function lookupView(
  view: View,
  action: Screen | { hash: string } | { replace: Screen }
): View {
  if (typeof action === 'string') return { ...view, screen: action };
  if ('replace' in action) return { screen: action.replace, form: '' };
  const form = isLookupForm(action.hash) ? action.hash : '';
  return form === view.form ? view : { ...view, form };
}
