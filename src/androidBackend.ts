/**
 * In-app standalone backend bridge for the Android APK runtime.
 * Active ONLY when `window.OzgurceizleApp` (injected by MainActivity) is present.
 * Runs the full catalog & IPTV TypeScript modules inside WebView using the native
 * OkHttp `/_native/fetch` tunnel for CORS-free requests with custom headers, while
 * passing streaming proxies (HLS, downloads, SSE remote/rooms, transfer) straight
 * to the embedded Kotlin LocalServer.
 */
import {setServerFetch} from '../server/httpFetch';
import {
  PROVIDERS,
  browseSeyirTurkCatalog,
  extractEpisodeStream,
  extractMovieStream,
  getAnizmStatus,
  getDetailsForItem,
  getLatestCatalog,
  getMetaForRequests,
  getPagedCatalog,
  getPopularCatalog,
  getProviderCookieStatus,
  getProviderHealth,
  getRecommendedCatalog,
  getSeyirTurkDirectory,
  getSeyirTurkStatus,
  loginSeyirTurkAccount,
  logoutSeyirTurkAccount,
  restoreSeyirTurkAccount,
  searchCatalog,
  setAnizmCookie,
  setProviderCookie,
} from '../server/catalog';
import type {EpisodeItem, MediaItem, SeyirTurkSession} from '../server/catalog';
import {getLiveChannels, loadIptvEpg, loadIptvList, loadIptvVod} from '../server/iptv';
import type {EpgQuery, IptvSourceInput} from '../server/iptv';

interface NativeFetchPayload {
  status: number;
  ok: boolean;
  finalUrl: string;
  headers: Record<string, string[]>;
  bodyText: string;
}

