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
let activeSession: SeyirTurkSession | null = null;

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

export async function resolveSeyirTurkRoot(force = false): Promise<string> {
  if (!force && cachedRoot && Date.now() - cachedRootAt < 30 * 60_000) {
    return cachedRoot;
  }
  try {
    const resp = await serverFetch('https://seyirturk.net/rootcheck/kodi.php', {
      headers: {'User-Agent': SEYIR_UA},
      signal: AbortSignal.timeout(5500),
    });
    if (resp.ok) {
      const text = (await resp.text()).trim();
      const reversed = [...text].reverse().join('');
      const decoded = decodeBase64Str(reversed).trim();
      if (/^https?:\/\//i.test(decoded)) {
        const httpsBase = decoded.replace(/^http:\/\//i, 'https://').replace(/\/?$/, '/');
        cachedRoot = `${httpsBase}sey/back/`;
        cachedRootAt = Date.now();
        return cachedRoot;
      }
    }
  } catch {
    // Keep default root
  }
  cachedRootAt = Date.now();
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
    url += `${sep}u_id=${encodeURIComponent(session.userId)}&cmail=${encodeURIComponent(session.email)}&mac=${encodeURIComponent(session.mac)}&vidid=${encodeURIComponent(session.vidid)}`;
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

export async function fetchSeyirTurkEpisodes(seriesId: string): Promise<SeyirTurkEpisodeRow[]> {
  if (!hasActiveSeyirTurkVip()) return [];
  const root = await resolveSeyirTurkRoot();
  const raw = await seyirFetch(`${root}episodes.php?id=${encodeURIComponent(seriesId)}`, 8000);
  if (!raw) return [];
  try {
    const json = JSON.parse(raw) as {episodes?: SeyirTurkEpisodeRow[]};
    return Array.isArray(json.episodes) ? json.episodes : [];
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
}): Promise<SeyirTurkLinkRow[]> {
  if (!hasActiveSeyirTurkVip()) return [];
  const root = await resolveSeyirTurkRoot();
  const url = params.isTv
    ? `${root}streams.php?id=${encodeURIComponent(params.id)}&isTv=1&e=${params.episode ?? 1}&s=${params.season ?? 1}&e_id=${encodeURIComponent(params.eId ?? '0')}`
    : `${root}streams.php?id=${encodeURIComponent(params.id)}`;
  const raw = await seyirFetch(url, 8500);
  if (!raw) return [];
  try {
    const json = JSON.parse(raw) as {links?: SeyirTurkLinkRow[]};
    const list = Array.isArray(json.links) ? json.links : [];
    // Prioritize Hdfilmcehennemi-2 / hdfilmcehennemi.nl links first
    const score = (row: SeyirTurkLinkRow): number => {
      const mp = (row.MainProvider ?? '').toLowerCase();
      const lnk = (row.Link ?? '').toLowerCase();
      if (mp.includes('hfilmcehennemi-2') || lnk.includes('hdfilmcehennemisyrtrk') || lnk.includes('hdfilmcehennemi.nl')) {
        return 0;
      }
      if (mp.includes('hdfilmcehennemi') || lnk.includes('hdfilmcehennemi2.biz')) return 1;
      if (lnk.includes('.m3u8') || lnk.includes('.mp4')) return 2;
      return 3;
    };
    return [...list].sort((a, b) => score(a) - score(b));
  } catch {
    return [];
  }
}

export async function resolveSeyirTurkFmProxy(
  rawLink: string,
): Promise<{hlsUrl: string; referer: string; subtitles: string[]} | null> {
  const root = await resolveSeyirTurkRoot();
  const root2 = getSeyirTurkRoot2(root);
  // Match parsers.py line 2503-2507 EXACTLY: raw unencoded URL, no extra u_id/cmail query params!
  const cleanUrl = rawLink.split('?l=')[0].replace(/hdfilmcehennemisyrtrk/gi, 'hdfilmcehennemi').trim();
  const proxyUrl = `${root2}/kodi/proxies/fm.php?url=${cleanUrl}`;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const resp = await serverFetch(proxyUrl, {
        headers: {
          'User-Agent': SEYIR_UA,
          Accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(22000),
      });
      if (!resp.ok) continue;
      const text = (await resp.text()).trim();
      if (!text || text === '[null,[]]') {
        if (attempt < 2) await new Promise(r => setTimeout(r, 600));
        continue;
      }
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
      // retry once
    }
  }
  return null;
}
