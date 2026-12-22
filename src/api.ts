import {invoke} from '@tauri-apps/api/core';
import {preferAudio} from './audioPref';
import {sortByHealth} from './health';
import {isWebApiEnabled, webApiCall} from './webApi';
import {getSettings} from './settings';
import {sourceAlias} from './sourceNames';

export type MediaType = 'movie' | 'series';

export interface EpisodeItem {
  title: string;
  url: string;
  season: number;
  episode: number;
}

export interface SubtitleTrack {
  file: string;
  label: string;
  language: string;
  default: boolean;
}

export interface StreamVariant {
  label: string;
  streamUrl: string;
  referer: string;
  quality: string;
  isHls: boolean;
  subtitles: SubtitleTrack[];
}

export interface StreamResult {
  streamUrl: string;
  referer: string;
  quality: string;
  isHls: boolean;
  subtitles: SubtitleTrack[];
  sources: StreamVariant[];
}

export interface AlternateMatch {
  providerId: string;
  providerName: string;
  url: string;
  title: string;
  mediaType: MediaType;
}

export interface MediaItem {
  title: string;
  originalTitle?: string | null;
  url: string;
  poster: string;
  year?: string | null;
  rating?: string | null;
  description?: string | null;
  mediaType: MediaType;
  providerId: string;
  providerName: string;
  addedDate?: string | null;
  externalUrl?: string | null;
  recommended?: boolean;
  genres?: string[];
  episodes: EpisodeItem[];
  alternateMatches: AlternateMatch[];
}

export interface ProviderInfo {
  id: string;
  name: string;
  supportsSeries: boolean;
}

export interface LiveChannel {
  id: string;
  name: string;
  logo: string;
  /** Turkish category ("Haber", "Spor", …). */
  group: string;
  quality: string;
  url: string;
  /** Not on air around the clock. */
  isPartTime: boolean;
  /** Opens only from Turkey. */
  isGeoBlocked: boolean;
  /** Guide matching (`tvg-id` / `tvg-name`). */
  tvgId: string;
  tvgName: string;
  /** `tvg-chno` / Xtream number: number keys in the player. */
  chno: number | null;
  /** The list offers catch-up (not playable yet). */
  hasCatchup: boolean;
  /** Set on the page: id of the user's list ("" / missing = public list). */
  source?: string;
}

/** The user's own list, as the backend loads it. */
export type IptvSourceInput =
  | {kind: 'm3u'; url?: string; text?: string}
  | {kind: 'xtream'; server: string; username: string; password: string};

export interface XtreamAccount {
  /** Unix seconds; null = no end date. */
  expiresAt: number | null;
  maxConnections: number | null;
  activeConnections: number | null;
  status: string;
}

export interface IptvList {
  channels: LiveChannel[];
  /** XMLTV address from the list (`url-tvg`) or Xtream. */
  epgUrl: string;
  account: XtreamAccount | null;
}

/** A film or series from the user's IPTV list, with the list's category. */
export type IptvVodItem = MediaItem & {group: string};

/** One guide entry; times are Unix seconds. */
export interface Programme {
  start: number;
  stop: number;
  title: string;
  desc: string;
}

export interface EpgQuery {
  id: string;
  tvgId: string;
  names: string[];
}

export interface SeyirTurkSiteEntry {
  id: string;
  slug: string;
  name: string;
  image: string;
}

export interface SeyirTurkGenreEntry {
  key: string;
  name: string;
}

export interface SeyirTurkCategoryEntry {
  key: string;
  name: string;
  requiresVip?: boolean;
}

export interface SeyirTurkDirectory {
  mediaType: MediaType;
  sites: SeyirTurkSiteEntry[];
  genres: SeyirTurkGenreEntry[];
  categories: SeyirTurkCategoryEntry[];
}

export interface SeyirTurkBrowseResult {
  items: MediaItem[];
  vipBlocked: boolean;
  message?: string;
  hasMore: boolean;
}

