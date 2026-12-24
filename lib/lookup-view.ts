type Screen = 'upload' | 'ready' | 'processing' | 'complete' | 'error';
type View = { screen: Screen; form: string };

export function isLookupForm(hash: string) {
  return hash === '#bulk-lookup' || hash === '#reverse-lookup';
}

// A form link temporarily covers the current screen. Back can uncover
// unsaved results. Starting a new lookup replaces the old screen for good.
export function lookupView(
  view: View,
  action: Screen | { hash: string }
): View {
  if (typeof action === 'string') return { screen: action, form: '' };
  const form = isLookupForm(action.hash) ? action.hash : '';
  return form === view.form ? view : { ...view, form };
}
