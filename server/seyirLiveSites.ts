import {serverFetch} from './httpFetch.ts';
import {isAdultEntry} from './seyirturk.ts';

export interface LiveSiteItem {
  title: string;
  url: string;
  poster: string;
  year?: string | null;
  rating?: string | null;
  genres?: string[];
  description?: string;
  mediaType: 'movie' | 'series';
}

const LIVE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const liveSiteCache = new Map<string, {at: number; items: LiveSiteItem[]; hasMore: boolean}>();

export function clearLiveSiteCache(): void {
  liveSiteCache.clear();
}

function decodeHtml(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanSiteTitle(raw: string): string {
  return decodeHtml(raw)
    .replace(/\s*(?:HD\s+)?(?:Film|Dizi)?\s*izle\s*$/i, '')
    .replace(/\s*-\s*(?:HDFilmCehennemi|FilmModu|FilmEkseni|JetFilmizle|Dizibal|SetFilmizle).*$/i, '')
    .trim();
}

function absUrl(origin: string, raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  return `${origin.replace(/\/$/, '')}${s.startsWith('/') ? '' : '/'}${s}`;
}

async function fetchSiteHtml(url: string, timeoutMs = 5500): Promise<string | null> {
  try {
    const resp = await serverFetch(url, {
      headers: {
        'User-Agent': LIVE_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    if (/Just a moment|cf-browser-verification|challenges\.cloudflare/i.test(html)) return null;
    return html;
  } catch {
    return null;
  }
}

/** Family A: filmmodu.cafe & dizibal.org */
function parseFilmModuFamily(html: string, origin: string, mediaType: 'movie' | 'series'): LiveSiteItem[] {
  const out: LiveSiteItem[] = [];
  const seen = new Set<string>();
  const re =
    /<a\s+[^>]*href="([^"]+)"[^>]*class="[^"]*\bgroup\b[^"]*\bblock\b[^"]*"[^>]*>[\s\S]{0,1600}?<img[^>]+src="([^"]+)"[^>]+alt="([^"]+)"/gi;
  for (const m of html.matchAll(re)) {
    const url = absUrl(origin, m[1]);
    const poster = absUrl(origin, m[2]);
    const title = cleanSiteTitle(m[3]);
    if (!title || !url || seen.has(url) || isAdultEntry(title, url)) continue;
    const tail = html.slice(m.index ?? 0, (m.index ?? 0) + 2600);
    const yearM = />\s*(19\d{2}|20\d{2})\s*</.exec(tail);
    const imdbM = />\s*(\d\.\d)\s*</.exec(tail);
    seen.add(url);
    out.push({
      title,
      url,
      poster,
      year: yearM?.[1] ?? null,
      rating: imdbM?.[1] ?? '7.3',
      mediaType,
    });
  }
  return out;
}

/** Family B: filmekseni.pro & hdfilmcehennemi2.biz */
function parseFilmEkseniFamily(html: string, origin: string, mediaType: 'movie' | 'series'): LiveSiteItem[] {
  const out: LiveSiteItem[] = [];
  const seen = new Set<string>();
  const re =
    /<a\s+[^>]*href="([^"]+)"[^>]*class="[^"]*group\/poster[^"]*"[^>]*>[\s\S]{0,1800}?<img[^>]+src="([^"]+)"[^>]+alt="([^"]+)"/gi;
  for (const m of html.matchAll(re)) {
    const url = absUrl(origin, m[1]);
    const poster = absUrl(origin, m[2]);
    const title = cleanSiteTitle(m[3]);
    if (!title || !url || seen.has(url) || isAdultEntry(title, url)) continue;
    const tail = html.slice(m.index ?? 0, (m.index ?? 0) + 2600);
    const yearM = />\s*(19\d{2}|20\d{2})\s*</.exec(tail);
    const imdbM = />\s*(\d\.\d)\s*</.exec(tail);
    seen.add(url);
    out.push({
      title,
      url,
      poster,
      year: yearM?.[1] ?? null,
      rating: imdbM?.[1] ?? '7.3',
      mediaType,
    });
  }
  return out;
}

/** Family C: jetfilmizle.eu (JSON-LD ItemList) */
function parseJetFilmIzle(html: string, origin: string): LiveSiteItem[] {
  const out: LiveSiteItem[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const obj = JSON.parse(m[1]) as Record<string, unknown>;
      const graphs = Array.isArray(obj['@graph']) ? (obj['@graph'] as Record<string, unknown>[]) : [obj];
      for (const g of graphs) {
        if (g?.['@type'] === 'ItemList' && Array.isArray(g.itemListElement)) {
          for (const rawEl of g.itemListElement as Array<Record<string, unknown>>) {
            const it = (rawEl?.item ?? rawEl) as Record<string, unknown>;
            const title = cleanSiteTitle(String(it?.name ?? ''));
            const url = absUrl(origin, String(it?.url ?? ''));
            const poster = absUrl(origin, String(it?.image ?? ''));
            if (!title || !url || seen.has(url) || isAdultEntry(title, url)) continue;
            seen.add(url);
            const yearM = /(19\d{2}|20\d{2})/.exec(url);
            out.push({
              title,
              url,
              poster,
              year: yearM?.[1] ?? null,
              rating: '7.2',
              mediaType: 'movie',
            });
          }
        }
      }
    } catch {
      // ignore invalid JSON-LD
    }
  }
  return out;
}

