export const WATCH_TOGETHER_URL = typeof window !== 'undefined' ? window.location.origin : '/';

/**
 * Uygulama içi canlı Birlikte İzle odası başlatıcısı.
 * App.tsx içindeki WatchTogetherDialog penceresini açar.
 */
export function openWatchTogether(title?: string) {
  const t = title?.trim().slice(0, 120) || null;
  window.dispatchEvent(new CustomEvent('ozgur:watch-together-open', {detail: {title: t}}));
}