function srtToVtt(raw: string): string {
  if (/^\s*WEBVTT/i.test(raw)) return raw;
  const cleaned = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const vttBody = cleaned.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${vttBody}`;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {'Content-Type': 'application/json; charset=utf-8'},
  });
}

function textResponse(text: string, status = 200, contentType = 'text/plain; charset=utf-8'): Response {
  return new Response(text, {
    status,
    headers: {'Content-Type': contentType},
  });
}

function normalizeHeaders(headersInit?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headersInit) return out;
  if (headersInit instanceof Headers) {
    headersInit.forEach((v, k) => {
      out[k] = v;
    });
  } else if (Array.isArray(headersInit)) {
    for (const [k, v] of headersInit) out[k] = v;
  } else {
    for (const [k, v] of Object.entries(headersInit)) {
      if (v !== undefined) out[k] = String(v);
    }
  }
  return out;
}

function createNativeHeaders(raw: Record<string, string[]>): Headers {
  const lowerMap = new Map<string, string[]>();
  for (const [k, vals] of Object.entries(raw || {})) {
    lowerMap.set(k.toLowerCase(), Array.isArray(vals) ? vals : [String(vals)]);
  }
  const h = new Headers();
  for (const [k, vals] of lowerMap.entries()) {
    if (k === 'set-cookie') continue;
    try {
      h.set(k, vals.join(', '));
    } catch {
      // ignore invalid header names
    }
  }
  const origGet = h.get.bind(h);
  Object.defineProperty(h, 'get', {
    value: (name: string) => {
      const vals = lowerMap.get(name.toLowerCase());
      if (vals && vals.length > 0) return vals.join(', ');
      return origGet(name);
    },
  });
  Object.defineProperty(h, 'getSetCookie', {
    value: () => lowerMap.get('set-cookie') ?? [],
  });
  return h;
}

async function readBodyAsJson(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init?.body) return {};
  if (typeof init.body === 'string') {
    try {
      return JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

interface NativeAppBridge {
  getProviderSession?: (providerId: string) => string;
  setProviderSession?: (providerId: string, cookie: string, userAgent: string) => void;
  clearProviderSession?: (providerId: string) => void;
  openProviderVerification?: (providerId: string, url: string) => boolean;
  getSeyirTurkSession?: () => string;
  setSeyirTurkSession?: (sessionJson: string) => void;
  clearSeyirTurkSession?: () => void;
}

let installed = false;

export function installAndroidBackend(): void {
  if (installed || typeof window === 'undefined') return;
  const nativeApp = (window as unknown as {OzgurceizleApp?: NativeAppBridge}).OzgurceizleApp;
  if (!nativeApp) return;
  installed = true;

  // Hydrate persisted seyirTURK VIP session (never stores plaintext password)
  try {
    const rawSeyir = nativeApp.getSeyirTurkSession?.();
    if (rawSeyir) {
      const parsed = JSON.parse(rawSeyir) as Partial<SeyirTurkSession>;
      if (parsed?.userId) {
        restoreSeyirTurkAccount(parsed);
      }
    }
  } catch {
    // ignore invalid stored session
  }

  // Hydrate persisted provider sessions (e.g. hdfilmcehennemi.nl) before first catalog load
  for (const pid of ['hdfilmcehennemi', 'anizm']) {
    try {
      const raw = nativeApp.getProviderSession?.(pid);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as {cookie?: string; userAgent?: string};
      if (parsed.cookie && parsed.cookie.trim()) {
        setProviderCookie(pid, parsed.cookie, parsed.userAgent);
      }
    } catch {
      // ignore invalid stored session
    }
  }

  window.addEventListener('ozgur:provider-session-updated', (ev: Event) => {
    const detail = (ev as CustomEvent<{providerId?: string; cookie?: string; userAgent?: string}>).detail;
    if (!detail?.providerId) return;
    if (typeof detail.cookie === 'string') {
      setProviderCookie(detail.providerId, detail.cookie, detail.userAgent);
    }
  });

  const originalFetch = window.fetch.bind(window);

  const nativeTunnelFetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    const headers = normalizeHeaders(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const followRedirects = init?.redirect !== 'manual';

    const resp = await originalFetch('/_native/fetch', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        url,
        method,
        headers,
        body,
        followRedirects,
        timeoutMs: url.includes('fm.php') ? 28000 : 18000,
      }),
      signal: init?.signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => `HTTP ${resp.status}`);
      throw new Error(errText || `Native fetch error ${resp.status}`);
    }

    const payload = (await resp.json()) as NativeFetchPayload;
    const hdrs = createNativeHeaders(payload.headers);
    const bodyText = payload.bodyText ?? '';

    const fakeResponse = {
      ok: Boolean(payload.ok),
      status: Number(payload.status) || 500,
      statusText: '',
      url: payload.finalUrl || url,
      redirected: Boolean(payload.finalUrl && payload.finalUrl !== url),
      headers: hdrs,
      bodyUsed: false,
      type: 'basic' as ResponseType,
      body: null,
      async text() {
        return bodyText;
      },
      async json() {
        return JSON.parse(bodyText);
      },
      async arrayBuffer() {
        return new TextEncoder().encode(bodyText).buffer;
      },
      async blob() {
        return new Blob([bodyText]);
      },
      clone() {
        return fakeResponse;
      },
    };
    return fakeResponse as unknown as Response;
  };

  setServerFetch(nativeTunnelFetch);

  const handleApiRequest = async (urlObj: URL, method: string, init?: RequestInit): Promise<Response | null> => {
    const p = urlObj.pathname;
    if (!p.startsWith('/api/ozgur/')) return null;

    // Pass streaming, download, SSE, remote, rooms, transfer endpoints to Kotlin LocalServer
    if (
      p === '/api/ozgur/hls-proxy' ||
      p === '/api/ozgur/proxy' ||
      p === '/api/ozgur/download' ||
      p.startsWith('/api/ozgur/downloads') ||
      p.startsWith('/api/ozgur/remote/') ||
      p.startsWith('/api/ozgur/rooms') ||
      p.startsWith('/api/ozgur/transfer/')
    ) {
      return null;
    }

    try {
      if (p === '/api/ozgur/providers' && method === 'GET') {
        return jsonResponse(PROVIDERS);
      }
      if (p === '/api/ozgur/health' && method === 'GET') {
        return jsonResponse(getProviderHealth());
      }
      if (p === '/api/ozgur/popular' && method === 'GET') {
        const refresh = urlObj.searchParams.get('refresh') === '1' || urlObj.searchParams.get('refresh') === 'true';
        return jsonResponse(await getPopularCatalog(refresh));
      }
      if (p === '/api/ozgur/latest' && method === 'GET') {
        const provider = (urlObj.searchParams.get('provider') ?? 'all').trim() || 'all';
        const refresh = urlObj.searchParams.get('refresh') === '1' || urlObj.searchParams.get('refresh') === 'true';
        return jsonResponse(await getLatestCatalog(provider, refresh));
      }
      if (p === '/api/ozgur/recommended' && method === 'GET') {
        const provider = (urlObj.searchParams.get('provider') ?? 'all').trim() || 'all';
        const refresh = urlObj.searchParams.get('refresh') === '1' || urlObj.searchParams.get('refresh') === 'true';
        return jsonResponse(await getRecommendedCatalog(provider, refresh));
      }
      if (p === '/api/ozgur/page' && method === 'GET') {
        const section = (urlObj.searchParams.get('section') ?? 'all').trim() || 'all';
        const provider = (urlObj.searchParams.get('provider') ?? 'all').trim() || 'all';
        const rawMode = (urlObj.searchParams.get('mode') ?? 'popular').trim();
        const mode = rawMode === 'latest' || rawMode === 'recommended' ? rawMode : 'popular';
        const page = Math.max(2, Number.parseInt(urlObj.searchParams.get('page') ?? '2', 10) || 2);
        return jsonResponse(await getPagedCatalog({section, provider, mode, page}));
      }
      if (p === '/api/ozgur/anizm/status' && method === 'GET') {
        return jsonResponse(getAnizmStatus());
      }
      if (p === '/api/ozgur/anizm/cookie' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const cookie = String(body.cookie ?? '');
        const userAgent = typeof body.userAgent === 'string' ? body.userAgent : undefined;
        setAnizmCookie(cookie, userAgent);
        nativeApp.setProviderSession?.('anizm', cookie, userAgent ?? navigator.userAgent);
        return jsonResponse(getAnizmStatus());
      }
      if (p === '/api/ozgur/provider/status' && method === 'GET') {
        const providerId = urlObj.searchParams.get('providerId') ?? 'hdfilmcehennemi';
        return jsonResponse(getProviderCookieStatus(providerId));
      }
      if (p === '/api/ozgur/provider/cookie' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const providerId = String(body.providerId ?? 'hdfilmcehennemi');
        const cookie = String(body.cookie ?? '');
        const userAgent = typeof body.userAgent === 'string' ? body.userAgent : undefined;
        setProviderCookie(providerId, cookie, userAgent);
        nativeApp.setProviderSession?.(providerId, cookie, userAgent ?? navigator.userAgent);
        window.dispatchEvent(
          new CustomEvent('ozgur:provider-session-updated', {
            detail: {providerId, cookie, userAgent: userAgent ?? ''},
          }),
        );
        return jsonResponse(getProviderCookieStatus(providerId));
      }
      if (p === '/api/ozgur/seyirturk/status' && method === 'GET') {
        return jsonResponse(getSeyirTurkStatus());
      }
      if (p === '/api/ozgur/seyirturk/login' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const username = String(body.username ?? '');
        const password = String(body.password ?? '');
        const res = await loginSeyirTurkAccount(username, password);
        if (res.ok && res.session) {
          nativeApp.setSeyirTurkSession?.(JSON.stringify(res.session));
          window.dispatchEvent(
            new CustomEvent('ozgur:provider-session-updated', {
              detail: {providerId: 'hdfilmcehennemi'},
            }),
          );
        }
        return jsonResponse(
          {ok: res.ok, error: res.error ?? null, status: res.status},
          res.ok ? 200 : 401,
        );
      }
      if (p === '/api/ozgur/seyirturk/logout' && method === 'POST') {
        const status = logoutSeyirTurkAccount();
        nativeApp.clearSeyirTurkSession?.();
        window.dispatchEvent(
          new CustomEvent('ozgur:provider-session-updated', {
            detail: {providerId: 'hdfilmcehennemi'},
          }),
        );
        return jsonResponse({ok: true, status});
      }
      if (p === '/api/ozgur/seyirturk/directory' && method === 'GET') {
        const typeParam = urlObj.searchParams.get('type') === 'series' ? 'series' : 'movie';
        return jsonResponse(await getSeyirTurkDirectory(typeParam));
      }
      if (p === '/api/ozgur/seyirturk/browse' && method === 'GET') {
        const mediaType = urlObj.searchParams.get('type') === 'series' ? 'series' : 'movie';
        const site = urlObj.searchParams.get('site') ?? 'all';
        const siteName = urlObj.searchParams.get('siteName') ?? undefined;
        const category = urlObj.searchParams.get('category') ?? 'all';
        const genre = urlObj.searchParams.get('genre') ?? 'all';
        const query = urlObj.searchParams.get('q') ?? '';
        const page = Math.max(1, Number.parseInt(urlObj.searchParams.get('page') ?? '1', 10) || 1);
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        return jsonResponse(
          await browseSeyirTurkCatalog({mediaType, site, siteName, category, genre, query, page, forceRefresh}),
        );
      }
      if (p === '/api/ozgur/search' && method === 'GET') {
        const q = (urlObj.searchParams.get('q') ?? '').trim();
        if (!q) return jsonResponse([]);
        return jsonResponse(await searchCatalog(q));
      }
      if (p === '/api/ozgur/details' && method === 'POST') {
        const item = (await readBodyAsJson(init)) as unknown as MediaItem;
        if (!item?.url) return textResponse('Geçersiz içerik', 400);
        return jsonResponse(await getDetailsForItem(item));
      }
      if (p === '/api/ozgur/stream/movie' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const item = body.item as MediaItem | undefined;
        if (!item) return textResponse('İçerik eksik', 400);
        return jsonResponse(await extractMovieStream(item));
      }
      if (p === '/api/ozgur/stream/episode' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const series = body.series as MediaItem | undefined;
        const episode = body.episode as EpisodeItem | undefined;
        if (!series || !episode) return textResponse('Bölüm bilgisi eksik', 400);
        return jsonResponse(await extractEpisodeStream(series, episode));
      }
      if (p === '/api/ozgur/meta' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const requests = Array.isArray(body.requests)
          ? (body.requests as Array<{key?: string; url?: string; urls?: string[]; title?: string}>)
          : [];
        return jsonResponse(await getMetaForRequests(requests));
      }
      if (p === '/api/ozgur/youtube-key' && method === 'POST') {
        return jsonResponse({ok: true});
      }
      if (p === '/api/ozgur/live' && method === 'GET') {
        const refresh = urlObj.searchParams.get('refresh') === '1' || urlObj.searchParams.get('refresh') === 'true';
        return jsonResponse(await getLiveChannels(refresh));
      }
      if (p === '/api/ozgur/iptv/load' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const source = body.source as IptvSourceInput | undefined;
        if (!source) return textResponse('IPTV kaynağı eksik', 400);
        return jsonResponse(await loadIptvList(source));
      }
      if (p === '/api/ozgur/iptv/vod' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const source = body.source as IptvSourceInput | undefined;
        if (!source) return textResponse('IPTV kaynağı eksik', 400);
        return jsonResponse(await loadIptvVod(source));
      }
      if (p === '/api/ozgur/iptv/epg' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const url = String(body.url ?? '');
        const channels = Array.isArray(body.channels) ? (body.channels as EpgQuery[]) : [];
        return jsonResponse(await loadIptvEpg(url, channels).catch(() => ({})));
      }
      if (p === '/api/ozgur/tmdb' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const key = String(body.key ?? '').trim();
        const apiPath = String(body.path ?? '');
        const params = (body.params ?? {}) as Record<string, string>;
        if (!key || !apiPath.startsWith('/')) return textResponse('Geçersiz TMDB isteği', 400);
        if (key === 'dev') {
          if (apiPath === '/configuration') {
            return jsonResponse({images: {secure_base_url: 'https://image.tmdb.org/t/p/'}});
          }
          return jsonResponse({results: [], genres: [], credits: {cast: [], crew: []}});
        }
        const qs = new URLSearchParams({api_key: key, ...params});
        const resp = await nativeTunnelFetch(`https://api.themoviedb.org/3${apiPath}?${qs.toString()}`);
        const text = await resp.text();
        if (!resp.ok) return textResponse(text, resp.status);
        return textResponse(text, 200, 'application/json; charset=utf-8');
      }
      if (p === '/api/ozgur/subtitles/search' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const key = String(body.key ?? '').trim();
        const query = (body.query ?? {}) as Record<string, string>;
        if (!key) return textResponse('OpenSubtitles anahtarı gerekli', 400);
        const qs = new URLSearchParams();
        if (query.imdbId) qs.set('imdb_id', query.imdbId.replace(/^tt/, ''));
        if (query.title) qs.set('query', query.title);
        if (query.languages) qs.set('languages', query.languages);
        const resp = await nativeTunnelFetch(`https://api.opensubtitles.com/api/v1/subtitles?${qs.toString()}`, {
          headers: {'Api-Key': key, 'User-Agent': 'OzgurceIzleAndroid v2.3.0'},
        });
        if (!resp.ok) return textResponse(await resp.text(), resp.status);
        const data = (await resp.json()) as {
          data?: Array<{
            attributes?: {
              language?: string;
              release?: string;
              download_count?: number;
              files?: Array<{file_id: number; file_name?: string}>;
            };
          }>;
        };
        const hits = (data.data ?? []).flatMap(entry => {
          const attrs = entry.attributes;
          const firstFile = attrs?.files?.[0];
          if (!firstFile) return [];
          return [
            {
              fileId: firstFile.file_id,
              fileName: firstFile.file_name || attrs?.release || 'Altyazı',
              language: attrs?.language || 'tr',
              downloads: attrs?.download_count ?? 0,
            },
          ];
        });
        return jsonResponse(hits);
      }
      if (p === '/api/ozgur/subtitles/download' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const key = String(body.key ?? '').trim();
        const fileId = Number(body.fileId);
        if (!key || !fileId) return textResponse('Geçersiz altyazı isteği', 400);
        const dlResp = await nativeTunnelFetch('https://api.opensubtitles.com/api/v1/download', {
          method: 'POST',
          headers: {
            'Api-Key': key,
            'Content-Type': 'application/json',
            'User-Agent': 'OzgurceIzleAndroid v2.3.0',
          },
          body: JSON.stringify({file_id: fileId}),
        });
        if (!dlResp.ok) return textResponse(await dlResp.text(), dlResp.status);
        const dlJson = (await dlResp.json()) as {link?: string};
        if (!dlJson.link) return textResponse('Altyazı bağlantısı bulunamadı', 404);
        const subResp = await nativeTunnelFetch(dlJson.link);
        const srt = await subResp.text();
        return jsonResponse(srtToVtt(srt));
      }
      if (p === '/api/ozgur/ai/status' && method === 'GET') {
        return jsonResponse({configured: false});
      }
      if (p === '/api/ozgur/ai/recommend' && method === 'POST') {
        return jsonResponse({error: 'Yerel içerik robotu aktif.'}, 503);
      }
      if (p === '/api/ozgur/ai/summarize' && method === 'POST') {
        const body = await readBodyAsJson(init);
        const title = String(body.title ?? '').trim() || 'Bu yapım';
        const year = body.year ? ` (${String(body.year)})` : '';
        const mediaLabel = body.mediaType === 'series' ? 'dizi' : 'film';
        const genres = Array.isArray(body.genres) ? (body.genres as string[]).filter(Boolean) : [];
        const rawDesc = String(body.description ?? '').trim();
        const spoilerFreeSummary = rawDesc
          ? rawDesc
          : `${title}${year}, ${genres.length > 0 ? genres.join(', ').toLowerCase() : 'sinema'} türünde öne çıkan sürükleyici bir ${mediaLabel}.`;
        return jsonResponse({
          spoilerFreeSummary,
          whyWatch:
            genres.length > 0
              ? `${genres.slice(0, 2).join(' ve ')} atmosferini seven izleyiciler için güçlü bir kurgu ve akıcı tempo sunar.`
              : `Hikaye akışı ve atmosferiyle keyifli bir izleme deneyimi sunar.`,
          moodTags: genres.length > 0 ? genres.slice(0, 3) : ['Sürükleyici', 'Atmosferik', 'Önerilen'],
          audienceNote: `Özellikle ${genres[0]?.toLowerCase() || 'kaliteli'} yapımlardan hoşlanan izleyiciler için ideal.`,
        });
      }
      return null;
    } catch (err) {
      return textResponse(err instanceof Error ? err.message : 'İstek işlenemedi', 500);
    }
  };

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (rawUrl.startsWith('/api/ozgur/') || rawUrl.startsWith(`${window.location.origin}/api/ozgur/`)) {
        const urlObj = new URL(rawUrl, window.location.origin);
        const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
        const handled = await handleApiRequest(urlObj, method, init);
        if (handled) return handled;
      }
    } catch {
      // fall through to originalFetch
    }
    return originalFetch(input, init);
  };
}