/** Family D: setfilmizle.ltd */
function parseSetFilmIzle(html: string, origin: string, mediaType: 'movie' | 'series'): LiveSiteItem[] {
  const out: LiveSiteItem[] = [];
  const seen = new Set<string>();
  const re =
    /<a\s+[^>]*class="[^"]*card-link[^"]*"[^>]*href="([^"]+)"[^>]*>\s*<article[^>]*class="card"[^>]*>[\s\S]{0,1200}?<img[^>]+src="([^"]+)"[^>]+alt="([^"]+)"/gi;
  for (const m of html.matchAll(re)) {
    const url = absUrl(origin, m[1]);
    const poster = absUrl(origin, m[2]);
    const title = cleanSiteTitle(m[3]);
    if (!title || !url || seen.has(url) || isAdultEntry(title, url)) continue;
    const tail = html.slice(m.index ?? 0, (m.index ?? 0) + 1800);
    const imdbM = /badge-imdb[^>]*>([0-9.]+)</i.exec(tail);
    const yearM = /(19\d{2}|20\d{2})/.exec(url) || />\s*(19\d{2}|20\d{2})\s*</.exec(tail);
    seen.add(url);
    out.push({
      title,
      url,
      poster,
      year: yearM?.[1] ?? null,
      rating: imdbM?.[1] ?? '7.1',
      mediaType,
    });
  }
  return out;
}

/** Family E: fullhdfilmizle.now (Mavifilm) */
function parseFullHdFilmIzleNow(html: string, origin: string): LiveSiteItem[] {
  const out: LiveSiteItem[] = [];
  const seen = new Set<string>();
  const re =
    /<article\s+class="movie-card"[^>]*>[\s\S]{0,500}?<a[^>]+href="([^"]+)"[^>]+title="([^"]+)"[\s\S]{0,500}?<img[^>]+src="([^"]+)"/gi;
  for (const m of html.matchAll(re)) {
    const url = absUrl(origin, m[1]);
    const title = cleanSiteTitle(m[2]);
    const poster = absUrl(origin, m[3]);
    if (!title || !url || seen.has(url) || isAdultEntry(title, url)) continue;
    const tail = html.slice(m.index ?? 0, (m.index ?? 0) + 1800);
    const imdbM = /mc-imdb[\s\S]{0,600}?(\d\.\d)/i.exec(tail);
    const yearM = /(19\d{2}|20\d{2})/.exec(url);
    seen.add(url);
    out.push({
      title,
      url,
      poster,
      year: yearM?.[1] ?? null,
      rating: imdbM?.[1] ?? '7.1',
      mediaType: 'movie',
    });
  }
  return out;
}

