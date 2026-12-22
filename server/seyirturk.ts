import {serverFetch} from './httpFetch.ts';

export interface SeyirTurkSession {
  username: string;
  userId: string;
  email: string;
  mac: string;
  vidid: string;
  vipActive?: boolean;
  probeCount?: number;
  lastError?: string | null;
}

export interface SeyirTurkStatus {
  loggedIn: boolean;
  username: string;
  email: string;
  userId: string;
  vipActive: boolean;
  probeCount: number;
  lastError: string | null;
}

export interface SeyirTurkMovieRow {
  ID?: string | number;
  Name?: string;
  Image?: string;
  Backdrop?: string;
  Summary?: string;
  Type?: string;
  Language?: string | number;
  ReleaseDate?: string;
  IMDBScore?: string | number;
  Genres?: string;
  Runtime?: string | number;
}

export interface SeyirTurkEpisodeRow {
  ID?: string | number;
  E_ID?: string | number;
  Name?: string;
  Season?: string | number;
  Episode?: string | number;
  Image?: string;
  Summary?: string;
}

export interface SeyirTurkLinkRow {
  Link?: string;
  Provider?: string;
  MainProvider?: string;
  isTurkish?: string | number;
  isForeign?: string | number;
  Name?: string;
}

const DEFAULT_ROOT = 'https://beytepemanav.tk/sey/back/';
const SEYIR_CT = 'b106dc966238b027c5fc2af0327f6280'; // md5('seyirTURK')
const SEYIR_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let cachedRoot = DEFAULT_ROOT;
let cachedRootAt = 0;
let rootRefreshInFlight: Promise<void> | null = null;
let activeSession: SeyirTurkSession | null = null;

const browseCache = new Map<string, {at: number; data: {rows: SeyirTurkMovieRow[]; vipBlocked: boolean; message?: string; hasMore: boolean}}>();
const episodesCache = new Map<string, {at: number; rows: SeyirTurkEpisodeRow[]}>();
const linksCache = new Map<string, {at: number; rows: SeyirTurkLinkRow[]}>();

export function clearSeyirTurkDataCaches(): void {
  browseCache.clear();
  episodesCache.clear();
  linksCache.clear();
}

function decodeBase64Str(raw: string): string {
  const s = raw.trim();
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const cleaned = s + pad;
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(cleaned);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  return Buffer.from(cleaned, 'base64').toString('utf8');
}

