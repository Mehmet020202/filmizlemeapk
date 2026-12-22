import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  PROVIDERS,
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
  browseSeyirTurkCatalog,
  getSeyirTurkDirectory,
  getSeyirTurkStatus,
  isSafePublicHttpUrl,
  loginSeyirTurkAccount,
  logoutSeyirTurkAccount,
  searchCatalog,
  setAnizmCookie,
  setProviderCookie,
} from './server/catalog.ts';
import type {EpisodeItem, MediaItem} from './server/catalog.ts';
import {
  cancelDownloadJob,
  deleteDownloadJob,
  getDownloadOptions,
  getDownloadPlayback,
  listDownloadJobs,
  serveDownloadFile,
  startDownloadJob,
  streamFastDownload,
  unwrapDownloadTarget,
} from './server/download.ts';
import {getLiveChannels, loadIptvEpg, loadIptvList, loadIptvVod} from './server/iptv.ts';
import type {EpgQuery, IptvSourceInput} from './server/iptv.ts';
import {aiRecommend, aiSummarize, isAiConfigured} from './server/ai.ts';

const PORT = 3000;
const app = express();
app.use(express.json({limit: '4mb'}));

// ── Remote Control State (SSE + PIN) ──
interface RemoteSession {
  pin: string;
  clients: Set<express.Response>;
  createdAt: number;
}
const remoteSessions = new Map<string, RemoteSession>();

function generatePin(): string {
  return String(crypto.randomInt(1000, 9999));
}

// ── Watch Together Rooms (SSE + Sync + Chat) ──
interface RoomMessage {
  id: string;
  sender: string;
  text: string;
  at: number;
}

interface WatchRoom {
  code: string;
  title: string;
  mediaUrl: string;
  streamUrl: string;
  poster: string;
  playing: boolean;
  position: number;
  updatedAt: number;
  host: string;
  participants: Set<string>;
  messages: RoomMessage[];
  clients: Set<express.Response>;
}
const watchRooms = new Map<string, WatchRoom>();

function broadcastRoom(room: WatchRoom, eventName: string, data: unknown) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of room.clients) {
    res.write(payload);
  }
}

function serializeRoom(room: WatchRoom) {
  return {
    code: room.code,
    title: room.title,
    mediaUrl: room.mediaUrl,
    streamUrl: room.streamUrl,
    poster: room.poster,
    playing: room.playing,
    position: room.position,
    updatedAt: room.updatedAt,
    host: room.host,
    participantCount: Math.max(1, room.clients.size),
    messages: room.messages.slice(-40),
  };
}

// ── Cross-Device Transfer Slots ──
let activeTransfer: {code: string; payload: string | null; createdAt: number} | null = null;

// ── Catalog & Stream Endpoints ──
app.get('/api/ozgur/providers', (_req, res) => {
  res.json(PROVIDERS);
});

app.get('/api/ozgur/health', (_req, res) => {
  res.json(getProviderHealth());
});

app.get('/api/ozgur/popular', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    res.json(await getPopularCatalog(refresh));
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Katalog alınamadı');
  }
});

app.get('/api/ozgur/latest', async (req, res) => {
  try {
    const provider = String(req.query.provider ?? 'all').trim() || 'all';
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    res.json(await getLatestCatalog(provider, refresh));
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'En son yüklenenler alınamadı');
  }
});

app.get('/api/ozgur/recommended', async (req, res) => {
  try {
    const provider = String(req.query.provider ?? 'all').trim() || 'all';
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    res.json(await getRecommendedCatalog(provider, refresh));
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Tavsiye edilenler alınamadı');
  }
});

app.get('/api/ozgur/page', async (req, res) => {
  try {
    const section = String(req.query.section ?? 'all').trim() || 'all';
    const provider = String(req.query.provider ?? 'all').trim() || 'all';
    const rawMode = String(req.query.mode ?? 'popular').trim();
    const mode = rawMode === 'latest' || rawMode === 'recommended' ? rawMode : 'popular';
    const page = Math.max(2, Number.parseInt(String(req.query.page ?? '2'), 10) || 2);
    res.json(await getPagedCatalog({section, provider, mode, page}));
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Ek sayfa alınamadı');
  }
});

