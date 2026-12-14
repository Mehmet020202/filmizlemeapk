import type {EpisodeItem, MediaItem} from './catalog.ts';
import {serverFetch} from './httpFetch.ts';

export interface LiveChannel {
  id: string;
  name: string;
  logo: string;
  group: string;
  quality: string;
  url: string;
  isPartTime: boolean;
  isGeoBlocked: boolean;
  tvgId: string;
  tvgName: string;
  chno: number | null;
  hasCatchup: boolean;
}

export type IptvSourceInput =
  | {kind: 'm3u'; url?: string; text?: string}
  | {kind: 'xtream'; server: string; username: string; password: string};

export interface XtreamAccount {
  expiresAt: number | null;
  maxConnections: number | null;
  activeConnections: number | null;
  status: string;
}

export interface IptvList {
  channels: LiveChannel[];
  epgUrl: string;
  account: XtreamAccount | null;
}

export type IptvVodItem = MediaItem & {group: string};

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

const PLAYLIST_URL = 'https://iptv-org.github.io/iptv/languages/tur.m3u';
const CACHE_TTL_MS = 60 * 60 * 1000;

const PAY_BRANDS = [
  'bein',
  's sport',
  'eurosport',
  'disney',
  'cartoon network',
  'nickelodeon',
  'babytv',
  'babyfirst',
  'national geographic',
  'viasat',
  'fx (',
  'moviesmart',
  'love nature',
  'stingray',
  'automoto',
  'chasse & peche',
  'science & vie',
  'persiana',
  'tod ',
  'tivibu',
  'digiturk',
  'd-smart',
];

const FALLBACK_CHANNELS: LiveChannel[] = [
  {
    id: 'trt1',
    name: 'TRT 1',
    logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/41/TRT_1_logo_%282021%29.svg/320px-TRT_1_logo_%282021%29.svg.png',
    group: 'Ulusal',
    quality: '1080p',
    url: 'https://tv-trt1.medya.trt.com.tr/master.m3u8',
    isPartTime: false,
    isGeoBlocked: false,
    tvgId: 'TRT1.tr',
    tvgName: 'TRT 1',
    chno: 1,
    hasCatchup: false,
  },
  {
    id: 'trthaber',
    name: 'TRT Haber',
    logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c8/TRT_Haber_logo_%282020%29.svg/320px-TRT_Haber_logo_%282020%29.svg.png',
    group: 'Haber',
    quality: '1080p',
    url: 'https://tv-trthaber.medya.trt.com.tr/master.m3u8',
    isPartTime: false,
    isGeoBlocked: false,
    tvgId: 'TRTHaber.tr',
    tvgName: 'TRT Haber',
    chno: 2,
    hasCatchup: false,
  },
  {
    id: 'trtbelgesel',
    name: 'TRT Belgesel',
    logo: '',
    group: 'Belgesel',
    quality: '1080p',
    url: 'https://tv-trtbelgesel.medya.trt.com.tr/master.m3u8',
    isPartTime: false,
    isGeoBlocked: false,
    tvgId: 'TRTBelgesel.tr',
    tvgName: 'TRT Belgesel',
    chno: 3,
    hasCatchup: false,
  },
  {
    id: 'trtcocuk',
    name: 'TRT Çocuk',
    logo: '',
    group: 'Çocuk',
    quality: '1080p',
    url: 'https://tv-trtcocuk.medya.trt.com.tr/master.m3u8',
    isPartTime: false,
    isGeoBlocked: false,
    tvgId: 'TRTCocuk.tr',
    tvgName: 'TRT Çocuk',
    chno: 4,
    hasCatchup: false,
  },
  {
    id: 'trtspor',
    name: 'TRT Spor',
    logo: '',
    group: 'Spor',
    quality: '1080p',
    url: 'https://tv-trtspor1.medya.trt.com.tr/master.m3u8',
    isPartTime: false,
    isGeoBlocked: false,
    tvgId: 'TRTSpor.tr',
    tvgName: 'TRT Spor',
    chno: 5,
    hasCatchup: false,
  },
];

