export const DEMO_UNAVAILABLE_EVENT = 'demo:show-unavailable';

export function showDemoUnavailable(feature?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(DEMO_UNAVAILABLE_EVENT, { detail: { feature } }));
}