app.get('/api/ozgur/anizm/status', (_req, res) => {
  res.json(getAnizmStatus());
});

app.post('/api/ozgur/anizm/cookie', (req, res) => {
  const cookie = String(req.body?.cookie ?? '');
  const userAgent = typeof req.body?.userAgent === 'string' ? req.body.userAgent : undefined;
  setAnizmCookie(cookie, userAgent);
  res.json(getAnizmStatus());
});

app.get('/api/ozgur/provider/status', (req, res) => {
  const providerId = String(req.query.providerId ?? 'hdfilmcehennemi');
  res.json(getProviderCookieStatus(providerId));
});

app.get('/api/ozgur/seyirturk/status', (_req, res) => {
  res.json(getSeyirTurkStatus());
});

app.post('/api/ozgur/seyirturk/login', async (req, res) => {
  try {
    const username = String(req.body?.username ?? '');
    const password = String(req.body?.password ?? '');
    const result = await loginSeyirTurkAccount(username, password);
    res.status(result.ok ? 200 : 401).json({
      ok: result.ok,
      error: result.error ?? null,
      status: result.status,
    });
  } catch (err) {
    res.status(500).json({ok: false, error: err instanceof Error ? err.message : 'Giriş yapılamadı'});
  }
});

app.post('/api/ozgur/seyirturk/logout', (_req, res) => {
  const status = logoutSeyirTurkAccount();
  res.json({ok: true, status});
});

app.get('/api/ozgur/seyirturk/directory', async (req, res) => {
  try {
    const mediaType = String(req.query.type ?? 'movie') === 'series' ? 'series' : 'movie';
    res.json(await getSeyirTurkDirectory(mediaType));
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'seyirTURK dizini alınamadı'});
  }
});

app.get('/api/ozgur/seyirturk/browse', async (req, res) => {
  try {
    const mediaType = String(req.query.type ?? 'movie') === 'series' ? 'series' : 'movie';
    const site = String(req.query.site ?? 'all');
    const siteName = typeof req.query.siteName === 'string' ? req.query.siteName : undefined;
    const category = String(req.query.category ?? 'all');
    const genre = String(req.query.genre ?? 'all');
    const query = String(req.query.q ?? '');
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
    const forceRefresh = String(req.query.refresh ?? '') === '1';
    res.json(await browseSeyirTurkCatalog({mediaType, site, siteName, category, genre, query, page, forceRefresh}));
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'seyirTURK içeriği yüklenemedi'});
  }
});

app.post('/api/ozgur/provider/cookie', (req, res) => {
  const providerId = String(req.body?.providerId ?? 'hdfilmcehennemi');
  const cookie = String(req.body?.cookie ?? '');
  const userAgent = typeof req.body?.userAgent === 'string' ? req.body.userAgent : undefined;
  setProviderCookie(providerId, cookie, userAgent);
  res.json(getProviderCookieStatus(providerId));
});

app.get('/api/ozgur/search', async (req, res) => {
  try {
    const q = String(req.query.q ?? '').trim();
    if (!q) return res.json([]);
    const list = await searchCatalog(q);
    res.json(list);
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Arama başarısız');
  }
});

app.post('/api/ozgur/details', async (req, res) => {
  try {
    const item = req.body as MediaItem;
    if (!item?.url) return res.status(400).send('Geçersiz içerik');
    const details = await getDetailsForItem(item);
    res.json(details);
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Detaylar alınamadı');
  }
});

app.post('/api/ozgur/stream/movie', async (req, res) => {
  try {
    const item = req.body?.item as MediaItem;
    if (!item) return res.status(400).send('İçerik eksik');
    const stream = await extractMovieStream(item);
    res.json(stream);
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Akış bulunamadı');
  }
});