let cachedLive: {at: number; list: LiveChannel[]} | null = null;

function extractAttr(line: string, attr: string): string {
  const re = new RegExp(`${attr}="([^"]*)"`, 'i');
  const m = re.exec(line);
  return m ? m[1].trim() : '';
}

const GROUP_TR_MAP: Record<string, string> = {
  news: 'Haber',
  sports: 'Spor',
  entertainment: 'Eğlence',
  movies: 'Sinema',
  documentary: 'Belgesel',
  kids: 'Çocuk',
  music: 'Müzik',
  education: 'Eğitim',
  general: 'Genel',
  culture: 'Kültür',
  religious: 'Dini',
  business: 'Ekonomi',
  lifestyle: 'Yaşam',
  legislative: 'Meclis',
  undefined: 'Genel',
};

function normalizeGroup(raw: string): string {
  if (!raw) return 'Genel';
  const first = raw.split(';')[0].trim();
  const key = first.toLowerCase();
  return GROUP_TR_MAP[key] ?? first;
}

export function parseM3uText(text: string, filterPayBrands = false): {channels: LiveChannel[]; epgUrl: string} {
  const lines = text.split(/\r?\n/);
  const header = lines[0] ?? '';
  const epgUrl = extractAttr(header, 'url-tvg') || extractAttr(header, 'x-tvg-url');
  const channels: LiveChannel[] = [];
  let pendingInfo: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      pendingInfo = line;
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!/^https?:\/\//i.test(line)) {
      pendingInfo = null;
      continue;
    }
    const info = pendingInfo ?? '#EXTINF:-1,Kanal';
    pendingInfo = null;

    const commaIdx = info.lastIndexOf(',');
    let rawName = commaIdx >= 0 ? info.slice(commaIdx + 1).trim() : 'Kanal';
    const isPartTime = /\[Not 24\/7\]/i.test(rawName);
    const isGeoBlocked = /\[Geo-blocked\]/i.test(rawName);
    const qMatch = /\((\d{3,4}p)\)/i.exec(rawName);
    const quality = qMatch ? qMatch[1] : '';
    rawName = rawName
      .replace(/\[Not 24\/7\]/gi, '')
      .replace(/\[Geo-blocked\]/gi, '')
      .replace(/\(\d{3,4}p\)/gi, '')
      .trim();

    if (filterPayBrands) {
      const lower = rawName.toLowerCase();
      if (PAY_BRANDS.some(b => lower.includes(b))) continue;
    }

    const tvgId = extractAttr(info, 'tvg-id');
    const tvgName = extractAttr(info, 'tvg-name') || rawName;
    const logo = extractAttr(info, 'tvg-logo');
    const group = normalizeGroup(extractAttr(info, 'group-title'));
    const chnoStr = extractAttr(info, 'tvg-chno');
    const chno = chnoStr && /^\d+$/.test(chnoStr) ? Number(chnoStr) : null;
    const hasCatchup = Boolean(extractAttr(info, 'catchup'));
    const id = tvgId || `${rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${channels.length + 1}`;

    channels.push({
      id,
      name: rawName || tvgName,
      logo,
      group,
      quality,
      url: line,
      isPartTime,
      isGeoBlocked,
      tvgId,
      tvgName,
      chno,
      hasCatchup,
    });
  }

  return {channels, epgUrl};
}

export async function getLiveChannels(forceRefresh = false): Promise<LiveChannel[]> {
  if (!forceRefresh && cachedLive && Date.now() - cachedLive.at < CACHE_TTL_MS) {
    return cachedLive.list;
  }
  try {
    const resp = await serverFetch(PLAYLIST_URL, {signal: AbortSignal.timeout(8000)});
    if (resp.ok) {
      const text = await resp.text();
      const {channels} = parseM3uText(text, true);
      if (channels.length > 0) {
        cachedLive = {at: Date.now(), list: channels};
        return channels;
      }
    }
  } catch {
    // Fallback below
  }
  return cachedLive?.list ?? FALLBACK_CHANNELS;
}