export const api = {
  providers: () =>
    isWebApiEnabled() ? webApiCall<ProviderInfo[]>('GET', '/v1/providers') : invoke<ProviderInfo[]>('get_providers'),
  popular: (forceRefresh = false) =>
    isWebApiEnabled()
      ? webApiCall<MediaItem[]>('GET', `/v1/popular${forceRefresh ? '?refresh=1' : ''}`)
      : invoke<MediaItem[]>('get_popular', {forceRefresh}),
  latest: async (providerId = 'all', forceRefresh = false): Promise<MediaItem[]> => {
    const qs = new URLSearchParams({provider: providerId});
    if (forceRefresh) qs.set('refresh', '1');
    const res = await fetch(`/api/ozgur/latest?${qs.toString()}`);
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    return (await res.json()) as MediaItem[];
  },
  recommended: async (providerId = 'all', forceRefresh = false): Promise<MediaItem[]> => {
    const qs = new URLSearchParams({provider: providerId});
    if (forceRefresh) qs.set('refresh', '1');
    const res = await fetch(`/api/ozgur/recommended?${qs.toString()}`);
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    return (await res.json()) as MediaItem[];
  },
  page: async (params: {
    section: string;
    provider: string;
    mode: 'popular' | 'latest' | 'recommended';
    page: number;
  }): Promise<MediaItem[]> => {
    const qs = new URLSearchParams({
      section: params.section,
      provider: params.provider,
      mode: params.mode,
      page: String(params.page),
    });
    const res = await fetch(`/api/ozgur/page?${qs.toString()}`);
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    return (await res.json()) as MediaItem[];
  },
  providerStatus: async (
    providerId: string,
  ): Promise<{
    providerId: string;
    hasCookie: boolean;
    hasDirectCookie?: boolean;
    cfBlocked: boolean;
    activeOrigin?: string;
    seyirTurkVip?: boolean;
  }> => {
    const res = await fetch(`/api/ozgur/provider/status?providerId=${encodeURIComponent(providerId)}`);
    if (!res.ok) return {providerId, hasCookie: false, hasDirectCookie: false, cfBlocked: false};
    return (await res.json()) as {
      providerId: string;
      hasCookie: boolean;
      hasDirectCookie?: boolean;
      cfBlocked: boolean;
      activeOrigin?: string;
      seyirTurkVip?: boolean;
    };
  },
  seyirTurkStatus: async (): Promise<{
    loggedIn: boolean;
    username: string;
    email: string;
    userId: string;
    vipActive: boolean;
    probeCount?: number;
    lastError: string | null;
  }> => {
    const res = await fetch('/api/ozgur/seyirturk/status');
    if (!res.ok) {
      return {loggedIn: false, username: '', email: '', userId: '', vipActive: false, probeCount: 0, lastError: null};
    }
    return (await res.json()) as {
      loggedIn: boolean;
      username: string;
      email: string;
      userId: string;
      vipActive: boolean;
      probeCount?: number;
      lastError: string | null;
    };
  },
  seyirTurkLogin: async (
    username: string,
    password: string,
  ): Promise<{
    ok: boolean;
    error: string | null;
    status?: {loggedIn: boolean; username: string; email: string; userId: string; vipActive: boolean; lastError: string | null};
  }> => {
    const res = await fetch('/api/ozgur/seyirturk/login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username, password}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string | null;
      status?: {loggedIn: boolean; username: string; email: string; userId: string; vipActive: boolean; lastError: string | null};
    };
    return {
      ok: Boolean(data.ok),
      error: data.error ?? (res.ok ? null : `HTTP ${res.status}`),
      status: data.status,
    };
  },
  seyirTurkLogout: async (): Promise<void> => {
    await fetch('/api/ozgur/seyirturk/logout', {method: 'POST'});
  },
  seyirTurkDirectory: async (mediaType: MediaType): Promise<SeyirTurkDirectory> => {
    const res = await fetch(`/api/ozgur/seyirturk/directory?type=${mediaType}`);
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    return (await res.json()) as SeyirTurkDirectory;
  },
  seyirTurkBrowse: async (params: {
    mediaType: MediaType;
    site?: string;
    siteName?: string;
    category?: string;
    genre?: string;
    query?: string;
    page?: number;
    forceRefresh?: boolean;
  }): Promise<SeyirTurkBrowseResult> => {
    const qs = new URLSearchParams({
      type: params.mediaType,
      site: params.site ?? 'all',
      category: params.category ?? 'all',
      genre: params.genre ?? 'all',
      page: String(params.page ?? 1),
    });
    if (params.siteName) qs.set('siteName', params.siteName);
    if (params.query?.trim()) qs.set('q', params.query.trim());
    if (params.forceRefresh) qs.set('refresh', '1');
    const res = await fetch(`/api/ozgur/seyirturk/browse?${qs.toString()}`);
    if (!res.ok) throw new Error((await res.text().catch(() => '')) || `HTTP ${res.status}`);
    return (await res.json()) as SeyirTurkBrowseResult;
  },
  search: (query: string) =>
    isWebApiEnabled()
      ? webApiCall<MediaItem[]>('GET', `/v1/search?q=${encodeURIComponent(query)}`)
      : invoke<MediaItem[]>('search_media', {query}),
  details: (item: MediaItem) =>
    item.providerId === 'iptv' && item.url.startsWith('iptv-series:')
      ? import('./iptvArchive').then(m => m.resolveIptvSeries(item))
      : isWebApiEnabled()
      ? webApiCall<MediaItem | null>('POST', '/v1/details', item)
      : invoke<MediaItem | null>('get_media_details', {item}),
  movieStream: (item: MediaItem, forceRefresh = false) =>
    (isWebApiEnabled()
      ? webApiCall<StreamResult | null>('POST', '/v1/stream/movie', {item, forceRefresh})
      : invoke<StreamResult | null>('extract_movie_stream', {item, forceRefresh})
    ).then((s: StreamResult | null) => preferAudio(sortByHealth(s), null)),
  episodeStream: (series: MediaItem, episode: EpisodeItem, forceRefresh = false) =>
    (isWebApiEnabled()
      ? webApiCall<StreamResult | null>('POST', '/v1/stream/episode', {series, episode, forceRefresh})
      : invoke<StreamResult | null>('extract_episode_stream', {series, episode, forceRefresh})
    ).then((s: StreamResult | null) => preferAudio(sortByHealth(s), series.url)),
  /** Panic key that hides the app ("F9"); null on Android or if none could be registered. */
  panicShortcut: () => (isWebApiEnabled() ? Promise.resolve(null) : invoke<string | null>('panic_shortcut')),
  /** "Ctrl+Shift+H" / "F9"; "" turns it off. Returns the shortcut now in use. */
  setPanicShortcut: (shortcut: string) =>
    isWebApiEnabled() ? Promise.resolve(null) : invoke<string | null>('set_panic_shortcut', {shortcut}),
  liveChannels: (forceRefresh = false) =>
    isWebApiEnabled()
      ? webApiCall<LiveChannel[]>('GET', `/v1/live${forceRefresh ? '?refresh=1' : ''}`)
      : invoke<LiveChannel[]>('live_channels', {forceRefresh}),
  iptvLoad: (source: IptvSourceInput, forceRefresh = false) =>
    isWebApiEnabled()
      ? webApiCall<IptvList>('POST', '/v1/iptv/load', {source, forceRefresh})
      : invoke<IptvList>('iptv_load', {source, forceRefresh}),
  /** Films and series of the user's own list (Xtream VOD or M3U file entries). */
  iptvVod: (source: IptvSourceInput, forceRefresh = false) =>
    isWebApiEnabled()
      ? Promise.resolve<IptvVodItem[]>([])
      : invoke<IptvVodItem[]>('iptv_vod', {source, forceRefresh}),
  /** Now / next per channel id from an XMLTV guide. */
  iptvEpg: (url: string, channels: EpgQuery[], forceRefresh = false) =>
    isWebApiEnabled()
      ? Promise.resolve<Record<string, Programme[]>>({})
      : invoke<Record<string, Programme[]>>('iptv_epg', {url, channels, forceRefresh}),
};