app.post('/api/ozgur/stream/episode', async (req, res) => {
  try {
    const series = req.body?.series as MediaItem;
    const episode = req.body?.episode as EpisodeItem;
    if (!series || !episode) return res.status(400).send('Bölüm bilgisi eksik');
    const stream = await extractEpisodeStream(series, episode);
    res.json(stream);
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Bölüm akışı bulunamadı');
  }
});

app.post('/api/ozgur/meta', async (req, res) => {
  try {
    const requests = Array.isArray(req.body?.requests) ? req.body.requests : [];
    res.json(await getMetaForRequests(requests));
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Meta bilgileri alınamadı');
  }
});

app.post('/api/ozgur/youtube-key', (_req, res) => {
  res.json({ok: true});
});

// ── High-Speed Multi-Connection Download Endpoints ──
app.get('/api/ozgur/download', (req, res) => {
  void streamFastDownload(req, res);
});

app.post('/api/ozgur/downloads/options', async (req, res) => {
  try {
    const url = String(req.body?.url ?? '').trim();
    const referer = typeof req.body?.referer === 'string' ? req.body.referer : undefined;
    if (!url) return res.status(400).send('URL gerekli');
    res.json(await getDownloadOptions(url, referer));
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Seçenekler alınamadı');
  }
});

app.post('/api/ozgur/downloads/start', (req, res) => {
  const rawUrl = String(req.body?.url ?? '').trim();
  const choice = req.body?.choice as {variantUrl?: string; quality?: string; connections?: number; referer?: string} | undefined;
  const rawChosen = choice?.variantUrl?.trim() ? choice.variantUrl.trim() : rawUrl;
  const unwrapped = unwrapDownloadTarget(
    rawChosen,
    typeof choice?.referer === 'string'
      ? choice.referer
      : typeof req.body?.referer === 'string'
        ? req.body.referer
        : undefined,
  );
  if (!isSafePublicHttpUrl(unwrapped.url)) {
    return res.status(400).send('Geçersiz akış adresi');
  }
  const job = startDownloadJob({
    id: String(req.body?.id ?? `dl-${Date.now()}`),
    title: String(req.body?.title ?? 'Video'),
    url: unwrapped.url,
    referer: unwrapped.referer,
    deleteAfterWatch: Boolean(req.body?.deleteAfterWatch),
    quality: choice?.quality || undefined,
    connections: typeof choice?.connections === 'number' ? choice.connections : typeof req.body?.connections === 'number' ? req.body.connections : 8,
  });
  res.json(job);
});

app.get('/api/ozgur/downloads', (_req, res) => {
  res.json(listDownloadJobs());
});

app.post('/api/ozgur/downloads/cancel', (req, res) => {
  res.json(cancelDownloadJob(String(req.body?.id ?? '')));
});

app.post('/api/ozgur/downloads/delete', (req, res) => {
  res.json(deleteDownloadJob(String(req.body?.id ?? '')));
});

app.post('/api/ozgur/downloads/play', (req, res) => {
  try {
    res.json(getDownloadPlayback(String(req.body?.id ?? '')));
  } catch (err) {
    res.status(404).send(err instanceof Error ? err.message : 'Dosya bulunamadı');
  }
});

app.get('/api/ozgur/downloads/file/:id', (req, res) => {
  serveDownloadFile(req, res, String(req.params.id ?? ''));
});

// ── Live TV & IPTV Endpoints ──
app.get('/api/ozgur/live', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const channels = await getLiveChannels(refresh);
    res.json(channels);
  } catch (err) {
    res.status(500).send(err instanceof Error ? err.message : 'Canlı TV listesi alınamadı');
  }
});

app.post('/api/ozgur/iptv/load', async (req, res) => {
  try {
    const source = req.body?.source as IptvSourceInput;
    if (!source) return res.status(400).send('IPTV kaynağı eksik');
    const list = await loadIptvList(source);
    res.json(list);
  } catch (err) {
    res.status(400).send(err instanceof Error ? err.message : 'IPTV listesi yüklenemedi');
  }
});