export async function loadIptvList(source: IptvSourceInput): Promise<IptvList> {
  if (source.kind === 'm3u') {
    let text = source.text ?? '';
    if (!text && source.url) {
      const resp = await serverFetch(source.url, {signal: AbortSignal.timeout(10000)});
      if (!resp.ok) throw new Error(`M3U listesi alınamadı (HTTP ${resp.status})`);
      text = await resp.text();
    }
    if (!text.trim()) throw new Error('M3U içeriği boş.');
    const {channels, epgUrl} = parseM3uText(text, false);
    return {channels, epgUrl, account: null};
  }

  // Xtream Codes
  const base = source.server.trim().replace(/\/+$/, '');
  const u = encodeURIComponent(source.username.trim());
  const p = encodeURIComponent(source.password.trim());
  const authUrl = `${base}/player_api.php?username=${u}&password=${p}`;
  const [infoResp, catResp, streamsResp] = await Promise.all([
    serverFetch(authUrl, {signal: AbortSignal.timeout(10000)}),
    serverFetch(`${authUrl}&action=get_live_categories`, {signal: AbortSignal.timeout(10000)}).catch(() => null),
    serverFetch(`${authUrl}&action=get_live_streams`, {signal: AbortSignal.timeout(12000)}),
  ]);

  if (!infoResp.ok || !streamsResp.ok) {
    throw new Error('Xtream sunucusuna bağlanılamadı');
  }
  const infoJson = (await infoResp.json()) as {
    user_info?: {status?: string; exp_date?: string | null; max_connections?: string | number; active_cons?: string | number};
  };
  const cats = catResp && catResp.ok
    ? ((await catResp.json()) as Array<{category_id: string; category_name: string}>)
    : [];
  const catMap = new Map(cats.map(c => [String(c.category_id), c.category_name]));
  const streams = (await streamsResp.json()) as Array<{
    stream_id: number;
    num?: number;
    name: string;
    stream_icon?: string;
    epg_channel_id?: string;
    category_id?: string;
    tv_archive?: number;
  }>;

  const ui = infoJson.user_info;
  const account: XtreamAccount | null = ui
    ? {
        expiresAt: ui.exp_date ? Number(ui.exp_date) : null,
        maxConnections: ui.max_connections ? Number(ui.max_connections) : null,
        activeConnections: ui.active_cons ? Number(ui.active_cons) : null,
        status: ui.status ?? 'Active',
      }
    : null;

  const channels: LiveChannel[] = streams.map(s => ({
    id: String(s.stream_id),
    name: s.name,
    logo: s.stream_icon ?? '',
    group: catMap.get(String(s.category_id ?? '')) ?? 'Genel',
    quality: '',
    url: `${base}/live/${u}/${p}/${s.stream_id}.m3u8`,
    isPartTime: false,
    isGeoBlocked: false,
    tvgId: s.epg_channel_id ?? '',
    tvgName: s.name,
    chno: s.num ?? null,
    hasCatchup: Boolean(s.tv_archive),
  }));

  return {
    channels,
    epgUrl: `${base}/xmltv.php?username=${u}&password=${p}`,
    account,
  };
}

