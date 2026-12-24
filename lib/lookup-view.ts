type Screen = 'upload' | 'ready' | 'processing' | 'complete' | 'error';
type View = { screen: Screen; form: string };

export function isLookupForm(hash: string) {
  return hash === '#bulk-lookup' || hash === '#reverse-lookup';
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