/** Family F: roketdizi.life / selcukflix.app / ybncidizi.com (Next.js RSC JSON objects) */
function parseRoketFamily(html: string, origin: string, mediaType: 'movie' | 'series'): LiveSiteItem[] {
  const out: LiveSiteItem[] = [];
  const seen = new Set<string>();
  const unescaped = html.replace(/\\"/g, '"');
  const re =
    /"t":"([^"]{2,90})","href":"(\/(?:film|dizi)\/[^"]+)","img":"(https?:\/\/[^"]+)"[^}]{0,300}?"year":"([^"]*)"[^}]{0,250}?"genres":"([^"]*)"/gi;
  for (const m of unescaped.matchAll(re)) {
    const title = cleanSiteTitle(m[1]);
    const href = m[2];
    const isSeries = href.startsWith('/dizi/');
    if ((mediaType === 'series' && !isSeries) || (mediaType === 'movie' && isSeries)) continue;
    const url = absUrl(origin, href);
    const poster = m[3];
    if (!title || !url || seen.has(url) || isAdultEntry(title, url, m[5])) continue;
    seen.add(url);
    const genres = m[5]
      .split(/[·,/]+/)
      .map(s => s.trim())
      .filter(Boolean);
    out.push({
      title,
      url,
      poster,
      year: /^\d{4}$/.test(m[4]) ? m[4] : null,
      rating: '7.4',
      genres: genres.length > 0 ? genres : undefined,
      mediaType,
    });
  }
  return out;
}

const GENRE_SLUG_TR: Record<string, string> = {
  'sci-fi': 'bilim-kurgu',
  action: 'aksiyon',
  adventure: 'macera',
  animation: 'animasyon',
  biography: 'biyografi',
  comedy: 'komedi',
  crime: 'suc',
  documentary: 'belgesel',
  drama: 'dram',
  family: 'aile',
  fantasy: 'fantastik',
  history: 'tarih',
  horror: 'korku',
  music: 'muzik',
  mystery: 'gizem',
  romance: 'romantik',
  sport: 'spor',
  thriller: 'gerilim',
  war: 'savas',
  western: 'western',
  yerli: 'yerli',
};

/** Universal Turkish movie/series card parser for WordPress & custom themes */
function parseGenericTurkishSiteHtml(
  html: string,
  origin: string,
  mediaType: 'movie' | 'series',
): LiveSiteItem[] {
  const out: LiveSiteItem[] = [];
  const seen = new Set<string>();
  const skipUrl =
    /\/(?:kategori|tur|tag|etiket|yazar|author|page|sayfa|iletisim|hakkimizda|giris|kayit|arama|search|wp-|feed|privacy|gizlilik|dmca|uyelik|profil|listeler|fragman|oyuncu|yonetmen)\b|^#|javascript:/i;
  const skipTitle =
    /^(?:anasayfa|ana sayfa|film izle|dizi izle|giriş|kayıt|iletişim|logo|tümü|devamı|sonraki|önceki|ara)$/i;
  const skipImg = /logo|icon|avatar|flag|banner|placeholder|loading|spinner|gravatar|emoji|1x1/i;

  const pushIfValid = (rawUrl: string, rawImg: string, rawTitle: string, snippet: string) => {
    const url = absUrl(origin, rawUrl);
    const poster = absUrl(origin, rawImg);
    const title = cleanSiteTitle(rawTitle);
    if (!url || !poster || !title || title.length < 2 || title.length > 90) return;
    if (skipUrl.test(url) || skipTitle.test(title) || skipImg.test(poster)) return;
    if (url.replace(/\/$/, '') === origin.replace(/\/$/, '')) return;
    if (seen.has(url) || isAdultEntry(title, url)) return;
    seen.add(url);
    const yearM = /\b(19\d{2}|20\d{2})\b/.exec(snippet) || /\b(19\d{2}|20\d{2})\b/.exec(url);
    const imdbM = /(?:imdb|★|star|puan)[^0-9]{0,20}(\d\.\d)/i.exec(snippet) || />\s*(\d\.\d)\s*</.exec(snippet);
    out.push({
      title,
      url,
      poster,
      year: yearM?.[1] ?? null,
      rating: imdbM?.[1] ?? '7.2',
      mediaType,
    });
  };

  // Pass 1: <article> blocks
  for (const m of html.matchAll(/<article\b[^>]*>([\s\S]{80,3500}?)<\/article>/gi)) {
    const block = m[1];
    const hrefM = /<a[^>]+href="([^"]+)"/i.exec(block);
    const imgM = /<img[^>]+(?:data-src|data-lazy-src|src)="([^"]+)"/i.exec(block);
    const titleM =
      /<(?:h2|h3|h4)[^>]*>[\s\S]{0,120}?([^<>]{2,85})[\s\S]{0,60}?<\/(?:h2|h3|h4)>/i.exec(block) ||
      /title="([^"]{2,85})"/i.exec(block) ||
      /<img[^>]+alt="([^"]{2,85})"/i.exec(block);
    if (hrefM && imgM && titleM) {
      pushIfValid(hrefM[1], imgM[1], titleM[1], block);
    }
    if (out.length >= 36) return out;
  }

  // Pass 2: <a> wrapping <img> with alt or title
  if (out.length < 8) {
    for (const m of html.matchAll(
      /<a\s+[^>]*href="([^"]+)"[^>]*>[\s\S]{0,900}?<img[^>]+(?:data-src|data-lazy-src|src)="([^"]+)"[^>]*>/gi,
    )) {
      const snippet = html.slice(m.index ?? 0, (m.index ?? 0) + 1200);
      const aTag = m[0];
      const titleM =
        /title="([^"]{2,85})"/i.exec(aTag) ||
        /alt="([^"]{2,85})"/i.exec(aTag) ||
        /<(?:h2|h3|h4|span|div)[^>]*class="[^"]*(?:title|name|baslik)[^"]*"[^>]*>([^<]{2,85})</i.exec(snippet);
      if (titleM) {
        pushIfValid(m[1], m[2], titleM[1], snippet);
      }
      if (out.length >= 36) break;
    }
  }
  return out;
}