export async function loadIptvVod(source: IptvSourceInput): Promise<IptvVodItem[]> {
  if (source.kind !== 'xtream') return [];
  const base = source.server.trim().replace(/\/+$/, '');
  const u = encodeURIComponent(source.username.trim());
  const p = encodeURIComponent(source.password.trim());
  const authUrl = `${base}/player_api.php?username=${u}&password=${p}`;

  const [vodResp, vodCatResp, seriesResp] = await Promise.all([
    serverFetch(`${authUrl}&action=get_vod_streams`, {signal: AbortSignal.timeout(10000)}).catch(() => null),
    serverFetch(`${authUrl}&action=get_vod_categories`, {signal: AbortSignal.timeout(10000)}).catch(() => null),
    serverFetch(`${authUrl}&action=get_series`, {signal: AbortSignal.timeout(10000)}).catch(() => null),
  ]);

  const cats = vodCatResp && vodCatResp.ok
    ? ((await vodCatResp.json()) as Array<{category_id: string; category_name: string}>)
    : [];
  const catMap = new Map(cats.map(c => [String(c.category_id), c.category_name]));
  const items: IptvVodItem[] = [];

  if (vodResp && vodResp.ok) {
    const vods = (await vodResp.json()) as Array<{
      stream_id: number;
      name: string;
      stream_icon?: string;
      rating?: string | number;
      category_id?: string;
      container_extension?: string;
    }>;
    for (const v of vods.slice(0, 300)) {
      const ext = v.container_extension || 'mp4';
      items.push({
        title: v.name,
        url: `${base}/movie/${u}/${p}/${v.stream_id}.${ext}`,
        poster: v.stream_icon ?? '',
        rating: v.rating ? String(v.rating) : null,
        mediaType: 'movie',
        providerId: 'iptv',
        providerName: 'IPTV',
        episodes: [],
        alternateMatches: [],
        group: catMap.get(String(v.category_id ?? '')) ?? 'Filmler',
      });
    }
  }

  if (seriesResp && seriesResp.ok) {
    const series = (await seriesResp.json()) as Array<{
      series_id: number;
      name: string;
      cover?: string;
      rating?: string | number;
      plot?: string;
    }>;
    for (const s of series.slice(0, 200)) {
      const episodes: EpisodeItem[] = [];
      items.push({
        title: s.name,
        url: `iptv-series:${s.series_id}`,
        poster: s.cover ?? '',
        rating: s.rating ? String(s.rating) : null,
        description: s.plot ?? null,
        mediaType: 'series',
        providerId: 'iptv',
        providerName: 'IPTV',
        episodes,
        alternateMatches: [],
        group: 'Diziler',
      });
    }
  }

  return items;
}

function parseXmltvTime(raw: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(raw.trim());
  if (!m) return 0;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  return Math.floor(Date.parse(iso) / 1000);
}

function unescapeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export async function loadIptvEpg(url: string, queries: EpgQuery[]): Promise<Record<string, Programme[]>> {
  if (!url || queries.length === 0) return {};
  const resp = await serverFetch(url, {signal: AbortSignal.timeout(10000)});
  if (!resp.ok) return {};
  const xml = await resp.text();
  const nowSec = Math.floor(Date.now() / 1000);
  const wanted = new Map<string, string>();
  for (const q of queries) {
    if (q.tvgId) wanted.set(q.tvgId.toLowerCase(), q.id);
    for (const n of q.names) {
      if (n) wanted.set(n.toLowerCase(), q.id);
    }
  }

  const out: Record<string, Programme[]> = {};
  const progRe = /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/gi;
  let m: RegExpExecArray | null;
  while ((m = progRe.exec(xml)) !== null) {
    const attrs = m[1];
    const body = m[2];
    const ch = extractAttr(attrs, 'channel').toLowerCase();
    const targetId = wanted.get(ch);
    if (!targetId) continue;
    const start = parseXmltvTime(extractAttr(attrs, 'start'));
    const stop = parseXmltvTime(extractAttr(attrs, 'stop'));
    if (!start || stop < nowSec) continue;
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
    const descMatch = /<desc[^>]*>([\s\S]*?)<\/desc>/i.exec(body);
    const title = titleMatch ? unescapeXml(titleMatch[1].trim()) : '';
    const desc = descMatch ? unescapeXml(descMatch[1].trim()) : '';
    if (!title) continue;
    const list = (out[targetId] ??= []);
    if (list.length < 3) list.push({start, stop, title, desc});
  }
  return out;
}