app.post('/api/ozgur/iptv/vod', async (req, res) => {
  try {
    const source = req.body?.source as IptvSourceInput;
    if (!source) return res.status(400).send('IPTV kaynağı eksik');
    const items = await loadIptvVod(source);
    res.json(items);
  } catch (err) {
    res.status(400).send(err instanceof Error ? err.message : 'VOD listesi yüklenemedi');
  }
});

app.post('/api/ozgur/iptv/epg', async (req, res) => {
  try {
    const url = String(req.body?.url ?? '');
    const channels = Array.isArray(req.body?.channels) ? (req.body.channels as EpgQuery[]) : [];
    const data = await loadIptvEpg(url, channels);
    res.json(data);
  } catch {
    res.json({});
  }
});

// ── TMDB & OpenSubtitles Proxies ──
app.post('/api/ozgur/tmdb', async (req, res) => {
  try {
    const key = String(req.body?.key ?? '').trim();
    const apiPath = String(req.body?.path ?? '');
    const params = (req.body?.params ?? {}) as Record<string, string>;
    if (!key || !apiPath.startsWith('/')) return res.status(400).send('Geçersiz TMDB isteği');

    if (key === 'dev') {
      if (apiPath === '/configuration') return res.json({images: {secure_base_url: 'https://image.tmdb.org/t/p/'}});
      return res.json({results: [], genres: [], credits: {cast: [], crew: []}});
    }

    const qs = new URLSearchParams({api_key: key, ...params});
    const url = `https://api.themoviedb.org/3${apiPath}?${qs.toString()}`;
    const resp = await fetch(url, {signal: AbortSignal.timeout(7000)});
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).send(text);
    res.type('application/json').send(text);
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'TMDB erişim hatası');
  }
});