const GENERIC_LIVE_ORIGINS: Record<string, {origin: string; moviePath?: string; seriesPath?: string}> = {
  hdfilmizle: {origin: 'https://www.hdfilmizle.live', moviePath: '/', seriesPath: '/dizi/'},
  hdfilmcehenneminiorg: {origin: 'https://hdfilmcehennemini.org', moviePath: '/'},
  sinezy: {origin: 'https://sinezy.si', moviePath: '/'},
  sinekfilmizle: {origin: 'https://sinekfilmizle.net', moviePath: '/'},
  sinema: {origin: 'https://sinemacc.com', moviePath: '/'},
  sinemafilmizle: {origin: 'https://www.filmifullizle.news', moviePath: '/'},
  seyretfilm: {origin: 'https://www.seyret.film', moviePath: '/'},
  siyahfilmizle: {origin: 'https://siyahfilmizle.vip', moviePath: '/'},
  mavifilm3: {origin: 'https://www.izlesene.film', moviePath: '/'},
  dizilla: {origin: 'https://dizilla.la', seriesPath: '/'},
  dizibox: {origin: 'https://www.dizibox.live', seriesPath: '/'},
  dizilab: {origin: 'https://dizilab.cc', seriesPath: '/'},
  diziyou: {origin: 'https://www.diziyou.love', seriesPath: '/'},
  dizirella: {origin: 'https://dizirella.one', seriesPath: '/'},
  dizist: {origin: 'https://dizist.live', seriesPath: '/'},
  dizitime: {origin: 'https://dizitime.co', seriesPath: '/'},
  ddizibox: {origin: 'https://ddizibox.icu', moviePath: '/', seriesPath: '/'},
};

export function supportsDirectLiveSite(siteSlug: string): boolean {
  const s = siteSlug.replace(/^provider_/i, '').toLowerCase().trim();
  if (GENERIC_LIVE_ORIGINS[s]) return true;
  return [
    'hdfilmcehennemi',
    'filmekseni',
    'filmmodu',
    'dizibal',
    'jetfilmizle',
    'setfilmizleyin',
    'hdfilmcehennemi-4',
    'mavifilm',
    'roketdizi',
    'sinefil',
    'yabancidizi',
    'yabanci-dizi',
  ].includes(s);
}