/** Sources with at least one playable URL, falling back to the top-level stream. */
export function playableSources(stream: StreamResult | null): StreamVariant[] {
  if (!stream) return [];
  const list = stream.sources.filter(s => s.streamUrl);
  if (list.length > 0) return list;
  if (!stream.streamUrl) return [];
  return [
    {
      label: stream.quality || 'Varsayılan',
      streamUrl: stream.streamUrl,
      referer: stream.referer,
      quality: stream.quality,
      isHls: stream.isHls,
      subtitles: stream.subtitles,
    },
  ];
}

/** Kartta kaynağı platform adıyla: "Vega +2"; site adları açıksa gerçek ad. YouTube ve seyirTURK her zaman adıyla. */
export function providerSummary(item: MediaItem): string {
  const extra = item.alternateMatches.length;
  const name =
    getSettings().showSiteNames || item.providerId === 'youtube' || item.providerId === 'seyirturk'
      ? item.providerName
      : sourceAlias(item.providerId);
  return extra > 0 ? `${name} +${extra}` : name;
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function episodeTitle(ep: EpisodeItem): string {
  return ep.title || `${ep.season}. Sezon ${ep.episode}. Bölüm`;
}

/**
 * A live channel as a stream for the player. `backups` are the same channel
 * in other lists: when the address does not open the player moves on to them.
 */
export function liveStream(channel: LiveChannel, backups: LiveChannel[] = []): StreamResult {
  const toVariant = (c: LiveChannel, label: string): StreamVariant => ({
    label,
    streamUrl: c.url,
    referer: '',
    quality: c.quality,
    isHls: true,
    subtitles: [],
  });
  const variant = toVariant(channel, channel.name);
  return {...variant, sources: [variant, ...backups.map((c, i) => toVariant(c, `${channel.name} (yedek ${i + 1})`))]};
}

export function looksLikeHls(variant: StreamVariant): boolean {
  if (variant.isHls) return true;
  const u = variant.streamUrl.toLowerCase();
  return u.includes('.m3u8') || u.includes('master.txt') || u.includes('%2fmt%2f') || u.includes('%2fmi%2f');
}

export function subtitlesFor(variant: StreamVariant, stream: StreamResult) {
  const seen = new Set<string>();
  const forced = (label: string) => /zorunlu|forced/i.test(label);
  const list = [...variant.subtitles, ...stream.subtitles].filter(t => {
    if (!t.file || seen.has(t.file)) return false;
    seen.add(t.file);
    return true;
  });
  // A full Turkish track is preferred over a forced one (which only covers foreign lines).
  const preferred = list.findIndex(t => t.language === 'tr' && !forced(t.label));
  return list.map((t, i) => ({
    file: t.file,
    label: t.label || t.language.toUpperCase(),
    language: t.language || 'tr',
    default: preferred >= 0 ? i === preferred : t.default || t.language === 'tr',
  }));
}

export function fastDownloadUrl(streamUrl: string, title: string, referer?: string): string {
  const qs = new URLSearchParams({url: streamUrl, title});
  if (referer) qs.set('referer', referer);
  return `/api/ozgur/download?${qs.toString()}`;
}

export function triggerFastDownload(streamUrl: string, title: string, referer?: string): void {
  const href = fastDownloadUrl(streamUrl, title, referer);
  const a = document.createElement('a');
  a.href = href;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

interface AndroidVerificationBridge {
  openProviderVerification?: (providerId: string, url: string) => boolean;
  clearProviderSession?: (providerId: string) => void;
}

export function canUseNativeProviderVerification(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as unknown as {OzgurceizleApp?: AndroidVerificationBridge}).OzgurceizleApp;
  return typeof bridge?.openProviderVerification === 'function';
}

export function openNativeProviderVerification(providerId: string, url: string): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as unknown as {OzgurceizleApp?: AndroidVerificationBridge}).OzgurceizleApp;
  if (typeof bridge?.openProviderVerification === 'function') {
    return Boolean(bridge.openProviderVerification(providerId, url));
  }
  return false;
}

export function clearNativeProviderSession(providerId: string): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = (window as unknown as {OzgurceizleApp?: AndroidVerificationBridge}).OzgurceizleApp;
  if (typeof bridge?.clearProviderSession === 'function') {
    bridge.clearProviderSession(providerId);
    return true;
  }
  return false;
}