app.post('/api/ozgur/subtitles/search', async (req, res) => {
  try {
    const key = String(req.body?.key ?? '').trim();
    const query = (req.body?.query ?? {}) as Record<string, string>;
    if (!key) return res.status(400).send('OpenSubtitles anahtarı gerekli');
    const qs = new URLSearchParams();
    if (query.imdbId) qs.set('imdb_id', query.imdbId.replace(/^tt/, ''));
    if (query.title) qs.set('query', query.title);
    if (query.languages) qs.set('languages', query.languages);
    const resp = await fetch(`https://api.opensubtitles.com/api/v1/subtitles?${qs.toString()}`, {
      headers: {
        'Api-Key': key,
        'User-Agent': 'OzgurceIzleWeb v2.3.0',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return res.status(resp.status).send(await resp.text());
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
    res.json(hits);
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'Altyazı araması başarısız');
  }
});

app.post('/api/ozgur/subtitles/download', async (req, res) => {
  try {
    const key = String(req.body?.key ?? '').trim();
    const fileId = Number(req.body?.fileId);
    if (!key || !fileId) return res.status(400).send('Geçersiz altyazı isteği');
    const dlResp = await fetch('https://api.opensubtitles.com/api/v1/download', {
      method: 'POST',
      headers: {
        'Api-Key': key,
        'Content-Type': 'application/json',
        'User-Agent': 'OzgurceIzleWeb v2.3.0',
      },
      body: JSON.stringify({file_id: fileId}),
      signal: AbortSignal.timeout(8000),
    });
    if (!dlResp.ok) return res.status(dlResp.status).send(await dlResp.text());
    const dlJson = (await dlResp.json()) as {link?: string};
    if (!dlJson.link) return res.status(404).send('Altyazı bağlantısı bulunamadı');
    const subResp = await fetch(dlJson.link, {signal: AbortSignal.timeout(8000)});
    const srt = await subResp.text();
    res.json(srtToVtt(srt));
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'Altyazı indirilemedi');
  }
});

function srtToVtt(raw: string): string {
  if (/^\s*WEBVTT/i.test(raw)) return raw;
  const cleaned = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const vttBody = cleaned.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${vttBody}`;
}

// ── Subtitle / Poster CORS Proxy ──
app.get('/api/ozgur/proxy', async (req, res) => {
  try {
    const target = String(req.query.url ?? '');
    const ref = String(req.query.ref ?? '').trim();
    if (!isSafePublicHttpUrl(target)) return res.status(400).send('Geçersiz URL');
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
    if (ref && isSafePublicHttpUrl(ref)) {
      headers.Referer = ref;
      headers.Origin = new URL(ref).origin;
    }
    const resp = await fetch(target, {headers, signal: AbortSignal.timeout(10000)});
    if (!resp.ok) return res.status(resp.status).send('Kaynak yanıt vermedi');
    if (req.query.sub === '1') {
      const text = await resp.text();
      res.type('text/vtt; charset=utf-8').send(srtToVtt(text));
      return;
    }
    const contentType = resp.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    const buf = Buffer.from(await resp.arrayBuffer());
    res.send(buf);
  } catch (err) {
    res.status(502).send(err instanceof Error ? err.message : 'Vekil hatası');
  }
});

// ── HLS & Video Stream Referer/Origin/Cookie Proxy ──
function rewriteHlsPlaylist(body: string, baseUrl: string, ref: string, ck = ''): string {
  const wrap = (rawRef: string) => {
    try {
      const abs = new URL(rawRef, baseUrl).toString();
      if (!isSafePublicHttpUrl(abs)) return rawRef;
      const qs = new URLSearchParams();
      if (ref) qs.set('ref', ref);
      if (ck) qs.set('ck', ck);
      qs.set('url', abs);
      return `/api/ozgur/hls-proxy?${qs.toString()}`;
    } catch {
      return rawRef;
    }
  };
  return body
    .split(/\r?\n/)
    .map(line => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_, u: string) => `URI="${wrap(u)}"`);
      }
      return wrap(trimmed);
    })
    .join('\n');
}

app.get('/api/ozgur/hls-proxy', async (req, res) => {
  try {
    const target = String(req.query.url ?? '').trim();
    const ref = String(req.query.ref ?? '').trim();
    const ck = String(req.query.ck ?? '').trim();
    if (!isSafePublicHttpUrl(target)) {
      res.status(400).send('Geçersiz akış adresi');
      return;
    }
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    if (ref && isSafePublicHttpUrl(ref)) {
      headers.Referer = ref;
      headers.Origin = new URL(ref).origin;
    }
    if (ck) {
      headers.Cookie = ck;
    }
    if (typeof req.headers.range === 'string') {
      headers.Range = req.headers.range;
    }

    const upstream = await fetch(target, {headers, signal: AbortSignal.timeout(12_000)});
    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status).send('Kaynak sunucu yanıt vermedi');
      return;
    }

    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    const looksPlaylist = ct.includes('mpegurl') || ct.startsWith('text/') || /\.(?:m3u8|txt)(?:$|\?)/i.test(target) || /\/w\//i.test(target);
    if (looksPlaylist) {
      const rawText = await upstream.text();
      if (/^\s*#EXTM3U/i.test(rawText)) {
        const rewritten = rewriteHlsPlaylist(rawText, upstream.url || target, ref, ck);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(rewritten);
        return;
      }
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'text/plain; charset=utf-8');
      res.send(rawText);
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'video/mp2t';
    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const acceptRanges = upstream.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);

    if (!upstream.body) {
      res.end();
      return;
    }
    const {Readable} = await import('node:stream');
    const readable = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
    req.on('close', () => readable.destroy());
    readable.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    readable.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).send(err instanceof Error ? err.message : 'Akış vekili hatası');
    }
  }
});

// ── Phone Remote Control Endpoints ──
app.post('/api/ozgur/remote/start', (req, res) => {
  const origin = String(req.body?.origin ?? '').replace(/\/+$/, '');
  const pin = generatePin();
  remoteSessions.set(pin, {pin, clients: new Set(), createdAt: Date.now()});
  const url = `${origin}/remote?pin=${pin}`;
  res.json({running: true, url, pin});
});

app.post('/api/ozgur/remote/stop', (req, res) => {
  const pin = String(req.body?.pin ?? '');
  const session = remoteSessions.get(pin);
  if (session) {
    for (const c of session.clients) c.end();
    remoteSessions.delete(pin);
  }
  res.json({ok: true});
});

app.get('/api/ozgur/remote/events', (req, res) => {
  const pin = String(req.query.pin ?? '');
  const session = remoteSessions.get(pin);
  if (!session) return res.status(404).end();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  session.clients.add(res);
  res.write(`data: ${JSON.stringify({action: 'connected', query: pin})}\n\n`);

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    session.clients.delete(res);
  });
});

app.post('/api/ozgur/remote/send', (req, res) => {
  const pin = String(req.body?.pin ?? '');
  const session = remoteSessions.get(pin);
  if (!session) return res.status(404).send('Kumanda oturumu bulunamadı veya kapandı.');
  const payload = {
    action: String(req.body?.action ?? 'key'),
    query: String(req.body?.query ?? ''),
    x: typeof req.body?.x === 'number' ? req.body.x : undefined,
    y: typeof req.body?.y === 'number' ? req.body.y : undefined,
  };
  const wire = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of session.clients) {
    client.write(wire);
  }
  res.json({ok: true, delivered: session.clients.size});
});

// ── Watch Together Rooms ──
app.post('/api/ozgur/rooms', (req, res) => {
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  const room: WatchRoom = {
    code,
    title: String(req.body?.title ?? 'Birlikte İzle Odası'),
    mediaUrl: String(req.body?.mediaUrl ?? ''),
    streamUrl: String(req.body?.streamUrl ?? ''),
    poster: String(req.body?.poster ?? ''),
    playing: false,
    position: 0,
    updatedAt: Date.now(),
    host: String(req.body?.host ?? 'Ev Sahibi'),
    participants: new Set([String(req.body?.host ?? 'Ev Sahibi')]),
    messages: [
      {
        id: crypto.randomUUID(),
        sender: 'Sistem',
        text: `${String(req.body?.host ?? 'Ev Sahibi')} odayı oluşturdu.`,
        at: Date.now(),
      },
    ],
    clients: new Set(),
  };
  watchRooms.set(code, room);
  res.json(serializeRoom(room));
});

app.get('/api/ozgur/rooms/:code', (req, res) => {
  const room = watchRooms.get(String(req.params.code).toUpperCase());
  if (!room) return res.status(404).send('Oda bulunamadı.');
  res.json(serializeRoom(room));
});

app.get('/api/ozgur/rooms/:code/events', (req, res) => {
  const room = watchRooms.get(String(req.params.code).toUpperCase());
  if (!room) return res.status(404).end();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  room.clients.add(res);
  res.write(`event: state\ndata: ${JSON.stringify(serializeRoom(room))}\n\n`);
  broadcastRoom(room, 'presence', {participantCount: Math.max(1, room.clients.size)});

  const keepAlive = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => {
    clearInterval(keepAlive);
    room.clients.delete(res);
    broadcastRoom(room, 'presence', {participantCount: Math.max(1, room.clients.size)});
  });
});

app.post('/api/ozgur/rooms/:code/sync', (req, res) => {
  const room = watchRooms.get(String(req.params.code).toUpperCase());
  if (!room) return res.status(404).send('Oda bulunamadı.');
  if (typeof req.body?.playing === 'boolean') room.playing = req.body.playing;
  if (typeof req.body?.position === 'number') room.position = req.body.position;
  if (typeof req.body?.title === 'string' && req.body.title) room.title = req.body.title;
  if (typeof req.body?.streamUrl === 'string' && req.body.streamUrl) room.streamUrl = req.body.streamUrl;
  room.updatedAt = Date.now();
  const state = serializeRoom(room);
  broadcastRoom(room, 'sync', {
    playing: room.playing,
    position: room.position,
    title: room.title,
    streamUrl: room.streamUrl,
    sender: String(req.body?.sender ?? ''),
    updatedAt: room.updatedAt,
  });
  res.json(state);
});

app.post('/api/ozgur/rooms/:code/chat', (req, res) => {
  const room = watchRooms.get(String(req.params.code).toUpperCase());
  if (!room) return res.status(404).send('Oda bulunamadı.');
  const text = String(req.body?.text ?? '').trim().slice(0, 500);
  const sender = String(req.body?.sender ?? 'Misafir').trim().slice(0, 40) || 'Misafir';
  if (!text) return res.status(400).send('Boş mesaj');
  const msg: RoomMessage = {id: crypto.randomUUID(), sender, text, at: Date.now()};
  room.messages.push(msg);
  if (room.messages.length > 100) room.messages.shift();
  broadcastRoom(room, 'chat', msg);
  res.json(msg);
});

// ── Cross-Device Transfer Endpoints ──
app.post('/api/ozgur/transfer/receive-start', (req, res) => {
  const slot = crypto.randomInt(10, 99);
  const pin = crypto.randomInt(1000, 9999);
  const code = `OZG-${slot}-${pin}`;
  activeTransfer = {code, payload: null, createdAt: Date.now()};
  res.json({code, address: req.headers.host || 'localhost:3000'});
});

app.get('/api/ozgur/transfer/receive-poll', (_req, res) => {
  if (!activeTransfer || !activeTransfer.payload) return res.json(null);
  const data = activeTransfer.payload;
  activeTransfer.payload = null;
  res.json(data);
});

app.post('/api/ozgur/transfer/receive-stop', (_req, res) => {
  activeTransfer = null;
  res.json({ok: true});
});

app.post('/api/ozgur/transfer/send', (req, res) => {
  const code = String(req.body?.code ?? '').trim().toUpperCase();
  const payload = String(req.body?.payload ?? '');
  if (!activeTransfer || activeTransfer.code !== code) {
    return res.status(404).send('Alıcı kodu eşleşmedi. Diğer cihazda "Al" sekmesinin açık olduğundan emin ol.');
  }
  activeTransfer.payload = payload;
  res.json({ok: true});
});

// ── Gemini AI Content Robot & Summary Endpoints ──
app.get('/api/ozgur/ai/status', (_req, res) => {
  res.json({configured: isAiConfigured()});
});

app.post('/api/ozgur/ai/recommend', async (req, res) => {
  try {
    const prompt = String(req.body?.prompt ?? '').trim();
    if (!prompt) return res.status(400).send('İstek metni boş olamaz.');
    if (!isAiConfigured()) {
      return res.status(503).json({error: 'GEMINI_API_KEY ayarlı değil.'});
    }
    const result = await aiRecommend({
      prompt,
      catalogSummary: Array.isArray(req.body?.catalogSummary) ? req.body.catalogSummary : [],
      historyTitles: Array.isArray(req.body?.historyTitles) ? req.body.historyTitles : [],
      favoriteGenres: Array.isArray(req.body?.favoriteGenres) ? req.body.favoriteGenres : [],
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Yapay zeka yanıtı alınamadı';
    res.status(500).json({error: msg});
  }
});

app.post('/api/ozgur/ai/summarize', async (req, res) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    if (!title) return res.status(400).send('Başlık gerekli.');
    if (!isAiConfigured()) {
      return res.status(503).json({error: 'GEMINI_API_KEY ayarlı değil.'});
    }
    const result = await aiSummarize({
      title,
      originalTitle: req.body?.originalTitle,
      year: req.body?.year,
      mediaType: String(req.body?.mediaType ?? 'movie'),
      description: req.body?.description,
      genres: Array.isArray(req.body?.genres) ? req.body.genres : [],
      episodeTitle: req.body?.episodeTitle,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Özet oluşturulamadı';
    res.status(500).json({error: msg});
  }
});

// ── Frontend Serving (Vite Dev Middleware or Static Dist) ──
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build bulunamadı. Önce npm run build çalıştırın.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Özgürce İzle sunucusu http://0.0.0.0:${PORT} adresinde hazır`);
  });
}

void startServer();