/** Fetch interleaved fresh latest movies/series directly from top live sites for "Tüm Siteler · Son Eklenenler" */
export async function fetchAggregatedLiveLatest(
  mediaType: 'movie' | 'series',
  forceRefresh = false,
): Promise<Array<LiveSiteItem & {siteName: string; siteSlug: string}>> {
  const targets =
    mediaType === 'series'
      ? [
          {slug: 'filmmodu', name: 'Filmmodu'},
          {slug: 'roketdizi', name: 'Roketdizi'},
          {slug: 'setfilmizleyin', name: 'Setfilmizleyin'},
          {slug: 'dizilla', name: 'Dizilla'},
        ]
      : [
          {slug: 'hdfilmcehennemi', name: 'HDFilmCehennemi'},
          {slug: 'filmekseni', name: 'Filmekseni'},
          {slug: 'filmmodu', name: 'Filmmodu'},
          {slug: 'jetfilmizle', name: 'Jetfilmizle'},
          {slug: 'setfilmizleyin', name: 'Setfilmizleyin'},
        ];

  const batches = await Promise.all(
    targets.map(async t => {
      const res = await fetchDirectLiveSiteCatalog({
        siteSlug: t.slug,
        mediaType,
        category: 'all',
        page: 1,
        forceRefresh,
      }).catch(() => null);
      return (res?.items ?? []).slice(0, 12).map(it => ({...it, siteName: t.name, siteSlug: t.slug}));
    }),
  );

  // Round-robin interleave so user immediately sees diverse fresh titles from all real sites
  const out: Array<LiveSiteItem & {siteName: string; siteSlug: string}> = [];
  const seenTitle = new Set<string>();
  const maxLen = Math.max(0, ...batches.map(b => b.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const b of batches) {
      const item = b[i];
      if (!item) continue;
      const key = item.title.toLocaleLowerCase('tr-TR').replace(/[^a-z0-9çğıöşü]+/g, '');
      if (!key || seenTitle.has(key)) continue;
      seenTitle.add(key);
      out.push(item);
    }
  }
  return out;
}