function randomHex(bytes: number): string {
  let out = '';
  for (let i = 0; i < bytes; i += 1) {
    out += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}

function generateDeviceMac(): string {
  // Locally-administered unicast random device identifier (non-identifying)
  const octets = [
    ((Math.floor(Math.random() * 256) & 0xfc) | 0x02).toString(16).padStart(2, '0'),
    ...Array.from({length: 5}, () =>
      Math.floor(Math.random() * 256)
        .toString(16)
        .padStart(2, '0'),
    ),
  ];
  return octets.join(':').toUpperCase();
}

function generateDeviceVidId(): string {
  return `-psw${randomHex(6)}`;
}

export function getSeyirTurkRoot2(root = cachedRoot): string {
  return root.split('/').slice(0, -2).join('/');
}

async function refreshRootBackground(): Promise<void> {
  if (rootRefreshInFlight) return rootRefreshInFlight;
  rootRefreshInFlight = (async () => {
    try {
      const resp = await serverFetch('https://seyirturk.net/rootcheck/kodi.php', {
        headers: {'User-Agent': SEYIR_UA},
        signal: AbortSignal.timeout(3500),
      });
      if (resp.ok) {
        const text = (await resp.text()).trim();
        const reversed = [...text].reverse().join('');
        const decoded = decodeBase64Str(reversed).trim();
        if (/^https?:\/\//i.test(decoded)) {
          const httpsBase = decoded.replace(/^http:\/\//i, 'https://').replace(/\/?$/, '/');
          cachedRoot = `${httpsBase}sey/back/`;
          cachedRootAt = Date.now();
          return;
        }
      }
    } catch {
      // Keep default root
    } finally {
      cachedRootAt = Date.now();
      rootRefreshInFlight = null;
    }
  })();
  return rootRefreshInFlight;
}

export async function resolveSeyirTurkRoot(force = false): Promise<string> {
  if (force) {
    await refreshRootBackground();
    return cachedRoot || DEFAULT_ROOT;
  }
  // Never block UI on rootcheck/kodi.php: return cached/default root immediately (0ms) and refresh silently
  if (!cachedRootAt || Date.now() - cachedRootAt >= 30 * 60_000) {
    void refreshRootBackground();
  }
  return cachedRoot || DEFAULT_ROOT;
}

export function getSeyirTurkSession(): SeyirTurkSession | null {
  return activeSession;
}

export function getSeyirTurkStatus(): SeyirTurkStatus {
  if (!activeSession || !activeSession.userId) {
    return {
      loggedIn: false,
      username: '',
      email: '',
      userId: '',
      vipActive: false,
      probeCount: 0,
      lastError: activeSession?.lastError ?? null,
    };
  }
  return {
    loggedIn: true,
    username: activeSession.username,
    email: activeSession.email,
    userId: activeSession.userId,
    vipActive: Boolean(activeSession.vipActive),
    probeCount: activeSession.probeCount ?? 0,
    lastError: activeSession.lastError ?? null,
  };
}

export function restoreSeyirTurkSession(raw: Partial<SeyirTurkSession> | null): void {
  if (!raw || !raw.userId || !String(raw.userId).trim()) {
    activeSession = null;
    return;
  }
  activeSession = {
    username: String(raw.username ?? '').trim(),
    userId: String(raw.userId).trim(),
    email: String(raw.email ?? '').trim(),
    mac: String(raw.mac ?? '').trim() || generateDeviceMac(),
    vidid: String(raw.vidid ?? '').trim() || generateDeviceVidId(),
    vipActive: raw.vipActive !== false,
    probeCount: typeof raw.probeCount === 'number' ? raw.probeCount : 0,
    lastError: raw.lastError ?? null,
  };
}

export function clearSeyirTurkSession(): void {
  activeSession = null;
  clearSeyirTurkDataCaches();
}

export function hasActiveSeyirTurkVip(): boolean {
  return Boolean(activeSession && activeSession.userId && activeSession.vipActive !== false);
}

export async function seyirFetch(rawUrl: string, timeoutMs = 10000): Promise<string | null> {
  const session = activeSession;
  let url = rawUrl.replace(/^http:\/\//i, 'https://');
  if (/\.php/i.test(url) && !/[?&]ct=/i.test(url)) {
    url += `${url.includes('?') ? '&' : '?'}ct=${SEYIR_CT}`;
  }
  if (session && /\.php/i.test(url)) {
    const sep = url.includes('?') ? '&' : '?';
    url += `${sep}u_id=${encodeURIComponent(session.userId)}&cmail=${encodeURIComponent(session.email)}&mac=${encodeURIComponent(session.mac)}&vidid=${encodeURIComponent(session.vidid)}&includeYK=1`;
  } else if (/\.php/i.test(url) && /show\.php/i.test(url) && !/[?&]includeYK=/i.test(url)) {
    url += `${url.includes('?') ? '&' : '?'}includeYK=1`;
  }
  try {
    const resp = await serverFetch(url, {
      headers: {
        'User-Agent': SEYIR_UA,
        bety: 'jughead',
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

export async function loginSeyirTurk(
  username: string,
  password: string,
): Promise<{ok: boolean; error?: string; session?: SeyirTurkSession; status: SeyirTurkStatus}> {
  const user = username.trim();
  const pass = password.trim();
  if (!user || !pass) {
    return {ok: false, error: 'Kullanıcı adı ve şifre gerekli.', status: getSeyirTurkStatus()};
  }

  const root = await resolveSeyirTurkRoot(true);
  const mac = activeSession?.mac || generateDeviceMac();
  const vidid = activeSession?.vidid || generateDeviceVidId();
  const loginUrl = `${root}user.php?type=signin&email=${encodeURIComponent(user)}&pass=${encodeURIComponent(pass)}&u_id=&cmail=&mac=${encodeURIComponent(mac)}&vidid=${encodeURIComponent(vidid)}`;

  const doSignIn = async () => {
    const resp = await serverFetch(loginUrl, {
      headers: {
        'User-Agent': SEYIR_UA,
        bety: 'jughead',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) {
      throw new Error(`Sunucu hatası (HTTP ${resp.status})`);
    }
    return (await resp.text()).trim();
  };

  let text = '';
  try {
    text = await doSignIn();
    if (text.split('|')[0]?.trim() === '-777') {
      text = await doSignIn();
    }
  } catch (err) {
    return {
      ok: false,
      error: `seyirTURK sunucusuna bağlanılamadı: ${err instanceof Error ? err.message : String(err)}`,
      status: getSeyirTurkStatus(),
    };
  }

  const parts = text.split('|');
  const membership = Number.parseInt((parts[0] ?? '').trim(), 10);
  const email = (parts[1] ?? '').trim();

  if (membership === -1) {
    return {ok: false, error: 'Kullanıcı adı bulunamadı.', status: getSeyirTurkStatus()};
  }
  if (membership === -2) {
    return {ok: false, error: 'Şifre yanlış.', status: getSeyirTurkStatus()};
  }
  if (!Number.isFinite(membership) || membership <= 0) {
    return {ok: false, error: 'Giriş doğrulanamadı. Bilgileri kontrol edip tekrar deneyin.', status: getSeyirTurkStatus()};
  }

  const nextSession: SeyirTurkSession = {
    username: user,
    userId: String(membership),
    email,
    mac,
    vidid,
    vipActive: true,
    lastError: null,
  };
  activeSession = nextSession;
  clearSeyirTurkDataCaches();

  // Verify VIP access on Hdfilmcehennemi-2 provider feed (exact params used by seyirTURK Kodi)
  const probeRaw = await seyirFetch(
    `${root}show.php?type=genre&genre=provider_hfilmcehennemi-2&start=0&size=50&ct=${SEYIR_CT}`,
    10000,
  );
  if (probeRaw) {
    try {
      const parsed = JSON.parse(probeRaw) as {movies?: SeyirTurkMovieRow[]};
      const list = Array.isArray(parsed.movies) ? parsed.movies : [];
      const first = list[0];
      if (!first || String(first.ID) === '0' || /vip\s+olman/i.test(first.Name ?? '')) {
        nextSession.vipActive = false;
        nextSession.probeCount = 0;
        nextSession.lastError =
          first?.Name && String(first.ID) === '0'
            ? first.Name
            : 'Hesap girişi yapıldı ancak VIP yetkisi aktif görünmüyor.';
      } else {
        nextSession.vipActive = true;
        nextSession.probeCount = list.length;
        nextSession.lastError = null;
      }
    } catch {
      // Keep vipActive true if JSON parse fails transiently
    }
  }

  return {
    ok: true,
    session: nextSession,
    status: getSeyirTurkStatus(),
  };
}

export function formatSeyirLanguage(langVal: string | number | undefined): string {
  const n = Number.parseInt(String(langVal ?? ''), 10);
  if (!Number.isFinite(n)) return '';
  if (n === 2 || n === -1 || n === 6 || n === 10 || n === 14) return 'Dublaj & Altyazı';
  if (n === 1 || n === 5 || n === 9 || n === 13) return 'Türkçe Dublaj';
  if (n === 0 || n === 4 || n === 8 || n === 12) return 'Türkçe Altyazı';
  return '';
}

export async function fetchSeyirTurkHdfc2Rows(
  mode: 'popular' | 'latest' | 'recommended' | 'search',
  searchTerm = '',
  page = 1,
): Promise<{movies: SeyirTurkMovieRow[]; series: SeyirTurkMovieRow[]; vipBlocked: boolean} | null> {
  if (!hasActiveSeyirTurkVip()) return null;
  const root = await resolveSeyirTurkRoot();
  const safePage = Math.max(1, page);

  const parseList = (raw: string | null): {rows: SeyirTurkMovieRow[]; vipBlocked: boolean} => {
    if (!raw) return {rows: [], vipBlocked: false};
    try {
      const json = JSON.parse(raw) as {movies?: SeyirTurkMovieRow[]};
      const list = Array.isArray(json.movies) ? json.movies : [];
      if (list.length === 1 && (String(list[0].ID) === '0' || /vip\s+olman/i.test(list[0].Name ?? ''))) {
        return {rows: [], vipBlocked: true};
      }
      return {
        rows: list.filter(m => m && m.ID && String(m.ID) !== '0' && m.Name),
        vipBlocked: false,
      };
    } catch {
      return {rows: [], vipBlocked: false};
    }
  };

  if (mode === 'search') {
    const q = searchTerm.trim();
    if (!q) return {movies: [], series: [], vipBlocked: false};
    const [rawMov, rawTv] = await Promise.all([
      seyirFetch(`${root}search.php/?p_type=Movie&name=${encodeURIComponent(q)}`, 8000),
      seyirFetch(`${root}search.php/?p_type=TV&name=${encodeURIComponent(q)}`, 8000),
    ]);
    const mov = parseList(rawMov);
    const tv = parseList(rawTv);
    if (mov.vipBlocked && tv.vipBlocked) {
      if (activeSession) {
        activeSession.vipActive = false;
        activeSession.lastError = 'seyirTURK VIP oturumu sona ermiş veya aktif değil.';
      }
      return {movies: [], series: [], vipBlocked: true};
    }
    return {movies: mov.rows, series: tv.rows, vipBlocked: false};
  }

  const pageSize = mode === 'recommended' ? 80 : 48;
  const offset = (safePage - 1) * pageSize;
  const [rawMov, rawTv] = await Promise.all([
    seyirFetch(
      `${root}show.php?type=genre&genre=provider_hfilmcehennemi-2&start=${offset}&size=${pageSize}`,
      8500,
    ),
    mode === 'recommended'
      ? Promise.resolve(null)
      : seyirFetch(
          `${root}show.php?type=genre&genre=provider_hfilmcehennemi-2&p_type=TV&start=${(safePage - 1) * 24}&size=24`,
          8500,
        ),
  ]);

  const mov = parseList(rawMov);
  const tv = parseList(rawTv);
  if (mov.vipBlocked) {
    if (activeSession) {
      activeSession.vipActive = false;
      activeSession.lastError = 'seyirTURK VIP oturumu sona ermiş veya aktif değil.';
    }
    return {movies: [], series: [], vipBlocked: true};
  }
  return {movies: mov.rows, series: tv.rows, vipBlocked: false};
}

export interface SeyirTurkSiteEntry {
  id: string; // e.g. "provider_hfilmcehennemi-2"
  slug: string; // e.g. "hfilmcehennemi-2"
  name: string;
  image: string;
}

export interface SeyirTurkGenreEntry {
  key: string; // e.g. "Sci-Fi"
  name: string; // e.g. "Bilim-Kurgu"
}

export interface SeyirTurkCategoryEntry {
  key: string;
  name: string;
  requiresVip?: boolean;
}

export interface SeyirTurkDirectory {
  mediaType: 'movie' | 'series';
  sites: SeyirTurkSiteEntry[];
  genres: SeyirTurkGenreEntry[];
  categories: SeyirTurkCategoryEntry[];
}

export const SEYIR_MOVIE_CATEGORIES: SeyirTurkCategoryEntry[] = [
  {key: 'all', name: 'Son Eklenenler', requiresVip: false},
  {key: 'pop', name: 'En Popüler', requiresVip: false},
  {key: 'foryou', name: 'Tavsiye Edilenler', requiresVip: true},
  {key: 'fav', name: 'IMDb En Popüler', requiresVip: true},
  {key: 'top', name: 'IMDb Top 250', requiresVip: true},
  {key: '4kk', name: '4K Filmler', requiresVip: true},
];

export const SEYIR_SERIES_CATEGORIES: SeyirTurkCategoryEntry[] = [
  {key: 'all', name: 'Yeni Bölümü Çıkanlar', requiresVip: false},
  {key: 'all_tv', name: 'Tüm Diziler', requiresVip: true},
  {key: 'tr_tv', name: 'Yerli Diziler', requiresVip: true},
  {key: 'en_tv', name: 'Yabancı Diziler', requiresVip: true},
];

const ADULT_PATTERN =
  /\b(?:erotik|erotic|yetişkin|yetiskin|adult|\+18|18\+|porn|porno|xxx|hentai|nsfw|sex-empire|streamingporn|freomovie|pandamovie|7dak|xvideos|xnxx|pornhub|redtube|youporn|brazzers|naughty)\b|streamingporn|sex-empire|freomovie|pandamovie|7dak/i;

export function isAdultEntry(...parts: Array<string | null | undefined>): boolean {
  for (const p of parts) {
    if (p && ADULT_PATTERN.test(p)) return true;
  }
  return false;
}

const directoryCache = new Map<'movie' | 'series', {at: number; data: SeyirTurkDirectory}>();

interface RawDirectoryRow {
  Name?: string;
  Link?: string;
  Image?: string;
  Summary?: string;
}

export async function getSeyirTurkDirectory(mediaType: 'movie' | 'series'): Promise<SeyirTurkDirectory> {
  const cached = directoryCache.get(mediaType);
  if (cached && Date.now() - cached.at < 30 * 60_000 && cached.data.sites.length > 0) {
    return cached.data;
  }

  const root = await resolveSeyirTurkRoot();
  const root2 = getSeyirTurkRoot2(root);
  const sitesFile = mediaType === 'series' ? 'sites_tv.php' : 'sites.php';
  const genresFile = mediaType === 'series' ? 'turlerdizi.php' : 'turler.php';

  const [sitesRaw, genresRaw] = await Promise.all([
    seyirFetch(`${root2}/kodi/${sitesFile}`, 9000),
    seyirFetch(`${root2}/kodi/${genresFile}`, 9000),
  ]);

  const sites: SeyirTurkSiteEntry[] = [];
  const seenSite = new Set<string>();
  if (sitesRaw) {
    try {
      const parsed = JSON.parse(sitesRaw) as {movies?: RawDirectoryRow[]};
      for (const row of parsed.movies ?? []) {
        const name = String(row.Name ?? '').trim();
        const link = String(row.Link ?? '').replace(/^http:\/\//i, 'https://');
        if (!name || !link) continue;
        if (isAdultEntry(name, link, row.Summary)) continue;
        let genreParam = '';
        try {
          genreParam = new URL(link).searchParams.get('genre') ?? '';
        } catch {
          const m = /[?&]genre=([^&]+)/i.exec(link);
          genreParam = m ? decodeURIComponent(m[1]) : '';
        }
        if (!genreParam || isAdultEntry(genreParam)) continue;
        if (seenSite.has(genreParam.toLowerCase())) continue;
        seenSite.add(genreParam.toLowerCase());
        const slug = genreParam.replace(/^provider_/i, '');
        const cleanName = name.replace(/\s+Filmleri$/i, '').trim() || name;
        sites.push({
          id: genreParam,
          slug,
          name: cleanName,
          image: String(row.Image ?? '').replace(/^http:\/\//i, 'https://'),
        });
      }
    } catch {
      // ignore parse errors
    }
  }

  const genres: SeyirTurkGenreEntry[] = [];
  const seenGenre = new Set<string>();
  if (genresRaw) {
    try {
      const parsed = JSON.parse(genresRaw) as {movies?: RawDirectoryRow[]};
      for (const row of parsed.movies ?? []) {
        const name = String(row.Name ?? '').trim();
        const link = String(row.Link ?? '').replace(/^http:\/\//i, 'https://');
        if (!name || !link) continue;
        if (isAdultEntry(name, link, row.Summary)) continue;
        let key = '';
        try {
          key = new URL(link).searchParams.get('genre') ?? '';
        } catch {
          const m = /[?&]genre=([^&]+)/i.exec(link);
          key = m ? decodeURIComponent(m[1]) : '';
        }
        if (!key || isAdultEntry(key)) continue;
        if (seenGenre.has(key.toLowerCase())) continue;
        seenGenre.add(key.toLowerCase());
        genres.push({key, name});
      }
    } catch {
      // ignore parse errors
    }
  }

  const data: SeyirTurkDirectory = {
    mediaType,
    sites,
    genres,
    categories: mediaType === 'series' ? SEYIR_SERIES_CATEGORIES : SEYIR_MOVIE_CATEGORIES,
  };
  if (sites.length > 0 || genres.length > 0) {
    directoryCache.set(mediaType, {at: Date.now(), data});
  }
  return data;
}

const GENRE_MATCH_ALIASES: Record<string, string[]> = {
  'sci-fi': ['sci-fi', 'science fiction', 'bilim-kurgu', 'bilim kurgu'],
  action: ['action', 'aksiyon'],
  adventure: ['adventure', 'macera'],
  animation: ['animation', 'animasyon'],
  anime: ['anime'],
  biography: ['biography', 'biyografi'],
  comedy: ['comedy', 'komedi'],
  crime: ['crime', 'suç', 'suc'],
  documentary: ['documentary', 'belgesel'],
  drama: ['drama', 'dram'],
  family: ['family', 'aile'],
  fantasy: ['fantasy', 'fantastik'],
  'film noir': ['film noir', 'suç', 'noir'],
  'game-show': ['game-show', 'game show', 'oyun'],
  history: ['history', 'tarih'],
  horror: ['horror', 'korku'],
  indian: ['indian', 'hint'],
  korean: ['korean', 'kore'],
  music: ['music', 'müzik', 'muzik'],
  musical: ['musical', 'müzikal', 'muzikal'],
  mystery: ['mystery', 'gizem'],
  news: ['news', 'haber'],
  'reality-tv': ['reality-tv', 'reality'],
  romance: ['romance', 'romantik'],
  short: ['short', 'kısa', 'kisa'],
  sport: ['sport', 'spor'],
  thriller: ['thriller', 'gerilim'],
  war: ['war', 'savaş', 'savas'],
  western: ['western', 'vahşi batı', 'vahsi bati'],
  yerli: ['yerli', 'türk', 'turk'],
  yesilcam: ['yeşilçam', 'yesilcam'],
  almanca: ['almanca', 'german'],
};

function matchesSeyirGenre(row: SeyirTurkMovieRow, genreKey: string): boolean {
  const key = genreKey.trim().toLowerCase();
  if (!key || key === 'all') return true;
  if (key === 'trdub') {
    const n = Number.parseInt(String(row.Language ?? ''), 10);
    return [1, 2, -1, 5, 6, 9, 10, 13, 14].includes(n);
  }
  if (key === 'trsub') {
    const n = Number.parseInt(String(row.Language ?? ''), 10);
    return [0, 2, -1, 4, 6, 8, 10, 12, 14].includes(n);
  }
  const haystack = `${row.Genres ?? ''} ${row.Name ?? ''} ${row.Summary ?? ''}`.toLocaleLowerCase('tr-TR');
  const aliases = GENRE_MATCH_ALIASES[key] ?? [key];
  return aliases.some(a => haystack.includes(a));
}

function parseSeyirMoviesJson(raw: string | null): {rows: SeyirTurkMovieRow[]; vipBlocked: boolean; message?: string} {
  if (!raw) return {rows: [], vipBlocked: false};
  try {
    const json = JSON.parse(raw) as {movies?: SeyirTurkMovieRow[]};
    const list = Array.isArray(json.movies) ? json.movies : [];
    if (list.length === 1 && (String(list[0].ID) === '0' || /vip\s+olman|üye\s+girişi/i.test(list[0].Name ?? ''))) {
      return {rows: [], vipBlocked: true, message: list[0].Name};
    }
    const clean = list.filter(
      m => m && m.ID && String(m.ID) !== '0' && m.Name && !isAdultEntry(m.Name, m.Genres, m.Summary),
    );
    return {rows: clean, vipBlocked: false};
  } catch {
    return {rows: [], vipBlocked: false};
  }
}

export async function fetchSeyirTurkBrowseRows(params: {
  mediaType: 'movie' | 'series';
  site?: string; // 'all' or 'provider_...'
  category?: string; // 'all' | 'pop' | 'foryou' | 'fav' | 'top' | '4kk' | 'all_tv' | 'tr_tv' | 'en_tv'
  genre?: string; // 'all' or genre key like 'Sci-Fi', 'TRDUB'
  query?: string;
  page?: number;
  forceRefresh?: boolean;
}): Promise<{rows: SeyirTurkMovieRow[]; vipBlocked: boolean; message?: string; hasMore: boolean}> {
  const root = await resolveSeyirTurkRoot();
  const isTv = params.mediaType === 'series';
  const safePage = Math.max(1, params.page ?? 1);
  const site = (params.site ?? 'all').trim();
  const genre = (params.genre ?? 'all').trim();
  const category = (params.category ?? 'all').trim();
  const query = (params.query ?? '').trim();

  if (isAdultEntry(site, genre, query)) {
    return {rows: [], vipBlocked: false, hasMore: false};
  }

  const cacheKey = `${activeSession?.userId ?? 'anon'}|${params.mediaType}|${site}|${category}|${genre}|${query.toLowerCase()}|${safePage}`;
  const cached = browseCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() - cached.at < 3 * 60_000) {
    return cached.data;
  }

  const finish = (data: {rows: SeyirTurkMovieRow[]; vipBlocked: boolean; message?: string; hasMore: boolean}) => {
    if (!data.vipBlocked && data.rows.length > 0) {
      if (browseCache.size > 80) {
        const firstKey = browseCache.keys().next().value;
        if (firstKey) browseCache.delete(firstKey);
      }
      browseCache.set(cacheKey, {at: Date.now(), data});
    }
    return data;
  };

  // 1. Search mode
  if (query.length > 0) {
    const pType = isTv ? 'TV' : 'Movie';
    const raw = await seyirFetch(`${root}search.php/?p_type=${pType}&name=${encodeURIComponent(query)}`, 8500);
    const parsed = parseSeyirMoviesJson(raw);
    let rows = parsed.rows;
    if (genre && genre !== 'all') {
      rows = rows.filter(r => matchesSeyirGenre(r, genre));
    }
    return finish({rows: rows.slice(0, 60), vipBlocked: parsed.vipBlocked, message: parsed.message, hasMore: false});
  }

  // 2. Specific Site selected (optionally combined with genre / category filter inside that site!)
  if (site && site !== 'all') {
    const providerGenre = site.startsWith('provider_') ? site : `provider_${site}`;
    const hasInnerFilter = (genre && genre !== 'all') || (category && !['all', 'all_tv'].includes(category));
    const pageSize = hasInnerFilter ? 96 : 36;
    const offset = (safePage - 1) * pageSize;
    const tvParam = isTv ? '&p_type=TV' : '';
    const raw = await seyirFetch(
      `${root}show.php?type=genre&genre=${encodeURIComponent(providerGenre)}${tvParam}&start=${offset}&size=${pageSize}`,
      8500,
    );
    const parsed = parseSeyirMoviesJson(raw);
    let rows = parsed.rows;

    if (genre && genre !== 'all') {
      rows = rows.filter(r => matchesSeyirGenre(r, genre));
    }
    if (category === '4kk') {
      rows = rows.filter(r => /4k|uhd|2160/i.test(`${r.Name ?? ''} ${r.Summary ?? ''}`));
    } else if (category === 'tr_tv') {
      rows = rows.filter(r => matchesSeyirGenre(r, 'yerli'));
    } else if (category === 'pop') {
      // Popüler: son 2 yıl + yüksek puan dengesi
      const curY = new Date().getFullYear();
      rows = [...rows].sort((a, b) => {
        const ya = Number.parseInt(String(a.ReleaseDate ?? '').slice(0, 4), 10) || 0;
        const yb = Number.parseInt(String(b.ReleaseDate ?? '').slice(0, 4), 10) || 0;
        const sa = (ya >= curY - 1 ? 3 : 0) + (Number.parseFloat(String(a.IMDBScore ?? 0)) || 0);
        const sb = (yb >= curY - 1 ? 3 : 0) + (Number.parseFloat(String(b.IMDBScore ?? 0)) || 0);
        return sb - sa;
      });
    } else if (category === 'foryou') {
      // Tavsiye: IMDb 7.0+ öncelikli
      const good = rows.filter(r => Number.parseFloat(String(r.IMDBScore ?? 0)) >= 7.0);
      rows = (good.length >= 6 ? good : rows).sort(
        (a, b) => Number.parseFloat(String(b.IMDBScore ?? 0)) - Number.parseFloat(String(a.IMDBScore ?? 0)),
      );
    } else if (category === 'fav' || category === 'top') {
      rows = [...rows].sort(
        (a, b) => Number.parseFloat(String(b.IMDBScore ?? 0)) - Number.parseFloat(String(a.IMDBScore ?? 0)),
      );
    }

    return finish({
      rows,
      vipBlocked: parsed.vipBlocked,
      message: parsed.message,
      hasMore: parsed.rows.length >= pageSize,
    });
  }

  // 3. All Sites + Specific Genre
  if (genre && genre !== 'all') {
    const pageSize = 36;
    const offset = (safePage - 1) * pageSize;
    const tvParam = isTv ? '&p_type=TV' : '';
    const raw = await seyirFetch(
      `${root}show.php?type=genre&genre=${encodeURIComponent(genre)}${tvParam}&start=${offset}&size=${pageSize}`,
      8500,
    );
    const parsed = parseSeyirMoviesJson(raw);
    let rows = parsed.rows;
    if (category === 'foryou' || category === 'fav' || category === 'top') {
      rows = [...rows].sort((a, b) => Number.parseFloat(String(b.IMDBScore ?? 0)) - Number.parseFloat(String(a.IMDBScore ?? 0)));
    }
    return finish({
      rows,
      vipBlocked: parsed.vipBlocked,
      message: parsed.message,
      hasMore: parsed.rows.length >= pageSize,
    });
  }

  // 4. All Sites + Curated Category
  const pageSize = 36;
  const offset = (safePage - 1) * pageSize;
  let url = '';
  if (isTv) {
    if (category === 'all') {
      url = `${root}show.php?type=all&p_type=TV`;
    } else if (category === 'tr_tv') {
      url = `${root}show.php?start=${offset}&size=${pageSize}&type=tr_tv`;
    } else if (category === 'en_tv') {
      url = `${root}show.php?start=${offset}&size=${pageSize}&type=en_tv`;
    } else {
      url = `${root}show.php?type=genre&p_type=TV&start=${offset}&size=${pageSize}&genre=all`;
    }
  } else {
    if (category === 'pop') {
      url = `${root}show.php?type=pop`;
    } else if (category === 'foryou') {
      url = `${root}foryou.php`;
    } else if (category === 'fav') {
      url = `${root}show.php?type=fav`;
    } else if (category === 'top') {
      url = `${root}show.php?type=top`;
    } else if (category === '4kk') {
      url = `${root}show.php?type=genre&genre=4KK&start=${offset}&size=${pageSize}`;
    } else {
      url = `${root}show.php?type=all`;
    }
  }

  const isPaginatedEndpoint = /[?&]start=/i.test(url);
  // For non-paginated bulk endpoints (like show.php?type=all&p_type=TV returning 196 rows), cache full list & slice 36 per page!
  if (!isPaginatedEndpoint) {
    const bulkKey = `bulk|${activeSession?.userId ?? 'anon'}|${url}`;
    let fullParsed = browseCache.get(bulkKey)?.data;
    if (!fullParsed || Date.now() - (browseCache.get(bulkKey)?.at ?? 0) >= 3 * 60_000) {
      const raw = await seyirFetch(url, 8500);
      const parsed = parseSeyirMoviesJson(raw);
      fullParsed = {rows: parsed.rows, vipBlocked: parsed.vipBlocked, message: parsed.message, hasMore: false};
      if (!parsed.vipBlocked && parsed.rows.length > 0) {
        browseCache.set(bulkKey, {at: Date.now(), data: fullParsed});
      }
    }
    const slice = fullParsed.rows.slice(offset, offset + pageSize);
    return finish({
      rows: slice,
      vipBlocked: fullParsed.vipBlocked,
      message: fullParsed.message,
      hasMore: offset + pageSize < fullParsed.rows.length,
    });
  }

  const raw = await seyirFetch(url, 8500);
  const parsed = parseSeyirMoviesJson(raw);
  return finish({
    rows: parsed.rows,
    vipBlocked: parsed.vipBlocked,
    message: parsed.message,
    hasMore: parsed.rows.length >= pageSize,
  });
}

export async function fetchSeyirTurkEpisodes(seriesId: string): Promise<SeyirTurkEpisodeRow[]> {
  const key = `${activeSession?.userId ?? 'anon'}|${seriesId}`;
  const cached = episodesCache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60_000) {
    return cached.rows;
  }
  const root = await resolveSeyirTurkRoot();
  const raw = await seyirFetch(`${root}episodes.php?id=${encodeURIComponent(seriesId)}`, 7500);
  if (!raw) return [];
  try {
    const json = JSON.parse(raw) as {episodes?: SeyirTurkEpisodeRow[]};
    const rows = Array.isArray(json.episodes) ? json.episodes : [];
    if (rows.length > 0) episodesCache.set(key, {at: Date.now(), rows});
    return rows;
  } catch {
    return [];
  }
}

export async function fetchSeyirTurkStreamLinks(params: {
  id: string;
  isTv?: boolean;
  season?: number;
  episode?: number;
  eId?: string;
  preferredProvider?: string;
}): Promise<SeyirTurkLinkRow[]> {
  const root = await resolveSeyirTurkRoot();
  const url = params.isTv
    ? `${root}streams.php?id=${encodeURIComponent(params.id)}&isTv=1&e=${params.episode ?? 1}&s=${params.season ?? 1}&e_id=${encodeURIComponent(params.eId ?? '0')}`
    : `${root}streams.php?id=${encodeURIComponent(params.id)}`;

  const cacheKey = `${activeSession?.userId ?? 'anon'}|${url}`;
  let baseList: SeyirTurkLinkRow[];
  const cached = linksCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 5 * 60_000) {
    baseList = cached.rows;
  } else {
    const raw = await seyirFetch(url, 7500);
    if (!raw) return [];
    try {
      const json = JSON.parse(raw) as {links?: SeyirTurkLinkRow[]};
      baseList = (Array.isArray(json.links) ? json.links : []).filter(
        row => row && row.Link && !isAdultEntry(row.Link, row.Provider, row.MainProvider, row.Name),
      );
      if (baseList.length > 0) linksCache.set(cacheKey, {at: Date.now(), rows: baseList});
    } catch {
      return [];
    }
  }

  const pref = (params.preferredProvider ?? '').replace(/^provider_/i, '').toLowerCase().trim();
  // Prioritize FAST direct resolvers (<500ms) ahead of slow remote fm.php proxy (unless user explicitly chose that site)
  const score = (row: SeyirTurkLinkRow): number => {
    const mp = (row.MainProvider ?? '').toLowerCase();
    const pr = (row.Provider ?? '').toLowerCase();
    const lnk = (row.Link ?? '').toLowerCase();
    if (pref && (mp.includes(pref) || pr.includes(pref) || lnk.includes(pref))) {
      return -1;
    }
    if (lnk.includes('.m3u8') || lnk.includes('.mp4')) return 0;
    if (mp.includes('hdfilmcehennemi') && lnk.includes('hdfilmcehennemi2.biz')) return 1;
    if (mp.includes('filmekseni') || lnk.includes('filmekseni')) return 1;
    if (mp.includes('sinezy') || mp.includes('jetfilmizle') || mp.includes('sezonlukdizi')) return 2;
    if (mp.includes('dizibal') || mp.includes('dizilab') || mp.includes('filmmodu')) return 3;
    if (mp.includes('filmmakinesi') || lnk.includes('filmmakinesi')) return 4;
    if (mp.includes('hfilmcehennemi-2') || lnk.includes('hdfilmcehennemisyrtrk') || lnk.includes('hdfilmcehennemi.nl')) {
      return 5;
    }
    return 6;
  };
  return [...baseList].sort((a, b) => score(a) - score(b));
}

export async function resolveSeyirTurkFmProxy(
  rawLink: string,
): Promise<{hlsUrl: string; referer: string; subtitles: string[]} | null> {
  const root = await resolveSeyirTurkRoot();
  const root2 = getSeyirTurkRoot2(root);
  // Match parsers.py: raw unencoded URL, no extra u_id/cmail query params; fast 7s timeout (never hang 66s!)
  const cleanUrl = rawLink.split('?l=')[0].replace(/hdfilmcehennemisyrtrk/gi, 'hdfilmcehennemi').trim();
  const proxyUrl = `${root2}/kodi/proxies/fm.php?url=${cleanUrl}`;

  try {
    const resp = await serverFetch(proxyUrl, {
      headers: {
        'User-Agent': SEYIR_UA,
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return null;
    const text = (await resp.text()).trim();
    if (!text || text === '[null,[]]') return null;
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed) && typeof parsed[0] === 'string' && /^https?:\/\//i.test(parsed[0])) {
        const hlsUrl = parsed[0].trim();
        const rawSubs = Array.isArray(parsed[1]) ? parsed[1] : [];
        const subtitles = rawSubs
          .map(s => (typeof s === 'string' ? s.trim() : ''))
          .filter(s => /^https?:\/\//i.test(s));
        return {
          hlsUrl,
          referer: 'https://closeload.filmmakinesi.to/',
          subtitles,
        };
      }
    } catch {
      const m = /(https?:\/\/[^\s"'<>]+(?:\.m3u8|master\.txt|\.mp4)[^\s"'<>]*)/i.exec(text);
      if (m) {
        return {hlsUrl: m[1], referer: 'https://closeload.filmmakinesi.to/', subtitles: []};
      }
    }
  } catch {
    // Fast timeout
  }
  return null;
}