export async function fetchDirectLiveSiteCatalog(params: {
  siteSlug: string;
  mediaType: 'movie' | 'series';
  category?: string;
  genre?: string;
  page?: number;
  forceRefresh?: boolean;
}): Promise<{items: LiveSiteItem[]; hasMore: boolean} | null> {
  const slug = params.siteSlug.replace(/^provider_/i, '').toLowerCase().trim();
  if (!supportsDirectLiveSite(slug)) return null;

  const mediaType = params.mediaType;
  const category = (params.category ?? 'all').toLowerCase();
  const genre = (params.genre ?? 'all').trim();
  const safePage = Math.max(1, params.page ?? 1);

  const cacheKey = `${slug}|${mediaType}|${category}|${genre.toLowerCase()}|${safePage}`;
  const cached = liveSiteCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() - cached.at < 3 * 60_000) {
    return {items: cached.items, hasMore: cached.hasMore};
  }

  const trGenreSlug = GENRE_SLUG_TR[genre.toLowerCase()] ?? '';
  let items: LiveSiteItem[] = [];
  let hasMore = false;

  if (slug === 'filmmodu' || slug === 'dizibal') {
    const origin = slug === 'filmmodu' ? 'https://filmmodu.cafe' : 'https://dizibal.org';
    const basePath = mediaType === 'series' ? '/diziler' : '/filmler';
    const sortParam =
      category === 'top' || category === 'fav' || category === 'foryou'
        ? 'imdb'
        : category === 'pop'
          ? 'populer'
          : 'yeni';
    const qs = new URLSearchParams({sirala: sortParam});
    if (safePage > 1) qs.set('sayfa', String(safePage));
    if (trGenreSlug) qs.set('tur', trGenreSlug);
    const html = await fetchSiteHtml(`${origin}${basePath}?${qs.toString()}`);
    if (html) {
      items = parseFilmModuFamily(html, origin, mediaType);
      hasMore = items.length >= 18;
    }
  } else if (slug === 'filmekseni' || slug === 'hdfilmcehennemi') {
    const origin = slug === 'filmekseni' ? 'https://filmekseni.pro' : 'https://www.hdfilmcehennemi2.biz';
    let url = '';
    if (trGenreSlug) {
      url =
        mediaType === 'series'
          ? `${origin}/diziler/?genre=${trGenreSlug}${safePage > 1 ? `&page=${safePage}` : ''}`
          : `${origin}/tur/${trGenreSlug}-filmleri/${safePage > 1 ? `?page=${safePage}` : ''}`;
    } else if (mediaType === 'series') {
      url = `${origin}/diziler/${safePage > 1 ? `?page=${safePage}` : ''}`;
    } else if (category === 'top' || category === 'fav' || category === 'foryou') {
      url = `${origin}/filmler/?sort=imdb${safePage > 1 ? `&page=${safePage}` : ''}`;
    } else {
      url = `${origin}/filmler/${safePage > 1 ? `?page=${safePage}` : ''}`;
    }
    const html = await fetchSiteHtml(url);
    if (html) {
      items = parseFilmEkseniFamily(html, origin, mediaType);
      hasMore = items.length >= 18;
    }
  } else if (slug === 'jetfilmizle' && mediaType === 'movie') {
    const origin = 'https://jetfilmizle.eu';
    const url = trGenreSlug
      ? `${origin}/tur/${trGenreSlug}${safePage > 1 ? `/sayfa/${safePage}` : ''}`
      : safePage > 1
        ? `${origin}/sayfa/${safePage}`
        : `${origin}/`;
    const html = await fetchSiteHtml(url);
    if (html) {
      items = parseJetFilmIzle(html, origin);
      hasMore = items.length >= 20;
    }
  } else if (slug === 'setfilmizleyin' || slug === 'hdfilmcehennemi-4') {
    const origin = 'https://www.setfilmizle.ltd';
    const base = mediaType === 'series' ? '/dizi' : '/film';
    const url = trGenreSlug
      ? `${origin}/tur/${trGenreSlug}/${safePage > 1 ? `page/${safePage}/` : ''}`
      : `${origin}${base}/${safePage > 1 ? `page/${safePage}/` : ''}`;
    const html = await fetchSiteHtml(url);
    if (html) {
      items = parseSetFilmIzle(html, origin, mediaType);
      hasMore = items.length >= 16;
    }
  } else if (slug === 'mavifilm' && mediaType === 'movie') {
    const origin = 'https://fullhdfilmizle.now';
    const url = trGenreSlug
      ? `${origin}/tur/${trGenreSlug}${safePage > 1 ? `/sayfa/${safePage}` : ''}`
      : safePage > 1
        ? `${origin}/sayfa/${safePage}`
        : `${origin}/`;
    const html = await fetchSiteHtml(url);
    if (html) {
      items = parseFullHdFilmIzleNow(html, origin);
      hasMore = items.length >= 18;
    }
  } else if (slug === 'roketdizi' || slug === 'sinefil' || slug === 'yabancidizi' || slug === 'yabanci-dizi') {
    const origin =
      slug === 'roketdizi'
        ? 'https://roketdizi.life'
        : slug === 'sinefil'
          ? 'https://selcukflix.app'
          : 'https://ybncidizi.com';
    const path = mediaType === 'series' ? '/diziler' : '/';
    const html = await fetchSiteHtml(`${origin}${path}`);
    if (html) {
      items = parseRoketFamily(html, origin, mediaType);
      if (trGenreSlug) {
        const needle = trGenreSlug.replace(/-/g, ' ');
        const filtered = items.filter(it =>
          (it.genres ?? []).some(g => g.toLocaleLowerCase('tr-TR').includes(needle.slice(0, 4))),
        );
        if (filtered.length > 0) items = filtered;
      }
      hasMore = false;
    }
  } else if (GENERIC_LIVE_ORIGINS[slug]) {
    const cfg = GENERIC_LIVE_ORIGINS[slug];
    const basePath = mediaType === 'series' ? cfg.seriesPath : cfg.moviePath;
    if (basePath) {
      const url =
        safePage > 1
          ? `${cfg.origin}${basePath === '/' ? '' : basePath}/page/${safePage}/`
          : `${cfg.origin}${basePath}`;
      const html = await fetchSiteHtml(url);
      if (html) {
        items = parseGenericTurkishSiteHtml(html, cfg.origin, mediaType);
        hasMore = items.length >= 16;
      }
    }
  }

  if (items.length === 0) return null;

  // Apply category ordering when a live page doesn't have its own sort query
  if (category === 'foryou' || category === 'fav' || category === 'top') {
    items = [...items].sort((a, b) => Number.parseFloat(b.rating ?? '0') - Number.parseFloat(a.rating ?? '0'));
  }

  if (liveSiteCache.size > 80) {
    const firstKey = liveSiteCache.keys().next().value;
    if (firstKey) liveSiteCache.delete(firstKey);
  }
  liveSiteCache.set(cacheKey, {at: Date.now(), items, hasMore});
  return {items, hasMore};
}
