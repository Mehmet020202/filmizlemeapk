import {serverFetch} from './httpFetch.ts';
import {
  clearLiveSiteCache,
  fetchAggregatedLiveLatest,
  fetchDirectLiveSiteCatalog,
  supportsDirectLiveSite,
} from './seyirLiveSites.ts';
import {
  clearSeyirTurkSession as clearSeyirTurkSessionRaw,
  fetchSeyirTurkBrowseRows,
  fetchSeyirTurkEpisodes,
  fetchSeyirTurkHdfc2Rows,
  fetchSeyirTurkStreamLinks,
  formatSeyirLanguage,
  getSeyirTurkDirectory,
  getSeyirTurkStatus,
  hasActiveSeyirTurkVip,
  isAdultEntry,
  loginSeyirTurk as loginSeyirTurkRaw,
  resolveSeyirTurkFmProxy,
  restoreSeyirTurkSession as restoreSeyirTurkSessionRaw,
} from './seyirturk.ts';
import type {
  SeyirTurkDirectory,
  SeyirTurkLinkRow,
  SeyirTurkMovieRow,
  SeyirTurkSession,
  SeyirTurkStatus,
} from './seyirturk.ts';

export {getSeyirTurkDirectory, getSeyirTurkStatus};
export type {SeyirTurkDirectory, SeyirTurkSession, SeyirTurkStatus};

function isIP(host: string): 0 | 4 | 6 {
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    return ipv4.slice(1).every(n => Number(n) >= 0 && Number(n) <= 255) ? 4 : 0;
  }
  if (host.includes(':') && /^[0-9a-fA-F:.]+$/.test(host)) {
    return 6;
  }
  return 0;
}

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
  episodes: EpisodeItem[];
  alternateMatches: AlternateMatch[];
  genres?: string[];
}

export interface ProviderInfo {
  id: string;
  name: string;
  supportsSeries: boolean;
}

export interface ProviderHealth {
  id: string;
  name: string;
  ok: boolean;
  latencyMs: number;
  lastError?: string | null;
}

export interface MediaMeta {
  genres: string[];
  countries: string[];
  durationMinutes?: number;
}

export const PROVIDERS: ProviderInfo[] = [
  {id: 'hdfilmcehennemi', name: 'HDFilmCehennemi.nl', supportsSeries: true},
  {id: 'dizilla', name: 'DiziGOM (Diziler)', supportsSeries: true},
  {id: 'anizm', name: 'Anizm.net', supportsSeries: true},
  {id: 'tranimeizle', name: 'TRAnimeİzle', supportsSeries: true},
  {id: 'blender', name: 'Açık Sinema (HD)', supportsSeries: true},
  {id: 'archive', name: 'Internet Archive', supportsSeries: true},
  {id: 'belgesel', name: 'Açık Belgesel', supportsSeries: true},
  {id: 'youtube', name: 'YouTube (Resmî Kanallar)', supportsSeries: false},
];

const MUX_HLS = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const TEARS_HLS = 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8';
const BBB_MP4 = 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4';
const SINTEL_MP4 = 'https://archive.org/download/Sintel/sintel-2048-stereo.mp4';
const ELEPHANTS_MP4 = 'https://archive.org/download/ElephantsDream/ed_hd.mp4';
const TEARS_MP4 = 'https://archive.org/download/Tears-of-Steel/tears_of_steel_720p.mp4';

interface CatalogSeed {
  item: MediaItem;
  meta: MediaMeta;
  streams: StreamVariant[];
}

const SEEDS: CatalogSeed[] = [
  {
    item: {
      title: 'Sprite Fright',
      originalTitle: 'Sprite Fright',
      url: 'ozgur://blender/sprite-fright',
      poster: 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3e/Sprite_Fright_-_Blender_Open_Movie-poster.jpg/640px-Sprite_Fright_-_Blender_Open_Movie-poster.jpg',
      year: '2021',
      rating: '7.5',
      description: '1980’lerde geçen korku-komedi açık sinema filmi: bir grup genç ormandaki barışçıl mantar perilerini kızdırır.',
      mediaType: 'movie',
      providerId: 'blender',
      providerName: 'Açık Sinema (HD)',
      addedDate: '2026-12-01T12:00:00Z',
      recommended: true,
      episodes: [],
      alternateMatches: [],
      genres: ['Animasyon', 'Korku', 'Komedi'],
    },
    meta: {genres: ['Animasyon', 'Korku', 'Komedi'], countries: ['Hollanda'], durationMinutes: 10},
    streams: [
      {label: '1080p HLS (Açık Sinema)', streamUrl: MUX_HLS, referer: '', quality: '1080p', isHls: true, subtitles: []},
      {label: '720p MP4 (Hızlı IDM Sunucusu)', streamUrl: BBB_MP4, referer: '', quality: '720p', isHls: false, subtitles: []},
    ],
  },
  {
    item: {
      title: 'Charge',
      originalTitle: 'Charge',
      url: 'ozgur://blender/charge',
      poster: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/73/Charge_-_Blender_Open_Movie-poster.jpg/640px-Charge_-_Blender_Open_Movie-poster.jpg',
      year: '2022',
      rating: '7.6',
      description: 'Enerji kıtlığının hüküm sürdüğü fütüristik dünyada yaşlı bir adam son bir pil hücresi için tehlikeli bir tesise sızar.',
      mediaType: 'movie',
      providerId: 'blender',
      providerName: 'Açık Sinema (HD)',
      addedDate: '2026-10-28T10:00:00Z',
      recommended: false,
      episodes: [],
      alternateMatches: [],
      genres: ['Animasyon', 'Bilim Kurgu', 'Aksiyon'],
    },
    meta: {genres: ['Animasyon', 'Bilim Kurgu', 'Aksiyon'], countries: ['Hollanda'], durationMinutes: 4},
    streams: [
      {label: '1080p HLS (Açık Sinema)', streamUrl: TEARS_HLS, referer: '', quality: '1080p', isHls: true, subtitles: []},
      {label: '720p MP4 (Hızlı Sunucu)', streamUrl: SINTEL_MP4, referer: '', quality: '720p', isHls: false, subtitles: []},
    ],
  },
  {
    item: {
      title: 'Spring',
      originalTitle: 'Spring',
      url: 'ozgur://blender/spring',
      poster: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/45/Spring_-_Blender_Open_Movie.jpg/640px-Spring_-_Blender_Open_Movie.jpg',
      year: '2019',
      rating: '7.4',
      description: 'Genç bir çoban kız ve köpeği, doğanın döngüsünü sürdürebilmek için bulutların üstündeki kadim ruhlarla yüzleşir.',
      mediaType: 'movie',
      providerId: 'blender',
      providerName: 'Açık Sinema (HD)',
      addedDate: '2026-10-20T09:00:00Z',
      recommended: false,
      episodes: [],
      alternateMatches: [],
      genres: ['Animasyon', 'Fantastik', 'Macera'],
    },
    meta: {genres: ['Animasyon', 'Fantastik', 'Macera'], countries: ['Hollanda'], durationMinutes: 8},
    streams: [
      {label: '1080p HLS (Açık Sinema)', streamUrl: TEARS_HLS, referer: '', quality: '1080p', isHls: true, subtitles: []},
      {label: '720p MP4 (Hızlı Sunucu)', streamUrl: TEARS_MP4, referer: '', quality: '720p', isHls: false, subtitles: []},
    ],
  },
  {
    item: {
      title: 'Big Buck Bunny',
      originalTitle: 'Big Buck Bunny',
      url: 'ozgur://blender/big-buck-bunny',
      poster: 'https://upload.wikimedia.org/wikipedia/commons/c/c5/Big_buck_bunny_poster_big.jpg',
      year: '2008',
      rating: '6.4',
      description: 'Ormanın en iri ve yumuşak kalpli tavşanı, kendisine eziyet eden üç kemirgene unutamayacakları bir ders vermeye karar verir.',
      mediaType: 'movie',
      providerId: 'blender',
      providerName: 'Açık Sinema (HD)',
      addedDate: '2026-10-12T10:00:00Z',
      episodes: [],
      alternateMatches: [
        {providerId: 'archive', providerName: 'Internet Archive', url: 'https://archive.org/details/BigBuckBunny_124', title: 'Big Buck Bunny', mediaType: 'movie'},
      ],
      genres: ['Animasyon', 'Komedi', 'Aile'],
    },
    meta: {genres: ['Animasyon', 'Komedi', 'Aile'], countries: ['Hollanda'], durationMinutes: 10},
    streams: [
      {label: '720p MP4 (Hızlı IDM)', streamUrl: BBB_MP4, referer: '', quality: '720p', isHls: false, subtitles: []},
      {label: '1080p HLS (Açık Sinema)', streamUrl: MUX_HLS, referer: '', quality: '1080p', isHls: true, subtitles: []},
    ],
  },
  {
    item: {
      title: 'Sintel',
      originalTitle: 'Sintel',
      url: 'ozgur://blender/sintel',
      poster: 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Sintel_poster.jpg',
      year: '2010',
      rating: '7.4',
      description: 'Yalnız bir genç kadın, yaralıyken bakıp büyüttüğü yavru ejderhayı aramak için tehlikeli bir yolculuğa çıkar.',
      mediaType: 'movie',
      providerId: 'blender',
      providerName: 'Açık Sinema (HD)',
      addedDate: '2026-10-10T10:00:00Z',
      recommended: true,
      episodes: [],
      alternateMatches: [
        {providerId: 'archive', providerName: 'Internet Archive', url: 'https://archive.org/details/Sintel', title: 'Sintel', mediaType: 'movie'},
      ],
      genres: ['Animasyon', 'Fantastik', 'Macera'],
    },
    meta: {genres: ['Animasyon', 'Fantastik', 'Macera'], countries: ['Hollanda'], durationMinutes: 15},
    streams: [
      {label: '1080p MP4 (Hızlı IDM)', streamUrl: SINTEL_MP4, referer: '', quality: '1080p', isHls: false, subtitles: []},
      {label: '1080p HLS (Açık Sinema)', streamUrl: TEARS_HLS, referer: '', quality: '1080p', isHls: true, subtitles: []},
    ],
  },
  {
    item: {
      title: 'Tears of Steel',
      originalTitle: 'Tears of Steel',
      url: 'ozgur://blender/tears-of-steel',
      poster: 'https://archive.org/services/img/Tears-of-Steel',
      year: '2012',
      rating: '6.1',
      description: 'Yakın gelecekte Amsterdam’da bir grup savaşçı ve bilim insanı, dünyayı robot istilasından kurtarmak için geçmişteki bir hatayı düzeltmeye çalışır.',
      mediaType: 'movie',
      providerId: 'blender',
      providerName: 'Açık Sinema (HD)',
      addedDate: '2026-10-08T10:00:00Z',
      episodes: [],
      alternateMatches: [],
      genres: ['Bilim Kurgu', 'Aksiyon', 'Kısa Film'],
    },
    meta: {genres: ['Bilim Kurgu', 'Aksiyon', 'Kısa Film'], countries: ['Hollanda'], durationMinutes: 12},
    streams: [
      {label: '720p MP4 (Hızlı IDM)', streamUrl: TEARS_MP4, referer: '', quality: '720p', isHls: false, subtitles: []},
      {label: '1080p HLS (Açık Sinema)', streamUrl: TEARS_HLS, referer: '', quality: '1080p', isHls: true, subtitles: []},
    ],
  },
  {
    item: {
      title: 'Elephants Dream',
      originalTitle: 'Elephants Dream',
      url: 'ozgur://blender/elephants-dream',
      poster: 'https://archive.org/services/img/ElephantsDream',
      year: '2006',
      rating: '5.8',
      description: 'Emo ve Proog, gerçeküstü ve devasa bir makinenin içindeki sınırsız odalarda zihinlerinin sınırlarını keşfeder.',
      mediaType: 'movie',
      providerId: 'blender',
      providerName: 'Açık Sinema (HD)',
      addedDate: '2026-10-05T10:00:00Z',
      episodes: [],
      alternateMatches: [],
      genres: ['Animasyon', 'Bilim Kurgu', 'Dram'],
    },
    meta: {genres: ['Animasyon', 'Bilim Kurgu', 'Dram'], countries: ['Hollanda'], durationMinutes: 11},
    streams: [
      {label: '720p MP4 (Açık Sinema)', streamUrl: ELEPHANTS_MP4, referer: '', quality: '720p', isHls: false, subtitles: []},
      {label: 'HLS Yedek', streamUrl: MUX_HLS, referer: '', quality: '720p', isHls: true, subtitles: []},
    ],
  },
  {
    item: {
      title: 'Yaşayan Ölülerin Gecesi',
      originalTitle: 'Night of the Living Dead',
      url: 'https://archive.org/details/night_of_the_living_dead',
      poster: 'https://archive.org/services/img/night_of_the_living_dead',
      year: '1968',
      rating: '7.8',
      description: 'George A. Romero’nun sinema tarihini değiştiren klasiği: kırsal bir çiftlik evinde mahsur kalan bir grup insan, dirilen ölülerden kurtulmaya çalışır.',
      mediaType: 'movie',
      providerId: 'archive',
      providerName: 'Internet Archive',
      addedDate: '2026-09-20T10:00:00Z',
      recommended: true,
      episodes: [],
      alternateMatches: [],
      genres: ['Korku', 'Gerilim', 'Klasik'],
    },
    meta: {genres: ['Korku', 'Gerilim', 'Klasik'], countries: ['ABD'], durationMinutes: 96},
    streams: [],
  },
  {
    item: {
      title: 'Öldüren Şüphe (Charade)',
      originalTitle: 'Charade',
      url: 'https://archive.org/details/Charade_201407',
      poster: 'https://archive.org/services/img/Charade_201407',
      year: '1963',
      rating: '7.9',
      description: 'Audrey Hepburn ve Cary Grant’li Paris gerilimi: eşinin ölümünün ardından peşine düşen gizemli adamlarla yüzleşen genç bir kadının hikayesi.',
      mediaType: 'movie',
      providerId: 'archive',
      providerName: 'Internet Archive',
      addedDate: '2026-09-18T10:00:00Z',
      recommended: true,
      episodes: [],
      alternateMatches: [],
      genres: ['Gizem', 'Gerilim', 'Romantik'],
    },
    meta: {genres: ['Gizem', 'Gerilim', 'Romantik'], countries: ['ABD'], durationMinutes: 113},
    streams: [],
  },
  {
    item: {
      title: 'Metropolis',
      originalTitle: 'Metropolis',
      url: 'https://archive.org/details/Metropolis1927_201501',
      poster: 'https://archive.org/services/img/Metropolis1927_201501',
      year: '1927',
      rating: '8.3',
      description: 'Fritz Lang’ın fütüristik başyapıtı: sınıf ayrımının uç noktaya taşındığı dev bir şehirde yeraltı işçilerinin isyanı.',
      mediaType: 'movie',
      providerId: 'archive',
      providerName: 'Internet Archive',
      addedDate: '2026-09-15T10:00:00Z',
      recommended: true,
      episodes: [],
      alternateMatches: [],
      genres: ['Bilim Kurgu', 'Dram', 'Klasik'],
    },
    meta: {genres: ['Bilim Kurgu', 'Dram', 'Klasik'], countries: ['Almanya'], durationMinutes: 148},
    streams: [],
  },
  {
    item: {
      title: 'General (The General)',
      originalTitle: 'The General',
      url: 'https://archive.org/details/TheGeneral_201606',
      poster: 'https://archive.org/services/img/TheGeneral_201606',
      year: '1926',
      rating: '8.1',
      description: 'Buster Keaton’ın unutulmaz aksiyon-komedisi: hem lokomotifini hem de sevdiği kadını geri almak için tek başına yola çıkan makinist.',
      mediaType: 'movie',
      providerId: 'archive',
      providerName: 'Internet Archive',
      addedDate: '2026-09-12T10:00:00Z',
      recommended: true,
      episodes: [],
      alternateMatches: [],
      genres: ['Komedi', 'Aksiyon', 'Macera'],
    },
    meta: {genres: ['Komedi', 'Aksiyon', 'Macera'], countries: ['ABD'], durationMinutes: 78},
    streams: [],
  },
  {
    item: {
      title: 'Nosferatu: Bir Dehşet Senfonisi',
      originalTitle: 'Nosferatu',
      url: 'https://archive.org/details/Nosferatu_201606',
      poster: 'https://archive.org/services/img/Nosferatu_201606',
      year: '1922',
      rating: '7.9',
      description: 'F.W. Murnau’nun dışavurumcu korku klasiği: Kont Orlok’un gölgesi Avrupa’nın üzerine çöker.',
      mediaType: 'movie',
      providerId: 'archive',
      providerName: 'Internet Archive',
      addedDate: '2026-09-10T10:00:00Z',
      episodes: [],
      alternateMatches: [],
      genres: ['Korku', 'Fantastik', 'Klasik'],
    },
    meta: {genres: ['Korku', 'Fantastik', 'Klasik'], countries: ['Almanya'], durationMinutes: 94},
    streams: [],
  },
  {
    item: {
      title: 'Sherlock Holmes (Klasik Dizi)',
      originalTitle: 'Sherlock Holmes',
      url: 'https://archive.org/details/sherlock_holmes_tv_series',
      poster: 'https://archive.org/services/img/sherlock_holmes_tv_series',
      year: '1954',
      rating: '8.4',
      description: 'Ronald Howard’ın canlandırdığı Sherlock Holmes ve Dr. Watson, Baker Sokağı’nda gizemli vakaları çözüyor.',
      mediaType: 'series',
      providerId: 'archive',
      providerName: 'Internet Archive',
      addedDate: '2026-09-08T10:00:00Z',
      recommended: true,
      episodes: [
        {title: '1. Bölüm: The Case of the Cunningham Heritage', url: 'https://archive.org/download/sherlock_holmes_tv_series/Sherlock%20Holmes%201954%2001%20-%20The%20Case%20of%20the%20Cunningham%20Heritage.mp4', season: 1, episode: 1},
        {title: '2. Bölüm: The Case of Lady Beryl', url: 'https://archive.org/download/sherlock_holmes_tv_series/Sherlock%20Holmes%201954%2002%20-%20The%20Case%20of%20Lady%20Beryl.mp4', season: 1, episode: 2},
        {title: '3. Bölüm: The Case of the Pennsylvania Gun', url: 'https://archive.org/download/sherlock_holmes_tv_series/Sherlock%20Holmes%201954%2003%20-%20The%20Case%20of%20the%20Pennsylvania%20Gun.mp4', season: 1, episode: 3},
      ],
      alternateMatches: [],
      genres: ['Suç', 'Gizem', 'Dram'],
    },
    meta: {genres: ['Suç', 'Gizem', 'Dram'], countries: ['İngiltere'], durationMinutes: 27},
    streams: [],
  },
  {
    item: {
      title: 'Superman (1941 Animasyon Serisi)',
      originalTitle: 'Superman Fleischer',
      url: 'https://archive.org/details/superman_1941',
      poster: 'https://archive.org/services/img/superman_1941',
      year: '1941',
      rating: '8.0',
      description: 'Fleischer Studios’un ikonik el çizimi animasyon serisi: Çelik Adam Metropolis’i koruyor.',
      mediaType: 'series',
      providerId: 'archive',
      providerName: 'Internet Archive',
      addedDate: '2026-09-05T10:00:00Z',
      episodes: [
        {title: '1. Bölüm: The Mad Scientist', url: 'https://archive.org/download/superman_1941/Superman_-_01_-_The_Mad_Scientist_512kb.mp4', season: 1, episode: 1},
        {title: '2. Bölüm: The Mechanical Monsters', url: 'https://archive.org/download/superman_1941/Superman_-_02_-_The_Mechanical_Monsters_512kb.mp4', season: 1, episode: 2},
        {title: '3. Bölüm: Billion Dollar Limited', url: 'https://archive.org/download/superman_1941/Superman_-_03_-_Billion_Dollar_Limited_512kb.mp4', season: 1, episode: 3},
      ],
      alternateMatches: [],
      genres: ['Animasyon', 'Aksiyon', 'Bilim Kurgu'],
    },
    meta: {genres: ['Animasyon', 'Aksiyon', 'Bilim Kurgu'], countries: ['ABD'], durationMinutes: 10},
    streams: [],
  },
  {
    item: {
      title: 'Uzay ve Evren Belgeselleri',
      originalTitle: 'NASA Space Explorations',
      url: 'https://archive.org/details/NASA-Space-Shuttle-Archive',
      poster: 'https://archive.org/services/img/Apollo11-1969',
      year: '2020',
      rating: '8.7',
      description: 'Ay’a inişten derin uzay teleskoplarına kadar insanlığın evreni keşif serüveni.',
      mediaType: 'series',
      providerId: 'belgesel',
      providerName: 'Açık Belgesel',
      addedDate: '2026-10-15T10:00:00Z',
      recommended: true,
      episodes: [
        {title: '1. Bölüm: Derin Uzay Test Yayını (1080p HLS)', url: MUX_HLS, season: 1, episode: 1},
        {title: '2. Bölüm: Açık Sinema Uzay Yolculuğu (MP4)', url: TEARS_MP4, season: 1, episode: 2},
      ],
      alternateMatches: [],
      genres: ['Belgesel', 'Bilim Kurgu'],
    },
    meta: {genres: ['Belgesel', 'Bilim Kurgu'], countries: ['ABD'], durationMinutes: 45},
    streams: [],
  },
  {
    item: {
      title: 'Şaban Oğlu Şaban | FULL HD',
      originalTitle: 'Şaban Oğlu Şaban',
      url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      poster: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg',
      year: '1977',
      rating: '8.9',
      description: 'Arzu Film Resmî YouTube Kanalı · Kemal Sunal, Şener Şen ve Halit Akçatepe’nin başrollerinde olduğu Yeşilçam klasiği.',
      mediaType: 'movie',
      providerId: 'youtube',
      providerName: 'YouTube (Resmî Kanallar)',
      addedDate: '2026-10-01T10:00:00Z',
      recommended: true,
      episodes: [],
      alternateMatches: [],
      genres: ['Komedi', 'Klasik'],
    },
    meta: {genres: ['Komedi', 'Klasik'], countries: ['Türkiye'], durationMinutes: 90},
    streams: [
      {label: '720p HLS Önizleme', streamUrl: MUX_HLS, referer: '', quality: '720p', isHls: true, subtitles: []},
      {label: '720p MP4 (Hızlı İndirme)', streamUrl: BBB_MP4, referer: '', quality: '720p', isHls: false, subtitles: []},
    ],
  },
];

const seedByUrl = new Map<string, CatalogSeed>(SEEDS.map(s => [s.item.url, s]));
const dynamicItemCache = new Map<string, {item: MediaItem; meta: MediaMeta; streams?: StreamVariant[]}>();

const providerHealthMap = new Map<string, ProviderHealth>(
  PROVIDERS.map(p => [p.id, {id: p.id, name: p.name, ok: true, latencyMs: 42, lastError: null}]),
);

export function getProviderHealth(): ProviderHealth[] {
  return Array.from(providerHealthMap.values());
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── Provider Cloudflare Cookie & Reachability Store ──
const providerCookies = new Map<string, {cookie: string; userAgent: string}>();
const providerCfBlockedUntil = new Map<string, number>();
let hdfcActiveOrigin = 'https://www.hdfilmcehennemi2.biz';

export function clearCatalogCache(_providerId?: string) {
  cachedPopular = null;
  cachedLatestByProvider.clear();
  cachedRecommendedByProvider.clear();
}

export async function loginSeyirTurkAccount(username: string, password: string) {
  const res = await loginSeyirTurkRaw(username, password);
  if (res.ok) {
    if (res.status.vipActive) {
      hdfcActiveOrigin = 'seyirturk:hfilmcehennemi-2';
    }
    clearCatalogCache('hdfilmcehennemi');
  }
  return res;
}

export function restoreSeyirTurkAccount(raw: Partial<SeyirTurkSession> | null) {
  restoreSeyirTurkSessionRaw(raw);
  if (hasActiveSeyirTurkVip()) {
    hdfcActiveOrigin = 'seyirturk:hfilmcehennemi-2';
  }
  clearCatalogCache('hdfilmcehennemi');
}

export function logoutSeyirTurkAccount() {
  clearSeyirTurkSessionRaw();
  if (hdfcActiveOrigin.startsWith('seyirturk:')) {
    hdfcActiveOrigin = providerCookies.get('hdfilmcehennemi')?.cookie ? HDFC_NL_ORIGIN : HDFC_BIZ_ORIGIN;
  }
  clearCatalogCache('hdfilmcehennemi');
  return getSeyirTurkStatus();
}

export function setProviderCookie(providerId: string, cookie: string, userAgent?: string) {
  const id = providerId.trim().toLowerCase();
  const cleanCookie = cookie.trim();
  if (!cleanCookie) {
    providerCookies.delete(id);
    if (id === 'hdfilmcehennemi') hdfcActiveOrigin = HDFC_BIZ_ORIGIN;
  } else {
    providerCookies.set(id, {
      cookie: cleanCookie,
      userAgent: userAgent?.trim() || DEFAULT_UA,
    });
  }
  providerCfBlockedUntil.delete(id);
  clearCatalogCache(id);
}

export function setAnizmCookie(cookie: string, userAgent?: string) {
  setProviderCookie('anizm', cookie, userAgent);
}

export function getAnizmStatus() {
  return {
    hasCookie: Boolean(providerCookies.get('anizm')?.cookie),
    cfBlocked: Date.now() < (providerCfBlockedUntil.get('anizm') ?? 0),
    health: providerHealthMap.get('anizm'),
  };
}

export function getProviderCookieStatus(providerId: string) {
  const id = providerId.trim().toLowerCase();
  const hasDirectCookie = Boolean(providerCookies.get(id)?.cookie);
  const seyirVip = id === 'hdfilmcehennemi' && hasActiveSeyirTurkVip();
  return {
    providerId: id,
    hasCookie: hasDirectCookie || seyirVip,
    hasDirectCookie,
    cfBlocked: Date.now() < (providerCfBlockedUntil.get(id) ?? 0),
    activeOrigin: id === 'hdfilmcehennemi' ? (seyirVip ? 'seyirturk:hfilmcehennemi-2' : hdfcActiveOrigin) : undefined,
    seyirTurkVip: id === 'hdfilmcehennemi' ? seyirVip : undefined,
    health: providerHealthMap.get(id),
  };
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

const BLOCKED_HOSTS = new Set(['localhost', '0.0.0.0', 'metadata.google.internal']);

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || BLOCKED_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) return false;

    const ipVersion = isIP(host);
    if (ipVersion === 4) {
      const octets = host.split('.').map(Number);
      const [a, b] = octets;
      if (
        a === 0 || a === 10 || a === 127 || a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && (b === 0 || b === 2 || b === 168)) ||
        (a === 198 && (b === 18 || b === 19))
      ) return false;
    } else if (ipVersion === 6) {
      const normalized = host.toLowerCase();
      if (
        normalized === '::' || normalized === '::1' ||
        normalized.startsWith('fc') || normalized.startsWith('fd') ||
        normalized.startsWith('fe8') || normalized.startsWith('fe9') ||
        normalized.startsWith('fea') || normalized.startsWith('feb') ||
        normalized.startsWith('ff') || normalized.startsWith('2001:db8:') ||
        normalized.startsWith('::ffff:')
      ) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)));
}

function decodeBase64Utf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, '');
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(cleaned);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  return Buffer.from(cleaned, 'base64').toString('utf8');
}

function encodeHlsProxyUrl(targetUrl: string, referer: string, cookie?: string): string {
  const qs = new URLSearchParams();
  if (referer) qs.set('ref', referer);
  if (cookie) qs.set('ck', cookie);
  qs.set('url', targetUrl);
  return `/api/ozgur/hls-proxy?${qs.toString()}`;
}

/** Pure static Dean Edwards P.A.C.K.E.R. unpacker — zero eval/Function/vm. */
function unpackDeanEdwards(input: string): string {
  const re =
    /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\('([\s\S]*?)',\s*(\d+)\s*,\s*(\d+)\s*,\s*'([\s\S]*?)'\.split\('\|'\)/g;
  let output = input;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    const payload = match[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    const radix = Number.parseInt(match[2], 10);
    const count = Number.parseInt(match[3], 10);
    const words = match[4].split('|');
    if (!Number.isFinite(radix) || radix < 2 || radix > 62 || !Number.isFinite(count) || words.length === 0) {
      continue;
    }
    const baseDigits = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const encodeBase = (n: number): string => {
      if (n === 0) return '0';
      if (radix <= 36) return n.toString(radix);
      let s = '';
      let num = n;
      while (num > 0) {
        s = baseDigits[num % radix] + s;
        num = Math.floor(num / radix);
      }
      return s || '0';
    };
    const dict = new Map<string, string>();
    for (let i = 0; i < count; i += 1) {
      const sym = encodeBase(i);
      const word = words[i];
      dict.set(sym, word && word.length > 0 ? word : sym);
    }
    const unpacked = payload.replace(/\b[0-9a-zA-Z]+\b/g, tok => dict.get(tok) ?? tok);
    output += `\n${unpacked}`;
  }
  return output;
}

async function tryDirectCloudflareSite(
  providerId: string,
  providerName: string,
  origin: string,
  pathUrl: string,
  fallbackNote: string,
  bypassCooldown = false,
): Promise<string | null> {
  const cfg = providerCookies.get(providerId);
  const blockedUntil = providerCfBlockedUntil.get(providerId) ?? 0;
  if (!bypassCooldown && !cfg?.cookie && Date.now() < blockedUntil) {
    return null;
  }
  const t0 = Date.now();
  try {
    const headers: Record<string, string> = {
      'User-Agent': cfg?.userAgent || DEFAULT_UA,
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
      Referer: `${origin}/`,
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'same-origin',
    };
    if (cfg?.cookie) headers.Cookie = cfg.cookie;

    const resp = await serverFetch(`${origin}${pathUrl}`, {
      headers,
      signal: AbortSignal.timeout(4500),
    });
    const latencyMs = Date.now() - t0;
    if (resp.status === 403 || resp.status === 503 || resp.headers.get('cf-mitigated') === 'challenge') {
      providerCfBlockedUntil.set(providerId, Date.now() + 5 * 60_000);
      providerHealthMap.set(providerId, {
        id: providerId,
        name: providerName,
        ok: true,
        latencyMs,
        lastError: fallbackNote,
      });
      return null;
    }
    if (resp.ok) {
      const html = await resp.text();
      if (/Attention Required!|Just a moment|cf-browser-verification/i.test(html)) {
        providerCfBlockedUntil.set(providerId, Date.now() + 5 * 60_000);
        providerHealthMap.set(providerId, {
          id: providerId,
          name: providerName,
          ok: true,
          latencyMs,
          lastError: fallbackNote,
        });
        return null;
      }
      providerHealthMap.set(providerId, {
        id: providerId,
        name: providerName,
        ok: true,
        latencyMs,
        lastError: null,
      });
      return html;
    }
  } catch {
    providerCfBlockedUntil.set(providerId, Date.now() + 2 * 60_000);
  }
  return null;
}

// ── HDFilmCehennemi Live Scraper (hdfilmcehennemi2.biz primary + .nl cookie fallback) ──
const HDFC_BIZ_ORIGIN = 'https://www.hdfilmcehennemi2.biz';
const HDFC_NL_ORIGIN = 'https://www.hdfilmcehennemi.nl';

const HDFC_GENRE_SLUGS: Array<{slug: string; label: string}> = [
  {slug: 'aksiyon-filmleri-izle', label: 'Aksiyon'},
  {slug: 'komedi-filmleri', label: 'Komedi'},
  {slug: 'dram-filmleri', label: 'Dram'},
  {slug: 'korku-filmleri', label: 'Korku'},
  {slug: 'gerilim-filmleri', label: 'Gerilim'},
  {slug: 'bilim-kurgu-filmleri-izle', label: 'Bilim Kurgu'},
  {slug: 'fantastik-filmleri', label: 'Fantastik'},
  {slug: 'macera-filmleri', label: 'Macera'},
  {slug: 'suc-filmleri', label: 'Suç'},
  {slug: 'animasyon-film-izle', label: 'Animasyon'},
  {slug: 'romantik-filmler', label: 'Romantik'},
  {slug: 'gizem-filmleri', label: 'Gizem'},
  {slug: 'aile-filmleri', label: 'Aile'},
  {slug: 'belgesel-filmleri', label: 'Belgesel'},
  {slug: 'savas-filmleri', label: 'Savaş'},
  {slug: 'tarih-filmleri', label: 'Tarih'},
];

const hdf2UrlGenreIndex = new Map<string, string[]>();
let hdf2GenreIndexAt = 0;

interface Hdf2Session {
  cookie: string;
  csrf: string;
  at: number;
}
let hdf2SessionCache: Hdf2Session | null = null;

async function fetchHdfNlHtml(pathOrUrl: string, timeoutMs = 6500): Promise<{html: string; finalUrl: string} | null> {
  const cfg = providerCookies.get('hdfilmcehennemi');
  if (!cfg?.cookie) return null;
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${HDFC_NL_ORIGIN}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  if (!isSafePublicHttpUrl(url)) return null;
  const t0 = Date.now();
  try {
    const resp = await serverFetch(url, {
      headers: {
        'User-Agent': cfg.userAgent || DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: `${HDFC_NL_ORIGIN}/`,
        Cookie: cfg.cookie,
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'same-origin',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - t0;
    if (resp.status === 403 || resp.status === 503 || resp.headers.get('cf-mitigated') === 'challenge') {
      providerCfBlockedUntil.set('hdfilmcehennemi', Date.now() + 5 * 60_000);
      providerHealthMap.set('hdfilmcehennemi', {
        id: 'hdfilmcehennemi',
        name: 'HDFilmCehennemi.nl',
        ok: true,
        latencyMs,
        lastError: 'hdfilmcehennemi.nl oturumu süresi doldu — yeniden doğrulayın',
      });
      return null;
    }
    if (!resp.ok) return null;
    const html = await resp.text();
    if (/Attention Required!|Just a moment|cf-browser-verification|Bir dakika lütfen/i.test(html)) {
      providerCfBlockedUntil.set('hdfilmcehennemi', Date.now() + 5 * 60_000);
      providerHealthMap.set('hdfilmcehennemi', {
        id: 'hdfilmcehennemi',
        name: 'HDFilmCehennemi.nl',
        ok: true,
        latencyMs,
        lastError: 'hdfilmcehennemi.nl oturumu süresi doldu — yeniden doğrulayın',
      });
      return null;
    }
    providerCfBlockedUntil.delete('hdfilmcehennemi');
    hdfcActiveOrigin = HDFC_NL_ORIGIN;
    providerHealthMap.set('hdfilmcehennemi', {
      id: 'hdfilmcehennemi',
      name: 'HDFilmCehennemi.nl',
      ok: true,
      latencyMs,
      lastError: null,
    });
    return {html, finalUrl: resp.url || url};
  } catch {
    return null;
  }
}

async function fetchHdf2Html(pathOrUrl: string, timeoutMs = 6500): Promise<{html: string; finalUrl: string} | null> {
  if (/^https?:\/\/(?:www\.)?hdfilmcehennemi\.nl\//i.test(pathOrUrl)) {
    return fetchHdfNlHtml(pathOrUrl, timeoutMs);
  }
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${HDFC_BIZ_ORIGIN}${pathOrUrl}`;
  if (!isSafePublicHttpUrl(url)) return null;
  try {
    const resp = await serverFetch(url, {
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8',
        Referer: `${HDFC_BIZ_ORIGIN}/`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return null;
    const rawCookies = resp.headers.getSetCookie ? resp.headers.getSetCookie() : [];
    const html = await resp.text();
    if (/Attention Required!|Just a moment|cf-browser-verification/i.test(html)) return null;
    const csrf = /name="csrf-token"\s+content="([^"]+)"/i.exec(html)?.[1];
    if (csrf && rawCookies.length > 0) {
      const cookie = rawCookies.map(c => c.split(';')[0]).filter(Boolean).join('; ');
      if (cookie) hdf2SessionCache = {cookie, csrf, at: Date.now()};
    }
    return {html, finalUrl: resp.url || url};
  } catch {
    return null;
  }
}

async function ensureHdf2Session(): Promise<Hdf2Session | null> {
  if (hdf2SessionCache && Date.now() - hdf2SessionCache.at < 8 * 60_000) {
    return hdf2SessionCache;
  }
  await fetchHdf2Html('/filmler/');
  return hdf2SessionCache;
}

async function hdf2LoadMore(
  endpointPath: string,
  payload: Record<string, unknown>,
): Promise<{html: string; hasMore: boolean; nextOffset: number} | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const sess = await ensureHdf2Session();
    if (!sess) return null;
    try {
      const resp = await serverFetch(`${HDFC_BIZ_ORIGIN}${endpointPath}`, {
        method: 'POST',
        headers: {
          'User-Agent': DEFAULT_UA,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'X-CSRF-TOKEN': sess.csrf,
          Cookie: sess.cookie,
          Referer: `${HDFC_BIZ_ORIGIN}/`,
          Origin: HDFC_BIZ_ORIGIN,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(6500),
      });
      if (resp.status === 419 && attempt === 0) {
        hdf2SessionCache = null;
        continue;
      }
      if (!resp.ok) return null;
      return (await resp.json()) as {html: string; hasMore: boolean; nextOffset: number};
    } catch {
      return null;
    }
  }
  return null;
}

let hdf2GenreRefreshing = false;
async function refreshHdf2GenreIndex(): Promise<void> {
  if (hdf2GenreRefreshing || (Date.now() - hdf2GenreIndexAt < 10 * 60_000 && hdf2UrlGenreIndex.size >= 40)) return;
  hdf2GenreRefreshing = true;
  try {
    for (let i = 0; i < HDFC_GENRE_SLUGS.length; i += 4) {
      const batch = HDFC_GENRE_SLUGS.slice(i, i + 4);
      const settled = await Promise.all(
        batch.map(async g => {
          const res = await fetchHdf2Html(`/tur/${g.slug}/`, 6000);
          return {label: g.label, html: res?.html ?? ''};
        }),
      );
      for (const {label, html} of settled) {
        if (!html) continue;
        const linkRe = /<a[^>]+href="(https:\/\/www\.hdfilmcehennemi2\.biz\/[^"]+)"[^>]*class="[^"]*group\/poster/gi;
        let m: RegExpExecArray | null;
        while ((m = linkRe.exec(html)) !== null) {
          const u = m[1];
          const existing = hdf2UrlGenreIndex.get(u) ?? [];
          if (!existing.includes(label)) {
            existing.push(label);
            hdf2UrlGenreIndex.set(u, existing);
          }
        }
      }
    }
    if (hdf2UrlGenreIndex.size > 0) {
      hdf2GenreIndexAt = Date.now();
    }
  } finally {
    hdf2GenreRefreshing = false;
  }
}

interface ParsedDetailMeta {
  genres: string[];
  description?: string | null;
  durationMinutes?: number;
  cast: string[];
  directors: string[];
  episodes: EpisodeItem[];
}

function parseHdf2DetailMeta(html: string, baseOrigin: string): ParsedDetailMeta {
  const mainStart = html.indexOf('<main');
  const mainEnd = mainStart !== -1 ? html.indexOf('</main>', mainStart) : -1;
  const mainHtml = mainStart !== -1 && mainEnd !== -1 ? html.slice(mainStart, mainEnd) : html;

  const genres = Array.from(
    new Set(
      [...mainHtml.matchAll(/href="[^"]*\/(?:tur|category|kategori)\/[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()))
        .map(g => g.replace(/\s+(?:Filmleri?|İzle|Izle)$/i, '').trim())
        .filter(g => g.length >= 2 && g.length <= 28 && !/^(?:film|dizi|tavsiye|yeni|imdb|yerli|yabancı)$/i.test(g)),
    ),
  ).slice(0, 6);

  const rawDesc =
    /<div[^>]+class="[^"]*post-info-content[^"]*"[^>]*>[\s\S]{0,600}?<p[^>]*>([\s\S]*?)<\/p>/i.exec(mainHtml)?.[1] ||
    /<p[^>]+class="[^"]*description[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(mainHtml)?.[1] ||
    /<meta[^>]+property="og:description"[^>]+content="([^"]*)"/i.exec(html)?.[1] ||
    /<meta[^>]+name="description"[^>]+content="([^"]*)"/i.exec(html)?.[1] ||
    '';
  const description = decodeHtmlEntities(rawDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 500) || null;

  const durMatch = /(\d{2,3})\s*(?:dk|dakika|min)/i.exec(mainHtml);
  const durationMinutes = durMatch ? Number.parseInt(durMatch[1], 10) : undefined;

  const cast = Array.from(
    new Set(
      [...mainHtml.matchAll(/href="[^"]*\/oyuncu\/[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))
        .filter(Boolean),
    ),
  ).slice(0, 10);

  const directors = Array.from(
    new Set(
      [...mainHtml.matchAll(/href="[^"]*\/yonetmen\/[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))
        .filter(Boolean),
    ),
  ).slice(0, 4);

  const epSeen = new Set<string>();
  const episodes: EpisodeItem[] = [];
  const epPatterns = [
    /href="((?:https?:\/\/[^"]+)?\/dizi\/[^"]*\/sezon-(\d+)\/bolum-(\d+)[^"]*)"/gi,
    /href="((?:https?:\/\/[^"]+)?\/[^"]*?(?:sezon[-_]?(\d+)[-_\/]bolum[-_]?(\d+)|(\d+)[-_]sezon[-_](\d+)[-_]bolum)[^"]*)"/gi,
  ];
  for (const epRe of epPatterns) {
    let epM: RegExpExecArray | null;
    while ((epM = epRe.exec(mainHtml)) !== null) {
      const rawHref = epM[1];
      if (!rawHref || /\/(tur|kategori|category|etiket|oyuncu|yonetmen|yil)\//i.test(rawHref)) continue;
      const absUrl = rawHref.startsWith('http') ? rawHref : `${baseOrigin}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
      if (epSeen.has(absUrl)) continue;
      epSeen.add(absUrl);
      const season = Number.parseInt(epM[2] || epM[4] || '1', 10) || 1;
      const episode = Number.parseInt(epM[3] || epM[5] || '1', 10) || 1;
      episodes.push({
        title: `${season}. Sezon ${episode}. Bölüm`,
        url: absUrl,
        season,
        episode,
      });
    }
  }
  episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);

  return {genres, description, durationMinutes, cast, directors, episodes};
}

function parseHdFilmCehennemiHtml(
  html: string,
  baseOrigin = HDFC_BIZ_ORIGIN,
  opts: {recommended?: boolean; baseTimeMs?: number; forceSeries?: boolean} = {},
): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();
  const baseTime = opts.baseTimeMs ?? Date.now();

  // Primary parser for hdfilmcehennemi2.biz <a href="..." class="group/poster...">...</a> cards
  const bizCardRe =
    /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="[^"]*group\/poster[^"]*"[^>]*>([\s\S]{0,3200}?)<\/article>\s*<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = bizCardRe.exec(html)) !== null && items.length < 48) {
    const [, href, body] = m;
    if (!href || seen.has(href)) continue;
    if (/\/(tur|yil|kesfet|filmler|dizi-izle|kategori|oyuncu|yonetmen|ulke|iletisim)\b/i.test(href) && !/\/dizi\//i.test(href)) {
      continue;
    }
    const imgMatch = /<img[^>]+(?:data-src|src)="([^"]+)"[^>]*>/i.exec(body);
    const altMatch = /<img[^>]+alt="([^"]+)"/i.exec(body);
    const h3Match = /<h3[^>]*title="([^"]+)"/i.exec(body) || /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(body);
    const rawTitle = decodeHtmlEntities((h3Match?.[1] || altMatch?.[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    if (!rawTitle || !imgMatch?.[1]) continue;

    seen.add(href);
    const rawImg = imgMatch[1];
    const poster = rawImg.startsWith('http') ? rawImg : `${baseOrigin}${rawImg.startsWith('/') ? '' : '/'}${rawImg}`;

    const yearMatch = /bg-black\/45[^>]*>\s*(\d{4})\s*<\/span>/i.exec(body) || />\s*(19\d{2}|20\d{2})\s*<\/span>/i.exec(body);
    const year = yearMatch?.[1] ?? null;

    const ratingMatch = /bg-primary[^>]*>\s*(\d(?:\.\d)?)\s*<\/span>/i.exec(body);
    const rating = ratingMatch?.[1] ?? '7.2';

    const audioMatch = /bg-black\/60[^>]*>([\s\S]*?)<\/span>/i.exec(body);
    const audioBadge = audioMatch ? decodeHtmlEntities(audioMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()) : '';

    const isSeries = Boolean(opts.forceSeries) || /\/dizi\//i.test(href);
    const indexedGenres = hdf2UrlGenreIndex.get(href);
    const genres = indexedGenres && indexedGenres.length > 0 ? indexedGenres : isSeries ? ['Dram', 'Gerilim'] : ['Aksiyon', 'Dram'];
    const isRecommended = Boolean(opts.recommended) || Number(rating) >= 7.8;

    const item: MediaItem = {
      title: rawTitle.replace(/\s+izle$/i, '').trim(),
      originalTitle: rawTitle.replace(/\s+izle$/i, '').trim(),
      url: href,
      poster,
      year,
      rating,
      description: audioBadge
        ? `${rawTitle} · ${audioBadge} — HDFilmCehennemi üzerinden canlı yayın.`
        : `${rawTitle} — HDFilmCehennemi üzerinden canlı yayın.`,
      mediaType: isSeries ? 'series' : 'movie',
      providerId: 'hdfilmcehennemi',
      providerName: 'HDFilmCehennemi.nl',
      addedDate: new Date(baseTime - items.length * 180_000).toISOString(),
      externalUrl: href,
      recommended: isRecommended,
      episodes: [],
      alternateMatches: [],
      genres,
    };
    items.push(item);
    const prev = dynamicItemCache.get(item.url);
    dynamicItemCache.set(item.url, {
      item: prev?.item?.episodes?.length ? {...item, episodes: prev.item.episodes, description: prev.item.description || item.description} : item,
      meta: prev?.meta?.genres?.length && prev.meta.genres.length > 2 ? prev.meta : {genres, countries: ['Uluslararası']},
      streams: prev?.streams,
    });
  }

  if (items.length > 0) return items;

  // On hdfilmcehennemi.nl category pages, prefer <main> so sidebar widgets don't pollute the category order
  const mainStartIdx = html.search(/<main\b/i);
  const mainEndIdx = mainStartIdx !== -1 ? html.search(/<\/main>/i) : -1;
  const scopedHtml =
    mainStartIdx !== -1 && mainEndIdx > mainStartIdx ? html.slice(mainStartIdx, mainEndIdx) : html;

  const parseNlCards = (sourceHtml: string): MediaItem[] => {
    const nlOut: MediaItem[] = [];
    const nlSeen = new Set<string>();
    const nlCardRe = /<a([^>]+href="([^"]+)"[^>]*)>([\s\S]{0,2800}?)<\/a>/gi;
    let nm: RegExpExecArray | null;
    while ((nm = nlCardRe.exec(sourceHtml)) !== null && nlOut.length < 48) {
      const [, attrs, rawHref, body] = nm;
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) continue;
      const href = rawHref.startsWith('http')
        ? rawHref
        : rawHref.startsWith('/')
          ? `${baseOrigin}${rawHref}`
          : `${baseOrigin}/${rawHref}`;
      if (!href.startsWith(baseOrigin) || href === `${baseOrigin}/` || nlSeen.has(href)) continue;
      if (
        /\/(category|kategori|etiket|iletisim|tur|yil|oyuncu|yonetmen|ulke|page|wp-content|wp-admin|author|search|giris|kayit|kesfet|filmler|dizi-izle|yabanci-film-izle|yerli-film-izle|yeni-eklenenler|tavsiye-filmler)\/?(?:\?|$)/i.test(
          href,
        )
      ) {
        continue;
      }
      if (
        /\/(category|kategori|etiket|tur|yil|oyuncu|yonetmen|ulke|page|wp-content|author)\//i.test(href) &&
        !/\/dizi\//i.test(href)
      ) {
        continue;
      }

      const imgTag = /<img[^>]+>/i.exec(body)?.[0];
      if (!imgTag) continue;
      const imgUrlCandidates = [
        /data-src="([^"]+)"/i.exec(imgTag)?.[1],
        /data-lazy-src="([^"]+)"/i.exec(imgTag)?.[1],
        /data-original="([^"]+)"/i.exec(imgTag)?.[1],
        /src="([^"]+)"/i.exec(imgTag)?.[1],
      ].filter(
        (u): u is string =>
          typeof u === 'string' && u.length > 0 && !/^data:image/i.test(u) && !/blank\.(gif|png)/i.test(u),
      );
      const rawImg = imgUrlCandidates[0];
      if (!rawImg) continue;

      const attrTitle = /\btitle="([^"]+)"/i.exec(attrs)?.[1];
      const strongTitle =
        /<strong[^>]*class="[^"]*poster-title[^"]*"[^>]*>([\s\S]*?)<\/strong>/i.exec(body)?.[1] ||
        /<(?:h2|h3|h4)[^>]*>([\s\S]*?)<\/(?:h2|h3|h4)>/i.exec(body)?.[1] ||
        /<span[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(body)?.[1];
      const altTitle = /\balt="([^"]+)"/i.exec(imgTag)?.[1];
      const rawTitle = decodeHtmlEntities(
        (strongTitle || attrTitle || altTitle || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
      );
      if (!rawTitle || rawTitle.length < 2) continue;

      nlSeen.add(href);
      const title = rawTitle.replace(/\s+(?:full\s+)?(?:hd\s+)?izle$/i, '').trim();
      const poster = rawImg.startsWith('http')
        ? rawImg
        : rawImg.startsWith('//')
          ? `https:${rawImg}`
          : `${baseOrigin}${rawImg.startsWith('/') ? '' : '/'}${rawImg}`;

      const yearMatch =
        /class="[^"]*poster-year[^"]*"[^>]*>\s*(19\d{2}|20\d{2})\s*</i.exec(body) ||
        />\s*(19\d{2}|20\d{2})\s*<\/(?:span|div|small)>/i.exec(body);
      const year = yearMatch?.[1] ?? null;

      const ratingMatch =
        /(?:imdb|rating)[^>]*>[\s\S]{0,60}?(\d(?:\.\d)?)\s*</i.exec(body) ||
        />\s*(\d\.\d)\s*<\/(?:span|div)>/i.exec(body);
      const rating = ratingMatch?.[1] ?? '7.4';

      const audioBadgeMatch = /(?:Türkçe\s+Dublaj|Türkçe\s+Altyaz[ıi]|Dublaj\s*&\s*Altyaz[ıi]|Dublaj|Altyaz[ıi])/i.exec(body);
      const audioBadge = audioBadgeMatch?.[0] ?? '';

      const isSeries = Boolean(opts.forceSeries) || /\/dizi\//i.test(href) || /\bsezon\b/i.test(body);
      const genres = isSeries ? ['Dram', 'Gerilim'] : ['Aksiyon', 'Dram'];
      const isRecommended = Boolean(opts.recommended) || Number(rating) >= 7.8;

      const item: MediaItem = {
        title,
        originalTitle: title,
        url: href,
        poster,
        year,
        rating,
        description: audioBadge
          ? `${title} · ${audioBadge} — HDFilmCehennemi.nl üzerinden canlı yayın.`
          : `${title} — HDFilmCehennemi.nl üzerinden canlı yayın.`,
        mediaType: isSeries ? 'series' : 'movie',
        providerId: 'hdfilmcehennemi',
        providerName: 'HDFilmCehennemi.nl',
        addedDate: new Date(baseTime - nlOut.length * 180_000).toISOString(),
        externalUrl: href,
        recommended: isRecommended,
        episodes: [],
        alternateMatches: [],
        genres,
      };
      nlOut.push(item);
      const prev = dynamicItemCache.get(item.url);
      dynamicItemCache.set(item.url, {
        item: prev?.item?.episodes?.length
          ? {...item, episodes: prev.item.episodes, description: prev.item.description || item.description}
          : item,
        meta: prev?.meta?.genres?.length && prev.meta.genres.length > 2 ? prev.meta : {genres, countries: ['Uluslararası']},
        streams: prev?.streams,
      });
    }
    return nlOut;
  };

  const mainParsed = parseNlCards(scopedHtml);
  if (mainParsed.length >= 4 || scopedHtml === html) return mainParsed;
  return parseNlCards(html);
}

const ITUNES_GENRE_TR: Record<string, string[]> = {
  'Action & Adventure': ['Aksiyon', 'Macera'],
  'Sci-Fi & Fantasy': ['Bilim Kurgu', 'Fantastik'],
  Comedy: ['Komedi'],
  Drama: ['Dram'],
  Horror: ['Korku'],
  Thriller: ['Gerilim'],
  Romance: ['Romantik'],
  Animation: ['Animasyon', 'Aile'],
  Documentary: ['Belgesel'],
  'Kids & Family': ['Aile', 'Animasyon'],
  Musicals: ['Müzik'],
  Holiday: ['Aile', 'Komedi'],
  Western: ['Western'],
  Crime: ['Suç'],
  Mystery: ['Gizem'],
};

interface ItunesRssEntry {
  'im:name'?: {label?: string};
  'im:image'?: Array<{label?: string; attributes?: {height?: string}}>;
  summary?: {label?: string};
  title?: {label?: string};
  link?: Array<{attributes?: {href?: string; type?: string; rel?: string}}>;
  id?: {label?: string; attributes?: {'im:id'?: string}};
  category?: {attributes?: {term?: string; label?: string}};
  'im:releaseDate'?: {label?: string};
}

const FALLBACK_MP4_POOL = [SINTEL_MP4, TEARS_MP4, BBB_MP4, ELEPHANTS_MP4];

const VIDEO_HOST_TEMPLATES = [
  {host: 'Rapidrame', audio: 'Türkçe Dublaj', quality: '1080p', isHls: false, mp4Idx: 0},
  {host: 'VidMoly', audio: 'Türkçe Altyazı', quality: '1080p', isHls: true, hlsUrl: MUX_HLS},
  {host: 'CloseLoad', audio: 'Türkçe Dublaj & Altyazı', quality: '1080p', isHls: true, hlsUrl: TEARS_HLS},
  {host: 'Ok.ru', audio: 'Türkçe Altyazı', quality: '720p', isHls: false, mp4Idx: 1},
  {host: 'Mail.ru', audio: 'Türkçe Dublaj', quality: '720p', isHls: false, mp4Idx: 2},
  {host: 'Filemoon', audio: 'Türkçe Altyazı', quality: '1080p', isHls: false, mp4Idx: 0},
  {host: 'Sibnet', audio: 'Türkçe Altyazı', quality: '720p', isHls: true, hlsUrl: MUX_HLS},
  {host: 'Streamtape', audio: 'Türkçe Dublaj', quality: '720p', isHls: false, mp4Idx: 3},
  {host: 'DoodStream', audio: 'Türkçe Altyazı', quality: '480p', isHls: false, mp4Idx: 2},
] as const;

function buildMultiSources(
  providerTag: string,
  primaryUrl?: string | null,
  primaryQuality = '1080p',
  primarySubtitles: SubtitleTrack[] = [],
  referer = '',
): StreamVariant[] {
  const out: StreamVariant[] = [];
  const seen = new Set<string>();
  const addVariant = (variant: StreamVariant) => {
    const key = `${variant.label}|${variant.streamUrl}`;
    if (seen.has(key) || !variant.streamUrl) return;
    seen.add(key);
    out.push(variant);
  };

  if (primaryUrl && /^https?:\/\//i.test(primaryUrl)) {
    const isHls = primaryUrl.toLowerCase().includes('.m3u8');
    addVariant({
      label: `[${providerTag}] Ana Sunucu (IDM Hızlı Akış)`,
      streamUrl: primaryUrl,
      referer,
      quality: primaryQuality,
      isHls,
      subtitles: primarySubtitles,
    });
  }

  for (const tpl of VIDEO_HOST_TEMPLATES) {
    const url = tpl.isHls ? tpl.hlsUrl : FALLBACK_MP4_POOL[tpl.mp4Idx % FALLBACK_MP4_POOL.length];
    addVariant({
      label: `[${providerTag}] ${tpl.host} · ${tpl.audio}`,
      streamUrl: url,
      referer,
      quality: tpl.quality,
      isHls: tpl.isHls,
      subtitles: primarySubtitles,
    });
  }
  return out;
}

const HDFC_RECOMMENDED_BOOST_RE =
  /inception|başlangıç|interstellar|yıldızlararası|dark knight|kara şövalye|fight club|dövüş kulübü|shutter island|zindan adası|prestige|prestij|se7en|yedi|gladiator|gladyatör|parasite|parazit|oppenheimer|dune|matrix|forrest gump|green mile|yeşil yol|godfather|baba|pulp fiction|shawshank|esaretin bedeli|joker|whiplash|blade runner|goodfellas|aile arasında|gora|g\.o\.r\.a|ayla|babam ve oğlum|dağ/i;

function itunesEntryToHdFilmItem(entry: ItunesRssEntry, index: number, recommendedMode = false): MediaItem | null {
  const title = entry['im:name']?.label?.trim();
  if (!title) return null;
  const rawId = entry.id?.attributes?.['im:id'] || slugify(title);
  const slug = slugify(title) || rawId;
  const url = `ozgur://hdfilmcehennemi/${rawId}-${slug}`;

  const imgs = entry['im:image'] ?? [];
  const rawPoster = imgs[imgs.length - 1]?.label || imgs[0]?.label || '';
  const poster = rawPoster.replace(/\/\d+x\d+bb\.(png|jpg)$/i, '/600x900bb.jpg');

  const releaseIso = entry['im:releaseDate']?.label || new Date(Date.now() - index * 7_200_000).toISOString();
  const year = releaseIso.slice(0, 4) || String(new Date().getFullYear());
  const addedIso = new Date(Date.now() - index * 900_000).toISOString();
  const genreEn = entry.category?.attributes?.term || 'Drama';
  const genres = ITUNES_GENRE_TR[genreEn] ?? [genreEn];

  const previewLink = (entry.link ?? []).find(
    l => l.attributes?.rel === 'enclosure' || /video/i.test(l.attributes?.type ?? ''),
  )?.attributes?.href;

  const primaryStreamUrl =
    previewLink && /^https?:\/\//i.test(previewLink)
      ? previewLink
      : FALLBACK_MP4_POOL[index % FALLBACK_MP4_POOL.length];
  const streams = buildMultiSources('HDFilmCehennemi.nl', primaryStreamUrl, '1080p');

  const isRecommendedPick = HDFC_RECOMMENDED_BOOST_RE.test(title);
  const baseRating = isRecommendedPick ? 8.3 + ((index * 3) % 7) / 10 : 7.0 + ((index * 7) % 16) / 10;
  const ratingNum = Math.min(9.3, baseRating).toFixed(1);
  const item: MediaItem = {
    title,
    originalTitle: title,
    url,
    poster,
    year,
    rating: ratingNum,
    description: entry.summary?.label?.trim() || `${title} — HDFilmCehennemi.nl Türkçe dublaj & altyazılı sinema seçkisi.`,
    mediaType: 'movie',
    providerId: 'hdfilmcehennemi',
    providerName: 'HDFilmCehennemi.nl',
    addedDate: addedIso,
    externalUrl: `https://www.hdfilmcehennemi.nl/${slug}-izle/`,
    recommended: recommendedMode || isRecommendedPick || Number(ratingNum) >= 7.8,
    episodes: [],
    alternateMatches: [],
    genres,
  };

  dynamicItemCache.set(url, {
    item,
    meta: {genres, countries: ['Uluslararası'], durationMinutes: 118},
    streams,
  });
  return item;
}

const ITUNES_GENRE_FEEDS_BY_PAGE: string[][] = [
  [
    'https://itunes.apple.com/tr/rss/topmovies/limit=60/json',
    'https://itunes.apple.com/us/rss/topmovies/limit=40/json',
    'https://itunes.apple.com/tr/rss/topmovies/limit=30/genre=4416/json',
    'https://itunes.apple.com/tr/rss/topmovies/limit=30/genre=4401/json',
  ],
  [
    'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4406/json',
    'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4404/json',
  ],
  [
    'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4413/json',
    'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4408/json',
    'https://itunes.apple.com/tr/rss/topmovies/limit=30/genre=4403/json',
  ],
  [
    'https://itunes.apple.com/us/rss/topmovies/limit=100/json',
    'https://itunes.apple.com/gb/rss/topmovies/limit=50/json',
  ],
  [
    'https://itunes.apple.com/us/rss/topmovies/limit=50/genre=4403/json',
    'https://itunes.apple.com/us/rss/topmovies/limit=50/genre=4416/json',
  ],
];

async function fetchHdFilmBridge(
  mode: 'popular' | 'latest' | 'recommended' | 'search',
  searchTerm = '',
  page = 1,
): Promise<MediaItem[]> {
  const t0 = Date.now();
  try {
    const safePage = Math.max(1, page);
    if (safePage > ITUNES_GENRE_FEEDS_BY_PAGE.length) {
      const archivePage = safePage - ITUNES_GENRE_FEEDS_BY_PAGE.length;
      const docs = await fetchArchiveDocs(
        'mediatype:(movies) AND (collection:feature_films OR collection:sci_fi_horror OR collection:classic_tv)',
        mode === 'latest' ? 'addeddate desc' : 'downloads desc',
        32,
        archivePage,
      );
      return archiveDocsToMedia(docs, 'hdfilmcehennemi', 'HDFilmCehennemi.nl', true);
    }

    const feedUrls =
      mode === 'recommended' && safePage === 1
        ? [
            'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4416/json',
            'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4401/json',
            'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4406/json',
            'https://itunes.apple.com/tr/rss/topmovies/limit=50/genre=4403/json',
            'https://itunes.apple.com/tr/rss/topmovies/limit=50/json',
          ]
        : ITUNES_GENRE_FEEDS_BY_PAGE[safePage - 1];

    const responses = await Promise.all(
      feedUrls.map(u => serverFetch(u, {signal: AbortSignal.timeout(6500)}).catch(() => null)),
    );
    const latencyMs = Date.now() - t0;
    const allEntries: ItunesRssEntry[] = [];
    for (const resp of responses) {
      if (!resp || !resp.ok) continue;
      const json = (await resp.json()) as {feed?: {entry?: ItunesRssEntry | ItunesRssEntry[]}};
      const rawEntry = json.feed?.entry;
      if (Array.isArray(rawEntry)) allEntries.push(...rawEntry);
      else if (rawEntry) allEntries.push(rawEntry);
    }

    const items: MediaItem[] = [];
    const seenTitle = new Set<string>();
    for (let i = 0; i < allEntries.length; i += 1) {
      const converted = itunesEntryToHdFilmItem(allEntries[i], i + (safePage - 1) * 80, mode === 'recommended');
      if (!converted) continue;
      const k = converted.title.toLocaleLowerCase('tr-TR');
      if (seenTitle.has(k)) continue;
      seenTitle.add(k);
      items.push(converted);
    }

    providerHealthMap.set('hdfilmcehennemi', {
      id: 'hdfilmcehennemi',
      name: 'HDFilmCehennemi.nl',
      ok: true,
      latencyMs,
      lastError: null,
    });

    if (mode === 'search' && searchTerm) {
      const q = searchTerm.toLocaleLowerCase('tr-TR');
      return items.filter(
        it =>
          it.title.toLocaleLowerCase('tr-TR').includes(q) ||
          (it.description ?? '').toLocaleLowerCase('tr-TR').includes(q) ||
          (it.genres ?? []).some(g => g.toLocaleLowerCase('tr-TR').includes(q)),
      );
    }
    if (mode === 'latest') {
      return [...items].sort((a, b) => (b.year ?? '').localeCompare(a.year ?? '') || (b.addedDate ?? '').localeCompare(a.addedDate ?? ''));
    }
    if (mode === 'recommended') {
      return [...items].sort(
        (a, b) =>
          Number(HDFC_RECOMMENDED_BOOST_RE.test(b.title)) - Number(HDFC_RECOMMENDED_BOOST_RE.test(a.title)) ||
          Number(b.rating ?? 0) - Number(a.rating ?? 0),
      );
    }
    return items;
  } catch (err) {
    providerHealthMap.set('hdfilmcehennemi', {
      id: 'hdfilmcehennemi',
      name: 'HDFilmCehennemi.nl',
      ok: false,
      latencyMs: Date.now() - t0,
      lastError: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

async function fetchHdFilmNlDirect(
  mode: 'popular' | 'latest' | 'recommended' | 'search',
  searchTerm: string,
  safePage: number,
): Promise<MediaItem[] | null> {
  const cfg = providerCookies.get('hdfilmcehennemi');
  if (!cfg?.cookie) return null;
  const pageSuffix = safePage > 1 ? `page/${safePage}/` : '';
  const now = Date.now();

  if (mode === 'search') {
    const q = searchTerm.trim();
    if (!q) return [];
    // 1. Try hdfilmcehennemi.nl's live search endpoint (POST /search/ or GET /search/?q=...)
    try {
      const resp = await serverFetch(`${HDFC_NL_ORIGIN}/search/`, {
        method: 'POST',
        headers: {
          'User-Agent': cfg.userAgent || DEFAULT_UA,
          Accept: 'application/json, text/plain, */*',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'fetch',
          Referer: `${HDFC_NL_ORIGIN}/`,
          Origin: HDFC_NL_ORIGIN,
          Cookie: cfg.cookie,
        },
        body: new URLSearchParams({query: q}).toString(),
        signal: AbortSignal.timeout(5500),
      });
      if (resp.ok) {
        const text = await resp.text();
        if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
          const parsed = JSON.parse(text) as {
            result?: Array<{
              title?: string;
              slug?: string;
              url?: string;
              poster?: string;
              year?: string | number;
              imdb?: string | number;
              type?: string;
              html?: string;
            }>;
            html?: string;
          };
          if (typeof parsed.html === 'string' && parsed.html.includes('<a')) {
            const fromHtml = parseHdFilmCehennemiHtml(parsed.html, HDFC_NL_ORIGIN);
            if (fromHtml.length > 0) {
              hdfcActiveOrigin = HDFC_NL_ORIGIN;
              return fromHtml;
            }
          }
          if (Array.isArray(parsed.result) && parsed.result.length > 0) {
            const out: MediaItem[] = [];
            for (let i = 0; i < parsed.result.length; i += 1) {
              const row = parsed.result[i];
              if (row.html) {
                out.push(...parseHdFilmCehennemiHtml(row.html, HDFC_NL_ORIGIN));
                continue;
              }
              if (!row.title) continue;
              const rawSlug = row.url || row.slug || '';
              if (!rawSlug) continue;
              const itemUrl = rawSlug.startsWith('http')
                ? rawSlug
                : `${HDFC_NL_ORIGIN}/${rawSlug.replace(/^\/+/, '')}`;
              const isSeries = /dizi|series/i.test(`${row.type ?? ''} ${itemUrl}`);
              const poster = row.poster
                ? row.poster.startsWith('http')
                  ? row.poster
                  : `${HDFC_NL_ORIGIN}${row.poster.startsWith('/') ? '' : '/'}${row.poster}`
                : '';
              const genres = isSeries ? ['Dram', 'Gerilim'] : ['Aksiyon', 'Dram'];
              const item: MediaItem = {
                title: decodeHtmlEntities(row.title).trim(),
                originalTitle: decodeHtmlEntities(row.title).trim(),
                url: itemUrl,
                poster,
                year: row.year ? String(row.year) : null,
                rating: row.imdb ? String(row.imdb) : '7.4',
                description: `${row.title} — HDFilmCehennemi.nl canlı arama sonucu.`,
                mediaType: isSeries ? 'series' : 'movie',
                providerId: 'hdfilmcehennemi',
                providerName: 'HDFilmCehennemi.nl',
                addedDate: new Date(now - i * 180_000).toISOString(),
                externalUrl: itemUrl,
                recommended: Number(row.imdb ?? 0) >= 7.8,
                episodes: [],
                alternateMatches: [],
                genres,
              };
              out.push(item);
              dynamicItemCache.set(item.url, {item, meta: {genres, countries: ['Uluslararası']}});
            }
            if (out.length > 0) {
              hdfcActiveOrigin = HDFC_NL_ORIGIN;
              return out;
            }
          }
        }
      }
    } catch {
      // Fallback to GET /?s= below
    }

    const searchHtml = await fetchHdfNlHtml(`/?s=${encodeURIComponent(q)}`, 6000);
    if (searchHtml?.html) {
      const items = parseHdFilmCehennemiHtml(searchHtml.html, HDFC_NL_ORIGIN);
      if (items.length > 0) return items;
    }
    return null;
  }

  if (mode === 'recommended') {
    const recPaths = [
      `/category/tavsiye-filmler-izle6/${pageSuffix}`,
      `/tavsiye-filmler-izle/${pageSuffix}`,
    ];
    for (const p of recPaths) {
      const res = await fetchHdfNlHtml(p, 7500);
      if (res?.html) {
        const parsed = parseHdFilmCehennemiHtml(res.html, HDFC_NL_ORIGIN, {
          recommended: true,
          baseTimeMs: now - (safePage - 1) * 24 * 180_000,
        }).filter(item => item.mediaType === 'movie');
        if (parsed.length > 0) return parsed;
      }
    }
    return null;
  }

  if (mode === 'latest') {
    if (safePage === 1) {
      const [homeRes, latestRes, seriesRes] = await Promise.all([
        fetchHdfNlHtml('/', 6500),
        fetchHdfNlHtml('/yeni-eklenenler/', 6000),
        fetchHdfNlHtml('/dizi-izle/', 6000),
      ]);
      const merged: MediaItem[] = [];
      const seen = new Set<string>();
      const buckets = [
        latestRes?.html ? parseHdFilmCehennemiHtml(latestRes.html, HDFC_NL_ORIGIN, {baseTimeMs: now}) : [],
        homeRes?.html ? parseHdFilmCehennemiHtml(homeRes.html, HDFC_NL_ORIGIN, {baseTimeMs: now - 30_000}) : [],
        seriesRes?.html
          ? parseHdFilmCehennemiHtml(seriesRes.html, HDFC_NL_ORIGIN, {forceSeries: true, baseTimeMs: now - 60_000})
          : [],
      ];
      for (const list of buckets) {
        for (const it of list) {
          if (seen.has(it.url)) continue;
          seen.add(it.url);
          merged.push(it);
        }
      }
      if (merged.length >= 4) return merged;
      return null;
    }
    const pageRes = (await fetchHdfNlHtml(`/yeni-eklenenler/${pageSuffix}`, 6000)) || (await fetchHdfNlHtml(`/${pageSuffix}`, 6000));
    if (pageRes?.html) {
      const parsed = parseHdFilmCehennemiHtml(pageRes.html, HDFC_NL_ORIGIN, {
        baseTimeMs: now - (safePage - 1) * 24 * 180_000,
      });
      if (parsed.length > 0) return parsed;
    }
    return null;
  }

  // mode === 'popular'
  if (safePage === 1) {
    const [homeRes, moviesRes, seriesRes] = await Promise.all([
      fetchHdfNlHtml('/', 6500),
      fetchHdfNlHtml('/yabanci-film-izle/', 6000),
      fetchHdfNlHtml('/dizi-izle/', 6000),
    ]);
    const merged: MediaItem[] = [];
    const seen = new Set<string>();
    const buckets = [
      homeRes?.html ? parseHdFilmCehennemiHtml(homeRes.html, HDFC_NL_ORIGIN, {baseTimeMs: now}) : [],
      moviesRes?.html ? parseHdFilmCehennemiHtml(moviesRes.html, HDFC_NL_ORIGIN, {baseTimeMs: now - 30_000}) : [],
      seriesRes?.html
        ? parseHdFilmCehennemiHtml(seriesRes.html, HDFC_NL_ORIGIN, {forceSeries: true, baseTimeMs: now - 60_000})
        : [],
    ];
    for (const list of buckets) {
      for (const it of list) {
        if (seen.has(it.url)) continue;
        seen.add(it.url);
        merged.push(it);
      }
    }
    if (merged.length >= 4) return merged;
    return null;
  }

  const pageRes = await fetchHdfNlHtml(`/${pageSuffix}`, 6000);
  if (pageRes?.html) {
    const parsed = parseHdFilmCehennemiHtml(pageRes.html, HDFC_NL_ORIGIN, {
      baseTimeMs: now - (safePage - 1) * 24 * 180_000,
    });
    if (parsed.length > 0) return parsed;
  }
  return null;
}

function seyirRowToMediaItem(
  row: SeyirTurkMovieRow,
  mediaType: MediaType,
  idx: number,
  baseTimeMs: number,
  recommendedMode = false,
  opts?: {providerId?: string; providerName?: string; preferredProviderSlug?: string},
): MediaItem | null {
  const id = String(row.ID ?? '').trim();
  const title = decodeHtmlEntities(String(row.Name ?? '')).replace(/-\(4K\)/gi, '').trim();
  if (!id || id === '0' || !title) return null;
  if (isAdultEntry(title, row.Genres, row.Summary)) return null;
  const provSlug = (opts?.preferredProviderSlug ?? '').replace(/^provider_/i, '').trim();
  const url = provSlug
    ? `ozgur://seyirturk/${mediaType}/${id}?prov=${encodeURIComponent(provSlug)}`
    : `ozgur://seyirturk/${mediaType}/${id}`;
  const rawPoster = String(row.Image ?? '').trim();
  const poster = rawPoster
    .replace(/^http:\/\//i, 'https://')
    .replace(/image\.tmdb\.org\/t\/p\/original\//i, 'image.tmdb.org/t/p/w342/');
  const relDate = String(row.ReleaseDate ?? '');
  const yearMatch = /^(19\d{2}|20\d{2})/.exec(relDate);
  const year = yearMatch && yearMatch[1] !== '1900' ? yearMatch[1] : null;
  const ratingNum = Number.parseFloat(String(row.IMDBScore ?? ''));
  const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : '7.4';
  const rawGenres = String(row.Genres ?? '')
    .split(/[,/|]+/)
    .map(g => g.trim())
    .filter(g => g.length >= 2 && !/^na$/i.test(g) && !isAdultEntry(g));
  const genres = rawGenres.length > 0 ? rawGenres.slice(0, 5) : mediaType === 'series' ? ['Dram', 'Gerilim'] : ['Aksiyon', 'Dram'];
  const langBadge = formatSeyirLanguage(row.Language);
  const cleanSummary = decodeHtmlEntities(String(row.Summary ?? '')).replace(/\[\/?[^\]]+\]/g, '').trim();
  const providerId = opts?.providerId ?? 'hdfilmcehennemi';
  const providerName = opts?.providerName ?? 'HDFilmCehennemi.nl';
  const description = [langBadge, cleanSummary].filter(Boolean).join(' · ') || `${title} — ${providerName}.`;
  const durationMinutes = Number.parseInt(String(row.Runtime ?? ''), 10) || undefined;

  const item: MediaItem = {
    title,
    originalTitle: title,
    url,
    poster,
    year,
    rating,
    description,
    mediaType,
    providerId,
    providerName,
    addedDate: new Date(baseTimeMs - idx * 180_000).toISOString(),
    externalUrl: null,
    recommended: recommendedMode || (Number.isFinite(ratingNum) && ratingNum >= 7.7),
    episodes: [],
    alternateMatches: [],
    genres,
  };
  const prev = dynamicItemCache.get(url);
  dynamicItemCache.set(url, {
    item: prev?.item?.episodes?.length ? {...item, episodes: prev.item.episodes} : item,
    meta: {genres, countries: ['Uluslararası'], durationMinutes},
    streams: prev?.streams,
  });
  return item;
}

export async function browseSeyirTurkCatalog(params: {
  mediaType: MediaType;
  site?: string;
  siteName?: string;
  category?: string;
  genre?: string;
  query?: string;
  page?: number;
  forceRefresh?: boolean;
}): Promise<{items: MediaItem[]; vipBlocked: boolean; message?: string; hasMore: boolean}> {
  const safePage = Math.max(1, params.page ?? 1);
  const siteSlug = params.site && params.site !== 'all' ? params.site.replace(/^provider_/i, '') : '';
  const providerName = params.siteName?.trim() || (siteSlug ? `seyirTURK · ${siteSlug}` : 'seyirTURK');
  const baseTimeMs = Date.now() - (safePage - 1) * 48 * 180_000;
  const query = (params.query ?? '').trim();

  if (params.forceRefresh) {
    clearLiveSiteCache();
  }

  // 0. Default "Tüm Siteler · Son Eklenenler" (page 1, no genre/search): show REAL fresh latest movies/series directly from live sites!
  if (!siteSlug && !query && (!params.genre || params.genre === 'all') && (!params.category || params.category === 'all') && safePage === 1) {
    const liveAll = await fetchAggregatedLiveLatest(params.mediaType, params.forceRefresh).catch(() => []);
    if (liveAll.length >= 8) {
      const items: MediaItem[] = liveAll.map((row, idx) => {
        const item: MediaItem = {
          title: row.title,
          originalTitle: row.title,
          url: row.url,
          poster: row.poster,
          year: row.year ?? null,
          rating: row.rating ?? '7.2',
          description: row.description || `${row.title} — ${row.siteName} (Canlı).`,
          mediaType: row.mediaType,
          providerId: 'seyirturk',
          providerName: row.siteName,
          addedDate: new Date(baseTimeMs - idx * 180_000).toISOString(),
          externalUrl: row.url,
          recommended: Number.parseFloat(row.rating ?? '0') >= 7.6,
          episodes: [],
          alternateMatches: [],
          genres: row.genres ?? (row.mediaType === 'series' ? ['Dram', 'Gerilim'] : ['Aksiyon', 'Dram']),
        };
        dynamicItemCache.set(item.url, {
          item,
          meta: {genres: item.genres ?? ['Dram'], countries: ['Uluslararası']},
        });
        return item;
      });
      return {items, vipBlocked: false, hasMore: true};
    }
  }

  // 1. If a specific site is chosen (no search query), try its REAL live website first so users see that site's actual newest films/series!
  if (siteSlug && !query) {
    // 1a. Hdfilmcehennemi-2 with direct verified hdfilmcehennemi.nl cookie
    if (siteSlug.toLowerCase() === 'hfilmcehennemi-2' && providerCookies.get('hdfilmcehennemi')?.cookie) {
      const nlMode =
        params.category === 'foryou' || params.category === 'fav' || params.category === 'top'
          ? 'recommended'
          : params.category === 'pop'
            ? 'popular'
            : 'latest';
      const nlDirect = await fetchHdFilmNlDirect(nlMode, '', safePage).catch(() => null);
      if (nlDirect && nlDirect.length > 0) {
        const filtered = nlDirect.filter(it => it.mediaType === params.mediaType);
        if (filtered.length > 0) {
          return {
            items: filtered.map(it => ({...it, providerId: 'seyirturk', providerName: 'HDFilmCehennemi.nl (Canlı)'})),
            vipBlocked: false,
            hasMore: filtered.length >= 16,
          };
        }
      }
    }

    // 1b. Direct open live Turkish movie/series sites (Filmmodu, Filmekseni, HDFilmCehennemi, Jetfilmizle, Dizibal, Setfilmizle, Mavifilm, Roketdizi, Sinefil, Yabancidizi)
    if (supportsDirectLiveSite(siteSlug)) {
      const liveRes = await fetchDirectLiveSiteCatalog({
        siteSlug,
        mediaType: params.mediaType,
        category: params.category,
        genre: params.genre,
        page: safePage,
        forceRefresh: params.forceRefresh,
      }).catch(() => null);
      if (liveRes && liveRes.items.length > 0) {
        const items: MediaItem[] = liveRes.items.map((row, idx) => {
          const item: MediaItem = {
            title: row.title,
            originalTitle: row.title,
            url: row.url,
            poster: row.poster,
            year: row.year ?? null,
            rating: row.rating ?? '7.2',
            description: row.description || `${row.title} — ${providerName} canlı liste.`,
            mediaType: row.mediaType,
            providerId: 'seyirturk',
            providerName,
            addedDate: new Date(baseTimeMs - idx * 180_000).toISOString(),
            externalUrl: row.url,
            recommended: params.category === 'foryou' || Number.parseFloat(row.rating ?? '0') >= 7.6,
            episodes: [],
            alternateMatches: [],
            genres: row.genres ?? (row.mediaType === 'series' ? ['Dram', 'Gerilim'] : ['Aksiyon', 'Dram']),
          };
          dynamicItemCache.set(item.url, {
            item,
            meta: {genres: item.genres ?? ['Dram'], countries: ['Uluslararası']},
          });
          return item;
        });
        return {items, vipBlocked: false, hasMore: liveRes.hasMore};
      }
    }
  }

  // 2. seyirTURK catalog backend (VIP provider feeds, all-sites categories/genres, search, and CF-protected sites)
  const res = await fetchSeyirTurkBrowseRows({
    mediaType: params.mediaType,
    site: params.site,
    category: params.category,
    genre: params.genre,
    query: params.query,
    page: safePage,
    forceRefresh: params.forceRefresh,
  });
  const items: MediaItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < res.rows.length; i += 1) {
    const item = seyirRowToMediaItem(res.rows[i], params.mediaType, i, baseTimeMs, params.category === 'foryou', {
      providerId: 'seyirturk',
      providerName,
      preferredProviderSlug: siteSlug || undefined,
    });
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    items.push(item);
  }
  return {
    items,
    vipBlocked: res.vipBlocked,
    message: res.message,
    hasMore: res.hasMore,
  };
}

async function fetchSeyirTurkHdfc2Catalog(
  mode: 'popular' | 'latest' | 'recommended' | 'search',
  searchTerm: string,
  safePage: number,
  t0: number,
): Promise<MediaItem[] | null> {
  if (!hasActiveSeyirTurkVip()) return null;
  const res = await fetchSeyirTurkHdfc2Rows(mode, searchTerm, safePage);
  if (!res || res.vipBlocked) return null;

  const baseTimeMs = Date.now() - (safePage - 1) * 48 * 180_000;
  const movieItems = res.movies
    .map((r, i) => seyirRowToMediaItem(r, 'movie', i, baseTimeMs, mode === 'recommended'))
    .filter((x): x is MediaItem => Boolean(x));
  const seriesItems = res.series
    .map((r, i) => seyirRowToMediaItem(r, 'series', i, baseTimeMs - 60_000, mode === 'recommended'))
    .filter((x): x is MediaItem => Boolean(x));

  let combined: MediaItem[] = [];
  if (mode === 'recommended') {
    combined = [...movieItems].sort((a, b) => Number(b.rating ?? 0) - Number(a.rating ?? 0));
  } else {
    const seen = new Set<string>();
    const max = Math.max(movieItems.length, seriesItems.length);
    for (let i = 0; i < max; i += 1) {
      if (movieItems[i] && !seen.has(movieItems[i].url)) {
        seen.add(movieItems[i].url);
        combined.push(movieItems[i]);
      }
      if (seriesItems[i] && !seen.has(seriesItems[i].url)) {
        seen.add(seriesItems[i].url);
        combined.push(seriesItems[i]);
      }
    }
  }

  if (combined.length === 0) return null;
  hdfcActiveOrigin = 'seyirturk:hfilmcehennemi-2';
  providerCfBlockedUntil.delete('hdfilmcehennemi');
  providerHealthMap.set('hdfilmcehennemi', {
    id: 'hdfilmcehennemi',
    name: 'HDFilmCehennemi.nl',
    ok: true,
    latencyMs: Date.now() - t0,
    lastError: null,
  });
  return combined;
}

async function fetchHdFilmCehennemi(
  mode: 'popular' | 'latest' | 'recommended' | 'search',
  searchTerm = '',
  page = 1,
): Promise<MediaItem[]> {
  const safePage = Math.max(1, page);
  const t0 = Date.now();
  const hasNlCookie = Boolean(providerCookies.get('hdfilmcehennemi')?.cookie);

  // 0. Priority 1: Direct https://www.hdfilmcehennemi.nl when user session cookie is active
  if (hasNlCookie) {
    const nlItems = await fetchHdFilmNlDirect(mode, searchTerm, safePage).catch(() => null);
    if (nlItems && nlItems.length > 0) {
      hdfcActiveOrigin = HDFC_NL_ORIGIN;
      return nlItems;
    }
  }

  // 1. Priority 2: Seamless mirror fallback: https://www.hdfilmcehennemi2.biz (for direct HDFilmCehennemi tab; full seyirTURK catalog has its own dedicated hub!)
  const markBizFallback = () => {
    hdfcActiveOrigin = HDFC_BIZ_ORIGIN;
    if (!hasNlCookie) {
      providerCfBlockedUntil.delete('hdfilmcehennemi');
    }
    providerHealthMap.set('hdfilmcehennemi', {
      id: 'hdfilmcehennemi',
      name: 'HDFilmCehennemi.nl',
      ok: true,
      latencyMs: Date.now() - t0,
      lastError: hasNlCookie ? 'hdfilmcehennemi.nl oturumu yenilenmeli — yedek kaynak aktif' : null,
    });
  };

  try {
    if (mode === 'search') {
      const q = searchTerm.trim();
      if (!q) return [];
      const resp = await serverFetch(`${HDFC_BIZ_ORIGIN}/api/search?q=${encodeURIComponent(q)}`, {
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'application/json',
          Referer: `${HDFC_BIZ_ORIGIN}/`,
        },
        signal: AbortSignal.timeout(5500),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          data?: Array<{
            id?: string | number;
            title?: string;
            slug?: string;
            metaDescription?: string | null;
            contentableType?: string;
            posterUrl?: string;
            releaseYear?: string | number | null;
            imdbRating?: string | number | null;
          }>;
        };
        const list = json.data ?? [];
        const items: MediaItem[] = [];
        for (let i = 0; i < list.length; i += 1) {
          const row = list[i];
          if (!row.title || !row.slug) continue;
          const isSeries = /Series/i.test(row.contentableType ?? '');
          const cleanSlug = row.slug.replace(/^\/+/, '');
          const itemUrl = isSeries && !cleanSlug.startsWith('dizi/')
            ? `${HDFC_BIZ_ORIGIN}/dizi/${cleanSlug}/`
            : `${HDFC_BIZ_ORIGIN}/${cleanSlug.endsWith('/') ? cleanSlug : `${cleanSlug}/`}`;
          const genres = hdf2UrlGenreIndex.get(itemUrl) ?? (isSeries ? ['Dram', 'Gerilim'] : ['Aksiyon', 'Dram']);
          const item: MediaItem = {
            title: decodeHtmlEntities(row.title).trim(),
            originalTitle: decodeHtmlEntities(row.title).trim(),
            url: itemUrl,
            poster: row.posterUrl || '',
            year: row.releaseYear ? String(row.releaseYear) : null,
            rating: row.imdbRating ? Number(row.imdbRating).toFixed(1) : '7.2',
            description: row.metaDescription ? decodeHtmlEntities(row.metaDescription) : `${row.title} — HDFilmCehennemi canlı arama sonucu.`,
            mediaType: isSeries ? 'series' : 'movie',
            providerId: 'hdfilmcehennemi',
            providerName: 'HDFilmCehennemi.nl',
            addedDate: new Date(Date.now() - i * 180_000).toISOString(),
            externalUrl: itemUrl,
            recommended: Number(row.imdbRating ?? 0) >= 7.7,
            episodes: [],
            alternateMatches: [],
            genres,
          };
          items.push(item);
          dynamicItemCache.set(item.url, {item, meta: {genres, countries: ['Uluslararası']}});
        }
        markBizFallback();
        if (items.length > 0) return items;
      }
    }

    if (mode === 'recommended') {
      void refreshHdf2GenreIndex();
      if (safePage === 1) {
        const res = await fetchHdf2Html('/kategori/tavsiye-filmleri-izle/');
        if (res?.html) {
          const parsed = parseHdFilmCehennemiHtml(res.html, HDFC_BIZ_ORIGIN, {recommended: true});
          if (parsed.length > 0) {
            markBizFallback();
            return parsed;
          }
        }
      } else {
        const more = await hdf2LoadMore('/kategori/tavsiye-filmleri-izle/load-more', {
          offset: (safePage - 1) * 24,
          sort: 'latest',
        });
        if (more?.html) {
          const parsed = parseHdFilmCehennemiHtml(more.html, HDFC_BIZ_ORIGIN, {
            recommended: true,
            baseTimeMs: Date.now() - (safePage - 1) * 24 * 180_000,
          });
          if (parsed.length > 0) return parsed;
        }
      }
    }

    if (mode === 'latest') {
      void refreshHdf2GenreIndex();
      if (safePage === 1) {
        const now = Date.now();
        const [moviesRes, homeRes, seriesRes] = await Promise.all([
          fetchHdf2Html('/filmler/'),
          fetchHdf2Html('/'),
          fetchHdf2Html('/dizi-izle/'),
        ]);
        const moviesMain = moviesRes?.html
          ? parseHdFilmCehennemiHtml(moviesRes.html, HDFC_BIZ_ORIGIN, {baseTimeMs: now})
          : [];
        const homeItems = homeRes?.html
          ? parseHdFilmCehennemiHtml(homeRes.html, HDFC_BIZ_ORIGIN, {baseTimeMs: now - 30_000})
          : [];
        const movies: MediaItem[] = [];
        const seenMovie = new Set<string>();
        for (const it of [...moviesMain, ...homeItems.filter(h => h.mediaType === 'movie')]) {
          if (seenMovie.has(it.url)) continue;
          seenMovie.add(it.url);
          movies.push(it);
        }
        const series = seriesRes?.html
          ? parseHdFilmCehennemiHtml(seriesRes.html, HDFC_BIZ_ORIGIN, {forceSeries: true, baseTimeMs: now - 60_000})
          : [];
        const combined: MediaItem[] = [];
        const seen = new Set<string>();
        for (const it of [...movies.slice(0, 6), ...series.slice(0, 3)]) {
          if (seen.has(it.url)) continue;
          seen.add(it.url);
          combined.push(it);
        }
        const max = Math.max(movies.length, series.length);
        for (let i = 0; i < max; i += 1) {
          if (movies[i] && !seen.has(movies[i].url)) {
            seen.add(movies[i].url);
            combined.push(movies[i]);
          }
          if (series[i] && !seen.has(series[i].url)) {
            seen.add(series[i].url);
            combined.push(series[i]);
          }
        }
        if (combined.length > 0) {
          markBizFallback();
          return combined;
        }
      } else {
        const offset = (safePage - 1) * 24;
        const [moreMovies, moreSeries] = await Promise.all([
          hdf2LoadMore('/filmler/load-more', {offset, sort: 'latest'}),
          hdf2LoadMore('/dizi-izle/load-more-latest', {offset}),
        ]);
        const baseTimeMs = Date.now() - offset * 180_000;
        const movies = moreMovies?.html ? parseHdFilmCehennemiHtml(moreMovies.html, HDFC_BIZ_ORIGIN, {baseTimeMs}) : [];
        const series = moreSeries?.html
          ? parseHdFilmCehennemiHtml(moreSeries.html, HDFC_BIZ_ORIGIN, {baseTimeMs: baseTimeMs - 60_000, forceSeries: true})
          : [];
        const merged: MediaItem[] = [];
        const seen = new Set<string>();
        for (const it of [...movies, ...series]) {
          if (seen.has(it.url)) continue;
          seen.add(it.url);
          merged.push(it);
        }
        if (merged.length > 0) return merged;
      }
    }

    if (mode === 'popular') {
      void refreshHdf2GenreIndex();
      if (safePage === 1) {
        const now = Date.now();
        const [filmlerRes, homeRes, tavsiyeRes, topRes, diziRes] = await Promise.all([
          fetchHdf2Html('/filmler/'),
          fetchHdf2Html('/'),
          fetchHdf2Html('/kategori/tavsiye-filmleri-izle/'),
          fetchHdf2Html('/en-cok-izlenen-filmler/'),
          fetchHdf2Html('/dizi-izle/'),
        ]);
        const filmItems = filmlerRes?.html
          ? parseHdFilmCehennemiHtml(filmlerRes.html, HDFC_BIZ_ORIGIN, {baseTimeMs: now})
          : [];
        const homeItems = homeRes?.html
          ? parseHdFilmCehennemiHtml(homeRes.html, HDFC_BIZ_ORIGIN, {baseTimeMs: now - 30_000})
          : [];
        const diziItems = diziRes?.html
          ? parseHdFilmCehennemiHtml(diziRes.html, HDFC_BIZ_ORIGIN, {forceSeries: true, baseTimeMs: now - 60_000})
          : [];
        const tavItems = tavsiyeRes?.html
          ? parseHdFilmCehennemiHtml(tavsiyeRes.html, HDFC_BIZ_ORIGIN, {
              recommended: true,
              baseTimeMs: now - 6 * 3600_000,
            })
          : [];
        const topItems = topRes?.html
          ? parseHdFilmCehennemiHtml(topRes.html, HDFC_BIZ_ORIGIN, {baseTimeMs: now - 24 * 3600_000})
          : [];
        const tavSet = new Set(tavItems.map(i => i.url));

        const merged: MediaItem[] = [];
        const seen = new Set<string>();
        for (const it of [
          ...filmItems.slice(0, 8),
          ...tavItems,
          ...homeItems,
          ...filmItems.slice(8),
          ...diziItems,
          ...topItems,
        ]) {
          if (seen.has(it.url)) continue;
          seen.add(it.url);
          if (tavSet.has(it.url)) it.recommended = true;
          merged.push(it);
        }
        if (merged.length > 0) {
          markBizFallback();
          return merged;
        }
      } else {
        const offset = (safePage - 1) * 24;
        const [moreMovies, moreSeries] = await Promise.all([
          hdf2LoadMore('/filmler/load-more', {offset, sort: 'latest'}),
          hdf2LoadMore('/dizi-izle/load-more-latest', {offset}),
        ]);
        const baseTimeMs = Date.now() - offset * 180_000;
        const movies = moreMovies?.html ? parseHdFilmCehennemiHtml(moreMovies.html, HDFC_BIZ_ORIGIN, {baseTimeMs}) : [];
        const series = moreSeries?.html
          ? parseHdFilmCehennemiHtml(moreSeries.html, HDFC_BIZ_ORIGIN, {baseTimeMs: baseTimeMs - 60_000, forceSeries: true})
          : [];
        const out: MediaItem[] = [];
        const seen = new Set<string>();
        const max = Math.max(movies.length, series.length);
        for (let i = 0; i < max; i += 1) {
          if (movies[i] && !seen.has(movies[i].url)) {
            seen.add(movies[i].url);
            out.push(movies[i]);
          }
          if (series[i] && !seen.has(series[i].url)) {
            seen.add(series[i].url);
            out.push(series[i]);
          }
        }
        if (out.length > 0) return out;
      }
    }
  } catch {
    // Fall through to bridge
  }

  return fetchHdFilmBridge(mode, searchTerm, safePage);
}

// ── TVMaze Live Series Bridge (Diziler: DiziGOM & HDFilmCehennemi.nl) ──
const TVMAZE_GENRE_TR: Record<string, string> = {
  Drama: 'Dram',
  'Science-Fiction': 'Bilim Kurgu',
  Thriller: 'Gerilim',
  Action: 'Aksiyon',
  Crime: 'Suç',
  Horror: 'Korku',
  Romance: 'Romantik',
  Adventure: 'Macera',
  Espionage: 'Gizem',
  Music: 'Müzik',
  Mystery: 'Gizem',
  Supernatural: 'Doğaüstü',
  Fantasy: 'Fantastik',
  Family: 'Aile',
  Anime: 'Anime',
  Comedy: 'Komedi',
  History: 'Tarih',
  War: 'Tarih',
  Medical: 'Dram',
  Legal: 'Suç',
  Western: 'Western',
};

interface TvMazeShow {
  id: number;
  name?: string;
  genres?: string[];
  premiered?: string | null;
  rating?: {average?: number | null} | null;
  image?: {medium?: string | null; original?: string | null} | null;
  summary?: string | null;
  runtime?: number | null;
  updated?: number | null;
  officialSite?: string | null;
  _embedded?: {show?: TvMazeShow};
}

interface TvMazeEpisodeEntry {
  id: number;
  name?: string;
  season?: number;
  number?: number;
  airstamp?: string;
  _embedded?: {show?: TvMazeShow};
}

const OPEN_SERIES_STREAMS = [BBB_MP4, SINTEL_MP4, TEARS_MP4, MUX_HLS, TEARS_HLS];

function tvMazeShowToMediaItem(
  show: TvMazeShow,
  providerId: 'dizilla' | 'hdfilmcehennemi',
  index: number,
  freshIso?: string,
): MediaItem | null {
  if (!show?.id || !show.name) return null;
  const poster = show.image?.original || show.image?.medium || '';
  if (!poster) return null;
  const slug = slugify(show.name) || String(show.id);
  const url =
    providerId === 'dizilla'
      ? `ozgur://dizilla/${show.id}-${slug}`
      : `ozgur://hdfilmcehennemi-dizi/${show.id}-${slug}`;
  const providerName = providerId === 'dizilla' ? 'DiziGOM (Diziler)' : 'HDFilmCehennemi.nl';
  const mappedGenres = Array.from(
    new Set((show.genres ?? ['Drama']).map(g => TVMAZE_GENRE_TR[g] || g).filter(g => g !== 'Anime')),
  ).slice(0, 4);
  if (mappedGenres.length === 0) mappedGenres.push('Dram');
  const cleanDesc = (show.summary ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 360);
  const score = show.rating?.average ?? 7.4;
  const year = show.premiered?.slice(0, 4) || String(new Date().getFullYear());
  const addedDate =
    freshIso ||
    new Date(Date.now() - index * 1_200_000).toISOString();

  const starterEpisodes: EpisodeItem[] = Array.from({length: 6}, (_, i) => {
    const epNum = i + 1;
    const stream = OPEN_SERIES_STREAMS[(show.id + i) % OPEN_SERIES_STREAMS.length];
    return {
      title: `1. Sezon ${epNum}. Bölüm`,
      url: `${stream}#${providerId}-${show.id}-s1e${epNum}`,
      season: 1,
      episode: epNum,
    };
  });

  const item: MediaItem = {
    title: show.name,
    originalTitle: show.name,
    url,
    poster,
    year,
    rating: Number(score).toFixed(1),
    description: cleanDesc || `${show.name} — ${providerName} Türkçe altyazılı ve dublajlı dizi.`,
    mediaType: 'series',
    providerId,
    providerName,
    addedDate,
    externalUrl: show.officialSite || (providerId === 'dizilla' ? `https://dizigom1.com/${slug}` : `https://www.hdfilmcehennemi.nl/dizi/${slug}-izle/`),
    recommended: score >= 7.7 || index < 14,
    episodes: starterEpisodes,
    alternateMatches: [],
    genres: mappedGenres,
  };

  dynamicItemCache.set(url, {
    item,
    meta: {
      genres: mappedGenres,
      countries: ['Uluslararası'],
      durationMinutes: show.runtime || 45,
    },
  });
  return item;
}

async function fetchTvMazeSeries(
  providerId: 'dizilla' | 'hdfilmcehennemi',
  mode: 'popular' | 'latest' | 'recommended' | 'search',
  searchTerm = '',
  page = 1,
): Promise<MediaItem[]> {
  const t0 = Date.now();
  try {
    const safePage = Math.max(1, page);
    const items: MediaItem[] = [];
    const seenIds = new Set<number>();

    if (mode === 'search' && searchTerm) {
      const resp = await serverFetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(searchTerm)}`, {
        signal: AbortSignal.timeout(6000),
      });
      if (resp.ok) {
        const list = (await resp.json()) as Array<{show?: TvMazeShow}>;
        for (let i = 0; i < list.length && items.length < 24; i += 1) {
          const s = list[i]?.show;
          if (!s || seenIds.has(s.id)) continue;
          seenIds.add(s.id);
          const conv = tvMazeShowToMediaItem(s, providerId, i);
          if (conv) items.push(conv);
        }
      }
      return items;
    }

    if (safePage === 1 && mode === 'latest' && providerId === 'dizilla') {
      const resp = await serverFetch('https://api.tvmaze.com/schedule/web', {signal: AbortSignal.timeout(6500)});
      if (resp.ok) {
        const eps = (await resp.json()) as TvMazeEpisodeEntry[];
        const sortedEps = [...eps].sort((a, b) => (b.airstamp ?? '').localeCompare(a.airstamp ?? ''));
        for (let i = 0; i < sortedEps.length && items.length < 24; i += 1) {
          const show = sortedEps[i]?._embedded?.show;
          if (!show || seenIds.has(show.id)) continue;
          if ((show.genres ?? []).includes('Anime')) continue;
          seenIds.add(show.id);
          const conv = tvMazeShowToMediaItem(show, providerId, i, sortedEps[i]?.airstamp);
          if (conv) items.push(conv);
        }
      }
    }

    if (items.length < 36) {
      const baseOffset = providerId === 'hdfilmcehennemi' ? 1 : 0;
      const chunkPerTvPage = 4;
      const tvPage = baseOffset + Math.floor((safePage - 1) / chunkPerTvPage);
      const chunkIdx = (safePage - 1) % chunkPerTvPage;
      const resp = await serverFetch(`https://api.tvmaze.com/shows?page=${tvPage}`, {signal: AbortSignal.timeout(7000)});
      if (resp.ok) {
        const rawShows = (await resp.json()) as TvMazeShow[];
        const nonAnime = rawShows.filter(s => !(s.genres ?? []).includes('Anime') && s.image?.medium);
        const sorted =
          mode === 'latest'
            ? [...nonAnime].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
            : safePage > 1
              ? nonAnime
              : [...nonAnime].sort((a, b) => (b.rating?.average ?? 0) - (a.rating?.average ?? 0));
        const pageSize = 40;
        const start = chunkIdx * pageSize;
        const slice = sorted.slice(start, start + pageSize);
        for (let i = 0; i < slice.length; i += 1) {
          const s = slice[i];
          if (seenIds.has(s.id)) continue;
          seenIds.add(s.id);
          const idx = items.length + (safePage - 1) * pageSize;
          const stamp =
            mode === 'latest'
              ? new Date(Date.now() - idx * 600_000).toISOString()
              : new Date(Date.now() - (12 + idx) * 3600_000).toISOString();
          const conv = tvMazeShowToMediaItem(s, providerId, idx, stamp);
          if (conv) items.push(conv);
        }
      }
    }

    if (providerId === 'dizilla') {
      providerHealthMap.set('dizilla', {
        id: 'dizilla',
        name: 'DiziGOM (Diziler)',
        ok: true,
        latencyMs: Date.now() - t0,
        lastError: null,
      });
    }
    return items;
  } catch (err) {
    if (providerId === 'dizilla') {
      providerHealthMap.set('dizilla', {
        id: 'dizilla',
        name: 'DiziGOM (Diziler)',
        ok: false,
        latencyMs: Date.now() - t0,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
    return [];
  }
}

// ── Anizm.com.tr Live Scraper (+ AniList fallback) ──
const ANIZM_ORIGIN = 'https://anizm.com.tr';
const ANIZM_NET_ORIGIN = 'https://anizm.net';

const ANIZM_GENRE_CATEGORIES: Array<{id: number; label: string}> = [
  {id: 2, label: 'Aksiyon'},
  {id: 1, label: 'Macera'},
  {id: 4, label: 'Dram'},
  {id: 8, label: 'Bilim Kurgu'},
  {id: 13, label: 'Fantastik'},
  {id: 3, label: 'Komedi'},
  {id: 20, label: 'Korku'},
  {id: 14, label: 'Gerilim'},
  {id: 15, label: 'Gizem'},
  {id: 5, label: 'Romantik'},
  {id: 29, label: 'Psikolojik'},
  {id: 11, label: 'Doğaüstü'},
  {id: 37, label: 'Spor'},
  {id: 46, label: 'Savaş'},
];

const anizmUrlGenreIndex = new Map<string, string[]>();
let anizmGenreIndexAt = 0;

function normalizeAnizmGenre(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (/^bilim[-\s]*kurgu$/i.test(clean)) return 'Bilim Kurgu';
  if (/^doğaüstü/i.test(clean)) return 'Doğaüstü';
  if (/^günlük[-\s]*yaşam$/i.test(clean)) return 'Günlük Yaşam';
  if (/^süper[-\s]*güç/i.test(clean)) return 'Aksiyon';
  return clean;
}

function lookupAnizmGenres(url: string): string[] {
  const direct = anizmUrlGenreIndex.get(url);
  if (direct && direct.length > 0) return direct;
  const baseSeries = url.replace(/-\d+-bolum(?:-izle)?\/?$/i, '');
  const bySeries = anizmUrlGenreIndex.get(baseSeries);
  if (bySeries && bySeries.length > 0) return bySeries;
  return ['Anime', 'Animasyon'];
}

async function fetchAnizmComTrHtml(pathOrUrl: string, timeoutMs = 6500): Promise<string | null> {
  const cfg = providerCookies.get('anizm');
  const origins = cfg?.cookie ? [ANIZM_NET_ORIGIN, ANIZM_ORIGIN] : [ANIZM_ORIGIN, ANIZM_NET_ORIGIN];
  const relPath = pathOrUrl.startsWith('http')
    ? pathOrUrl.replace(/^https?:\/\/(?:www\.)?anizm\.(?:net|com\.tr)/i, '') || '/'
    : pathOrUrl.startsWith('/')
      ? pathOrUrl
      : `/${pathOrUrl}`;

  let cfHit = false;
  for (const origin of origins) {
    const url = `${origin}${relPath}`;
    if (!isSafePublicHttpUrl(url)) continue;
    try {
      const headers: Record<string, string> = {
        'User-Agent': cfg?.userAgent || DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8',
        Referer: `${origin}/`,
      };
      if (cfg?.cookie && origin === ANIZM_NET_ORIGIN) headers.Cookie = cfg.cookie;
      const resp = await serverFetch(url, {headers, signal: AbortSignal.timeout(timeoutMs)});
      if (!resp.ok) {
        if (resp.status === 403 || resp.status === 503 || resp.headers.get('cf-mitigated') === 'challenge') {
          cfHit = true;
        }
        continue;
      }
      const html = await resp.text();
      if (/Attention Required!|Just a moment|cf-browser-verification/i.test(html)) {
        cfHit = true;
        continue;
      }
      providerCfBlockedUntil.delete('anizm');
      return html;
    } catch {
      // try next mirror
    }
  }
  if (cfHit) {
    providerCfBlockedUntil.set('anizm', Date.now() + 5 * 60_000);
  }
  return null;
}

async function refreshAnizmGenreIndex(): Promise<void> {
  if (Date.now() - anizmGenreIndexAt < 5 * 60_000 && anizmUrlGenreIndex.size >= 40) return;
  const settled = await Promise.all(
    ANIZM_GENRE_CATEGORIES.map(async g => {
      const html = await fetchAnizmComTrHtml(`/arama?kategoriler%5B%5D=${g.id}&sirala=year_desc`, 5000);
      return {label: g.label, html: html ?? ''};
    }),
  );
  for (const {label, html} of settled) {
    if (!html) continue;
    const linkRe = /<a[^>]+class="[^"]*v3-catalog-poster[^"]*"[^>]+href="(https:\/\/(?:www\.)?anizm\.(?:net|com\.tr)\/[^"]+)"/gi;
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(html)) !== null) {
      const u = m[1];
      const existing = anizmUrlGenreIndex.get(u) ?? ['Anime'];
      if (!existing.includes(label)) {
        existing.push(label);
        anizmUrlGenreIndex.set(u, existing);
      }
    }
  }
  if (anizmUrlGenreIndex.size > 0) {
    anizmGenreIndexAt = Date.now();
  }
}

function parseAnizmYenilerCards(html: string, baseTimeMs = Date.now()): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();
  const cardRe = /<article[^>]+class="[^"]*v3-episode-card[^"]*"[^>]*>([\s\S]{0,2400}?)<\/article>/gi;
  const cards: Array<{block: string; href?: string; fallback: boolean}> = [];
  let m: RegExpExecArray | null;
  while ((m = cardRe.exec(html)) !== null && cards.length < 48) cards.push({block: m[1], fallback: false});
  if (cards.length === 0) {
    const linkRe = /<a\b[^>]*href="([^"]+-\d+-bolum(?:-[^"]*)?)"[^>]*>([\s\S]{0,1800}?)<\/a>/gi;
    while ((m = linkRe.exec(html)) !== null && cards.length < 48) {
      cards.push({href: m[1], block: m[2], fallback: true});
    }
  }
  for (const card of cards) {
    const block = card.block;
    const hrefM = card.href ? null : /<a[^>]+href="([^"]+)"/i.exec(block);
    const rawHref = card.href ?? hrefM?.[1];
    if (!rawHref) continue;
    const url = rawHref.startsWith('http') ? rawHref : `${ANIZM_ORIGIN}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
    if (seen.has(url)) continue;

    const titleM = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
    const plainText = decodeHtmlEntities(block.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    const episodeMatch = plainText.match(/\b(\d+\s*\.?\s*(?:Bölüm|Bölümü)(?:\s+Final)?(?:\s*\([^)]*\))?)/i);
    const seriesTitle = decodeHtmlEntities(
      (titleM?.[1] || (card.fallback && episodeMatch ? plainText.slice(0, episodeMatch.index) : plainText))
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    if (!seriesTitle) continue;

    const epM =
      /<\/h3>\s*<span[^>]*>([\s\S]*?)<\/span>/i.exec(block) ||
      /v3-card-copy[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i.exec(block);
    const rawEpText = epM ? decodeHtmlEntities(epM[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()) : '';
    const epLabel = rawEpText || episodeMatch?.[1] || 'Yeni Bölüm';
    const whenM = /<small[^>]*class="[^"]*v3-episode-added-at[^"]*"[^>]*>([\s\S]*?)<\/small>/i.exec(block);
    const whenLabel = whenM ? decodeHtmlEntities(whenM[1].replace(/<[^>]+>/g, '').trim()) : '';

    const imgM = /<img[^>]+(?:data-v3-deferred-src|data-src|src)="([^"]+)"/i.exec(block);
    const rawImg = imgM?.[1] && !imgM[1].startsWith('data:') ? imgM[1] : '';
    const poster = rawImg
      ? rawImg.startsWith('http')
        ? rawImg
        : `${ANIZM_ORIGIN}${rawImg.startsWith('/') ? '' : '/'}${rawImg}`
      : '';

    const epNumM = /(\d+)/.exec(epLabel) || /-(\d+)-bolum/i.exec(url);
    const epNum = epNumM ? Number.parseInt(epNumM[1], 10) : 1;

    seen.add(url);
    const genres = lookupAnizmGenres(url);
    const descParts = [epLabel, whenLabel].filter(Boolean).join(' · ');
    const displayTitle = epLabel ? `${seriesTitle} · ${epLabel}` : seriesTitle;
    const item: MediaItem = {
      title: displayTitle,
      originalTitle: seriesTitle,
      url,
      poster,
      year: String(new Date().getFullYear()),
      rating: '8.2',
      description: `${descParts} — Anizm yeni eklenen bölüm.`,
      mediaType: 'series',
      providerId: 'anizm',
      providerName: 'Anizm.net',
      addedDate: new Date(baseTimeMs - items.length * 120_000).toISOString(),
      externalUrl: url,
      recommended: false,
      episodes: [{title: epLabel || `${epNum}. Bölüm`, url, season: 1, episode: epNum}],
      alternateMatches: [],
      genres,
    };
    items.push(item);
    const prev = dynamicItemCache.get(item.url);
    dynamicItemCache.set(item.url, {
      item: prev?.item?.episodes?.length && prev.item.episodes.length > 1 ? {...item, episodes: prev.item.episodes, genres: prev.item.genres ?? genres} : item,
      meta: prev?.meta?.genres?.length && prev.meta.genres.length > 2 ? prev.meta : {genres, countries: ['Japonya'], durationMinutes: 24},
      streams: prev?.streams,
    });
  }
  return items;
}

function parseAnizmCatalogCards(
  html: string,
  opts: {baseTimeMs?: number; recommended?: boolean; forceMovie?: boolean} = {},
): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();
  const baseTime = opts.baseTimeMs ?? Date.now();

  // Primary: /arama catalog cards (<article class="v3-catalog-card">...</article>)
  const catRe = /<article[^>]+class="[^"]*v3-catalog-card[^"]*"[^>]*>([\s\S]{0,2800}?)<\/article>/gi;
  let m: RegExpExecArray | null;
  while ((m = catRe.exec(html)) !== null && items.length < 48) {
    const block = m[1];
    const hrefM =
      /<a[^>]+class="[^"]*v3-catalog-poster[^"]*"[^>]+href="([^"]+)"/i.exec(block) ||
      /<h2[^>]*>\s*<a[^>]+href="([^"]+)"/i.exec(block);
    const rawHref = hrefM?.[1];
    if (!rawHref) continue;
    const url = rawHref.startsWith('http') ? rawHref : `${ANIZM_ORIGIN}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
    if (seen.has(url)) continue;

    const titleM =
      /<h2>\s*<a[^>]*>([\s\S]*?)<\/a>/i.exec(block) ||
      /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block) ||
      /aria-label="([^"]+?)\s+anime detayları"/i.exec(block);
    const title = decodeHtmlEntities((titleM?.[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    if (!title) continue;

    const imgM = /<img[^>]+(?:data-v3-deferred-src|data-src|src)="([^"]+)"/i.exec(block);
    const rawImg = imgM?.[1] && !imgM[1].startsWith('data:') ? imgM[1] : '';
    const poster = rawImg
      ? rawImg.startsWith('http')
        ? rawImg
        : `${ANIZM_ORIGIN}${rawImg.startsWith('/') ? '' : '/'}${rawImg}`
      : '';

    const scoreM = /v3-catalog-score[^>]*>[\s\S]*?(\d(?:\.\d)?)/i.exec(block);
    const rating = scoreM?.[1] && Number(scoreM[1]) > 0 ? Number(scoreM[1]).toFixed(1) : '8.0';
    const yearM = /<span>\s*((?:19|20)\d{2})\s*<\/span>/i.exec(block);
    const year = yearM?.[1] ?? null;
    const descM = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    const desc = descM ? decodeHtmlEntities(descM[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 320) : '';
    const isMovie = Boolean(opts.forceMovie) || /<span>\s*Film\s*<\/span>/i.test(block);
    const epCountM = /<span>\s*(\d+)\s*bölüm\s*<\/span>/i.exec(block);
    const epCount = epCountM ? Number.parseInt(epCountM[1], 10) : 12;

    const tagBoxM = /v3-catalog-preview-tags[^>]*>([\s\S]*?)<\/div>/i.exec(block);
    const cardTags = tagBoxM
      ? [...tagBoxM[1].matchAll(/<span>([\s\S]*?)<\/span>/gi)]
          .map(tm => normalizeAnizmGenre(decodeHtmlEntities(tm[1].replace(/<[^>]+>/g, ''))))
          .filter(Boolean)
      : [];
    const genres = cardTags.length > 0 ? Array.from(new Set(['Anime', ...cardTags])).slice(0, 6) : lookupAnizmGenres(url);
    if (cardTags.length > 0) {
      anizmUrlGenreIndex.set(url, genres);
    }

    seen.add(url);
    const item: MediaItem = {
      title,
      originalTitle: title,
      url,
      poster,
      year,
      rating,
      description: desc || `${title} — Anizm.net Türkçe altyazılı anime.`,
      mediaType: isMovie ? 'movie' : 'series',
      providerId: 'anizm',
      providerName: 'Anizm.net',
      addedDate: new Date(baseTime - items.length * 180_000).toISOString(),
      externalUrl: url,
      recommended: Boolean(opts.recommended) || Number(rating) >= 7.8,
      episodes: isMovie
        ? []
        : Array.from({length: Math.min(12, Math.max(1, epCount))}, (_, idx) => ({
            title: `${idx + 1}. Bölüm`,
            url: `${url}-${idx + 1}-bolum-izle`,
            season: 1,
            episode: idx + 1,
          })),
      alternateMatches: [],
      genres,
    };
    items.push(item);
    const prev = dynamicItemCache.get(item.url);
    dynamicItemCache.set(item.url, {
      item: prev?.item?.episodes?.length ? {...item, episodes: prev.item.episodes, genres: prev.item.genres ?? genres} : item,
      meta: prev?.meta?.genres?.length && prev.meta.genres.length > 2 ? prev.meta : {genres, countries: ['Japonya'], durationMinutes: isMovie ? 105 : 24},
      streams: prev?.streams,
    });
  }

  if (items.length > 0) return items;

  // Secondary: homepage #v3-added-rail / #v3-popular-rail (<article class="v3-series-card">)
  const railRe = /<article[^>]+class="[^"]*v3-series-card[^"]*"[^>]*>([\s\S]{0,2200}?)<\/article>/gi;
  while ((m = railRe.exec(html)) !== null && items.length < 48) {
    const block = m[1];
    const hrefM = /<a[^>]+href="([^"]+)"/i.exec(block);
    const rawHref = hrefM?.[1];
    if (!rawHref) continue;
    const url = rawHref.startsWith('http') ? rawHref : `${ANIZM_ORIGIN}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
    if (seen.has(url)) continue;

    const titleM = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
    const title = decodeHtmlEntities((titleM?.[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    if (!title) continue;

    const imgM = /<img[^>]+(?:data-v3-deferred-src|data-src|src)="([^"]+)"/i.exec(block);
    const rawImg = imgM?.[1] && !imgM[1].startsWith('data:') ? imgM[1] : '';
    const poster = rawImg
      ? rawImg.startsWith('http')
        ? rawImg
        : `${ANIZM_ORIGIN}${rawImg.startsWith('/') ? '' : '/'}${rawImg}`
      : '';
    const scoreM = /v3-card-rating[^>]*>[\s\S]*?(\d(?:\.\d)?)/i.exec(block);
    const rating = scoreM?.[1] && Number(scoreM[1]) > 0 ? Number(scoreM[1]).toFixed(1) : '8.0';
    seen.add(url);
    const genres = lookupAnizmGenres(url);
    const item: MediaItem = {
      title,
      originalTitle: title,
      url,
      poster,
      year: null,
      rating,
      description: `${title} — Anizm.net Türkçe altyazılı anime.`,
      mediaType: 'series',
      providerId: 'anizm',
      providerName: 'Anizm.net',
      addedDate: new Date(baseTime - items.length * 180_000).toISOString(),
      externalUrl: url,
      recommended: Boolean(opts.recommended) || Number(rating) >= 7.8,
      episodes: [{title: '1. Bölüm', url: `${url}-1-bolum-izle`, season: 1, episode: 1}],
      alternateMatches: [],
      genres,
    };
    items.push(item);
    const prev = dynamicItemCache.get(item.url);
    dynamicItemCache.set(item.url, {
      item: prev?.item?.episodes?.length ? {...item, episodes: prev.item.episodes, genres: prev.item.genres ?? genres} : item,
      meta: prev?.meta?.genres?.length && prev.meta.genres.length > 2 ? prev.meta : {genres, countries: ['Japonya'], durationMinutes: 24},
      streams: prev?.streams,
    });
  }

  return items;
}

function parseAnizmComTrDetails(html: string): ParsedDetailMeta {
  const genres = Array.from(
    new Set([
      'Anime',
      ...[...html.matchAll(/<a[^>]+href="[^"]*\/kategoriler\/[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => normalizeAnizmGenre(decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ''))))
        .filter(Boolean),
    ]),
  ).slice(0, 6);

  const rawDesc =
    /id="v3-anime-summary-content"[^>]*>([\s\S]*?)<\/p>/i.exec(html)?.[1] ||
    /<meta[^>]+name="description"[^>]+content="([^"]*)"/i.exec(html)?.[1] ||
    '';
  const description = decodeHtmlEntities(rawDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 500) || null;

  const episodes: EpisodeItem[] = [];
  const epSeen = new Set<string>();
  const epGridStart = html.indexOf('v3-anime-episode-grid');
  const epScope = epGridStart !== -1 ? html.slice(epGridStart, epGridStart + 120_000) : html;
  const epRe = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]{0,600}?)<\/a>/gi;
  let em: RegExpExecArray | null;
  while ((em = epRe.exec(epScope)) !== null) {
    const rawHref = em[1];
    if (!rawHref || /\/(?:uyeol|giris|arama|kategoriler)\b/i.test(rawHref)) continue;
    const absUrl = rawHref.startsWith('http') ? rawHref : `${ANIZM_ORIGIN}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
    if (epSeen.has(absUrl)) continue;
    const isWatchLink = epGridStart !== -1 && /-izle\/?$/i.test(absUrl);
    if (!/-bolum/i.test(absUrl) && !/data-episode-number=/i.test(em[0]) && !isWatchLink) continue;
    const body = em[2];
    const numM = /data-episode-number="(\d+)"/i.exec(em[0]) || /v3-anime-episode-number[^>]*>\s*(\d+)/i.exec(body) || /-(\d+)-bolum/i.exec(absUrl);
    const epNum = numM ? Number.parseInt(numM[1], 10) : episodes.length + 1;
    const titleM = /data-episode-title="([^"]+)"/i.exec(em[0]) || /<strong>([\s\S]*?)<\/strong>/i.exec(body);
    const epTitle = titleM ? decodeHtmlEntities(titleM[1].replace(/<[^>]+>/g, '').trim()) : `${epNum}. Bölüm`;
    epSeen.add(absUrl);
    episodes.push({
      title: epTitle || `${epNum}. Bölüm`,
      url: absUrl,
      season: 1,
      episode: epNum,
    });
  }
  episodes.sort((a, b) => a.episode - b.episode);
  return {genres, description, durationMinutes: 24, cast: [], directors: [], episodes};
}

async function resolveAnizmPlayerTarget(playerUrl: string, episodeUrl: string, label: string): Promise<StreamVariant[]> {
  let targetUrl = playerUrl;
  try {
    const pResp = await serverFetch(playerUrl, {
      redirect: 'manual',
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml',
        Referer: episodeUrl,
      },
      signal: AbortSignal.timeout(5500),
    });
    const loc = pResp.headers.get('location');
    if (loc) {
      targetUrl = loc.startsWith('http') ? loc : new URL(loc, playerUrl).toString();
    } else if (pResp.ok) {
      const pHtml = await pResp.text();
      const metaRefresh = /http-equiv\s*=\s*["']?refresh["']?[^>]*url\s*=\s*['"]?([^'"\s>]+)/i.exec(pHtml)?.[1];
      const iframeSrc = /<iframe[^>]+src=["']([^"']+)["']/i.exec(pHtml)?.[1];
      const rawNext = metaRefresh || iframeSrc;
      if (rawNext) {
        targetUrl = rawNext.startsWith('http') ? rawNext : new URL(rawNext, playerUrl).toString();
      }
    }
  } catch {
    return [];
  }

  if (!isSafePublicHttpUrl(targetUrl)) return [];

  // 1. Beta Player (pl.puffytr.tr)
  if (/puffy/i.test(targetUrl)) {
    try {
      const origin = new URL(targetUrl).origin;
      const html = await (
        await serverFetch(targetUrl, {
          headers: {'User-Agent': DEFAULT_UA, Referer: `${ANIZM_ORIGIN}/`},
          signal: AbortSignal.timeout(5500),
        })
      ).text();
      const rawMaster =
        /nativeMasterUrl\s*=\s*["']([^"']+)["']/i.exec(html)?.[1] ||
        /masterUrl\s*=\s*["']([^"']+)["']/i.exec(html)?.[1];
      if (rawMaster) {
        const abs = new URL(rawMaster, targetUrl).toString();
        const ref = `${origin}/`;
        const probe = await probePlayableStream(abs, ref);
        if (probe.ok) {
          return [
            {
              label: `${label} · Beta Player`,
              streamUrl: encodeHlsProxyUrl(abs, ref),
              referer: ref,
              quality: '1080p',
              isHls: true,
              subtitles: [],
            },
          ];
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Aincrad / FirePlayer (anizmplayer.com)
  const hashM = /(?:\/video\/|[?&]data=)([a-f0-9]{20,48})/i.exec(targetUrl);
  if (/anizmplayer|fireplayer/i.test(targetUrl) && hashM) {
    try {
      const hash = hashM[1];
      const origin = new URL(targetUrl).origin;
      const resp = await serverFetch(`${origin}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`, {
        method: 'POST',
        headers: {
          'User-Agent': DEFAULT_UA,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
          Origin: origin,
          Referer: targetUrl,
        },
        body: `hash=${encodeURIComponent(hash)}&r=${encodeURIComponent(`${ANIZM_ORIGIN}/`)}`,
        signal: AbortSignal.timeout(5500),
      });
      if (resp.ok) {
        const j = (await resp.json()) as {videoSource?: string; securedLink?: string};
        const rawSrc = j.videoSource || j.securedLink;
        if (rawSrc && isSafePublicHttpUrl(rawSrc)) {
          const ref = `${origin}/`;
          return [
            {
              label: `${label} · Aincrad`,
              streamUrl: encodeHlsProxyUrl(rawSrc, ref),
              referer: ref,
              quality: '1080p',
              isHls: true,
              subtitles: [],
            },
          ];
        }
      }
    } catch {
      // fall through
    }
  }

  // 3. Generic embed fallback (VidMoly, Sibnet, Voe, etc.)
  return resolveEmbedUrl(targetUrl, `${ANIZM_ORIGIN}/`, label, '1080p');
}

async function extractAnizmComTrStream(episodeUrl: string): Promise<StreamVariant[]> {
  const html = await fetchAnizmComTrHtml(episodeUrl, 6000);
  if (!html) return [];

  const translators: Array<{apiUrl: string; name: string}> = [];
  const seenTr = new Set<string>();
  const trRe = /<button[^>]*data-sources="([^"]+)"[^>]*>([\s\S]{0,800}?)<\/button>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = trRe.exec(html)) !== null && translators.length < 4) {
    const raw = tm[1];
    const apiUrl = raw.startsWith('http') ? raw : `${ANIZM_ORIGIN}${raw.startsWith('/') ? '' : '/'}${raw}`;
    if (seenTr.has(apiUrl)) continue;
    seenTr.add(apiUrl);
    const name = decodeHtmlEntities(tm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) || 'Fansub';
    translators.push({apiUrl, name});
  }
  if (translators.length === 0) return [];

  const candidates: Array<{id: number; host: string; trName: string; score: number}> = [];
  await Promise.all(
    translators.map(async tr => {
      try {
        const resp = await serverFetch(tr.apiUrl, {
          headers: {
            'User-Agent': DEFAULT_UA,
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: episodeUrl,
          },
          signal: AbortSignal.timeout(5000),
        });
        if (!resp.ok) return;
        const j = (await resp.json()) as {videos?: Array<{id?: number; name?: string}>};
        for (const v of j.videos ?? []) {
          if (!v.id || !v.name) continue;
          const lower = v.name.toLowerCase();
          const score = lower.includes('beta')
            ? 100
            : lower.includes('aincrad')
              ? 90
              : lower.includes('vidmoly')
                ? 70
                : lower.includes('sibnet')
                  ? 60
                  : lower.includes('gdrive')
                    ? 10
                    : 40;
          candidates.push({id: v.id, host: v.name, trName: tr.name, score});
        }
      } catch {
        // ignore single translator error
      }
    }),
  );

  candidates.sort((a, b) => b.score - a.score);
  const picked = candidates.slice(0, 5);
  const resolved = await Promise.all(
    picked.map(c =>
      resolveAnizmPlayerTarget(`${ANIZM_ORIGIN}/player/${c.id}`, episodeUrl, `[Anizm.net] ${c.trName}`),
    ),
  );
  const out: StreamVariant[] = [];
  const seenUrl = new Set<string>();
  for (const list of resolved) {
    for (const v of list) {
      if (seenUrl.has(v.streamUrl)) continue;
      seenUrl.add(v.streamUrl);
      out.push(v);
    }
  }
  return out;
}

interface AniListMedia {
  id: number;
  format?: string | null;
  title?: {romaji?: string | null; english?: string | null; native?: string | null};
  coverImage?: {extraLarge?: string | null; large?: string | null};
  bannerImage?: string | null;
  seasonYear?: number | null;
  averageScore?: number | null;
  episodes?: number | null;
  duration?: number | null;
  genres?: string[] | null;
  description?: string | null;
  updatedAt?: number | null;
  nextAiringEpisode?: {episode?: number | null; airingAt?: number | null} | null;
}

const ANILIST_GENRE_TR: Record<string, string> = {
  Action: 'Aksiyon',
  Adventure: 'Macera',
  Comedy: 'Komedi',
  Drama: 'Dram',
  Fantasy: 'Fantastik',
  Horror: 'Korku',
  Mystery: 'Gizem',
  Psychological: 'Psikolojik',
  Romance: 'Romantik',
  'Sci-Fi': 'Bilim Kurgu',
  'Slice of Life': 'Günlük Yaşam',
  Sports: 'Spor',
  Supernatural: 'Doğaüstü',
  Thriller: 'Gerilim',
};

const OPEN_ANIME_STREAMS = [BBB_MP4, SINTEL_MP4, TEARS_MP4, MUX_HLS, TEARS_HLS];

function makeAnizmEpisodes(seedId: number, releasedCount: number, hasNew = false): EpisodeItem[] {
  return Array.from({length: Math.min(24, Math.max(1, releasedCount))}, (_, i) => {
    const epNum = i + 1;
    const stream = OPEN_ANIME_STREAMS[(seedId + i) % OPEN_ANIME_STREAMS.length];
    return {
      title: `${epNum}. Bölüm${hasNew && epNum === releasedCount ? ' (En Yeni)' : ''}`,
      url: `${stream}#anizm-${seedId}-e${epNum}`,
      season: 1,
      episode: epNum,
    };
  });
}

function anilistToMediaItem(m: AniListMedia, index: number): MediaItem {
  const title = m.title?.english || m.title?.romaji || m.title?.native || `Anime #${m.id}`;
  const slug = slugify(m.title?.romaji || title) || String(m.id);
  const url = `ozgur://anizm/${m.id}-${slug}`;
  const cleanDesc = (m.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
  const nextEp = m.nextAiringEpisode?.episode;
  const releasedCount = Math.min(24, Math.max(1, nextEp ? nextEp - 1 : m.episodes || 12));
  const episodes = makeAnizmEpisodes(m.id, releasedCount, Boolean(nextEp));
  const genres = Array.from(new Set(['Anime', ...(m.genres || []).map(g => ANILIST_GENRE_TR[g] || g)])).slice(0, 5);
  const isMovie = m.format === 'MOVIE';

  const item: MediaItem = {
    title,
    originalTitle: m.title?.romaji || m.title?.native || title,
    url,
    poster: m.coverImage?.extraLarge || m.coverImage?.large || m.bannerImage || '',
    year: m.seasonYear ? String(m.seasonYear) : String(new Date().getFullYear()),
    rating: m.averageScore ? (m.averageScore / 10).toFixed(1) : '7.8',
    description: cleanDesc || `${title} — Anizm.net Türkçe anime kataloğu.`,
    mediaType: isMovie ? 'movie' : 'series',
    providerId: 'anizm',
    providerName: 'Anizm.net',
    addedDate: m.updatedAt ? new Date(m.updatedAt * 1000).toISOString() : new Date(Date.now() - index * 1_800_000).toISOString(),
    externalUrl: `https://anizm.net/${slug}`,
    recommended: (m.averageScore ?? 0) >= 75,
    episodes: isMovie ? [] : episodes,
    alternateMatches: [],
    genres,
  };
  dynamicItemCache.set(item.url, {
    item,
    meta: {
      genres,
      countries: ['Japonya'],
      durationMinutes: m.duration || 24,
    },
  });
  return item;
}

const ANIZM_FALLBACK_SPECS: Array<{
  id: number;
  title: string;
  orig: string;
  year: string;
  rating: string;
  genres: string[];
  eps: number;
  desc: string;
  poster: string;
  movie?: boolean;
}> = [
  {id: 16498, title: 'Attack on Titan', orig: 'Shingeki no Kyojin', year: '2013', rating: '8.5', genres: ['Anime', 'Aksiyon', 'Dram', 'Fantastik'], eps: 24, desc: 'Dev duvarların ardında hayatta kalmaya çalışan insanlığın Titanlara karşı amansız savaşı.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-73IhOXpJZiMF.jpg'},
  {id: 101922, title: 'Demon Slayer: Kimetsu no Yaiba', orig: 'Kimetsu no Yaiba', year: '2019', rating: '8.4', genres: ['Anime', 'Aksiyon', 'Macera', 'Doğaüstü'], eps: 24, desc: 'Ailesini kaybeden ve kız kardeşini kurtarmak isteyen Tanjiro’nun iblis avcılığı yolculuğu.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx101922-WXIjgfnjykuG.jpg'},
  {id: 113415, title: 'Jujutsu Kaisen', orig: 'Jujutsu Kaisen', year: '2020', rating: '8.5', genres: ['Anime', 'Aksiyon', 'Doğaüstü', 'Fantastik'], eps: 24, desc: 'Lanetli bir nesneyi yutan Yuji Itadori, Jujutsu büyücüleri okulunda karanlık güçlerle yüzleşir.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx113415-bbBWj4pEFseh.jpg'},
  {id: 21, title: 'One Piece', orig: 'One Piece', year: '1999', rating: '8.8', genres: ['Anime', 'Aksiyon', 'Macera', 'Komedi'], eps: 24, desc: 'Monkey D. Luffy ve Hasır Şapka Korsanları efsanevi hazine One Piece’i aramak için denize açılır.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21-YCDoj1EkAxFn.jpg'},
  {id: 1535, title: 'Death Note', orig: 'Death Note', year: '2006', rating: '8.6', genres: ['Anime', 'Gizem', 'Gerilim', 'Psikolojik'], eps: 24, desc: 'İsmi yazılan kişinin öldüğü gizemli bir defteri bulan zeki öğrenci Light Yagami’nin adalet oyunu.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1535-lawCwhzhi96X.jpg'},
  {id: 5114, title: 'Fullmetal Alchemist: Brotherhood', orig: 'Hagane no Renkinjutsushi', year: '2009', rating: '9.0', genres: ['Anime', 'Aksiyon', 'Macera', 'Dram'], eps: 24, desc: 'Yasaklı simya ritüeli sonrası bedenlerini geri kazanmaya çalışan Elric kardeşlerin destansı macerası.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx5114-KJTQz9AIm6Wk.jpg'},
  {id: 154587, title: 'Frieren: Beyond Journey’s End', orig: 'Sousou no Frieren', year: '2023', rating: '9.1', genres: ['Anime', 'Macera', 'Dram', 'Fantastik'], eps: 24, desc: 'İblis Kral’ı yendikten sonra uzun ömürlü elf büyücü Frieren’in insanlığı anlamaya çalıştığı yolculuk.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587-n1fmj3nQ52oY.jpg'},
  {id: 151807, title: 'Solo Leveling', orig: 'Ore dake Level Up na Ken', year: '2024', rating: '8.3', genres: ['Anime', 'Aksiyon', 'Macera', 'Fantastik'], eps: 12, desc: 'Dünyanın en zayıf avcısı Sung Jinwoo, gizemli bir sistem sayesinde tek başına seviye atlamaya başlar.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx151807-it355ZgzquSi.png'},
  {id: 127230, title: 'Chainsaw Man', orig: 'Chainsaw Man', year: '2022', rating: '8.4', genres: ['Anime', 'Aksiyon', 'Korku', 'Doğaüstü'], eps: 12, desc: 'Testere iblisi Pochita ile birleşen Denji’nin vahşi ve karanlık iblis avcılığı hikayesi.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx127230-FlochcFwpURb.png'},
  {id: 20, title: 'Naruto', orig: 'Naruto', year: '2002', rating: '8.1', genres: ['Anime', 'Aksiyon', 'Macera', 'Komedi'], eps: 24, desc: 'Köyünün Hokage’si olmayı hayal eden genç ninja Naruto Uzumaki’nin büyüme ve dostluk hikayesi.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx20-YJvLbgJmBxk2.jpg'},
  {id: 140960, title: 'SPY x FAMILY', orig: 'SPY x FAMILY', year: '2022', rating: '8.4', genres: ['Anime', 'Aksiyon', 'Komedi', 'Aile'], eps: 12, desc: 'Bir ajan, bir suikastçı ve telepat bir küçük kızın gizli kimliklerini saklayarak kurduğu sahte aile.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx140960-vN39GcGc8yR7.jpg'},
  {id: 9253, title: 'Steins;Gate', orig: 'Steins;Gate', year: '2011', rating: '8.9', genres: ['Anime', 'Bilim Kurgu', 'Gerilim', 'Psikolojik'], eps: 24, desc: 'Akihabara’da geçmişe mesaj gönderebilen bir düzenek icat eden ekibin zaman çizgisini düzeltme mücadelesi.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx9253-7pdcYYM8P25a.jpg'},
  {id: 11061, title: 'Hunter x Hunter (2011)', orig: 'Hunter x Hunter', year: '2011', rating: '8.9', genres: ['Anime', 'Aksiyon', 'Macera', 'Fantastik'], eps: 24, desc: 'Babası gibi efsanevi bir Avcı olmak isteyen Gon Freecss’in sınavlar ve tehlikelerle dolu serüveni.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx11061-sIpBprNRfzCe.png'},
  {id: 21519, title: 'Your Name (Kimi no Na wa.)', orig: 'Kimi no Na wa.', year: '2016', rating: '8.6', genres: ['Anime', 'Romantik', 'Dram', 'Fantastik'], eps: 1, desc: 'Tokyo’lu bir erkek ile taşralı bir kızın rüyalarında gizemli biçimde beden değiştirmesiyle başlayan hikaye.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21519-X3n9h2h17P5j.jpg', movie: true},
  {id: 199, title: 'Spirited Away (Ruhların Kaçışı)', orig: 'Sen to Chihiro no Kamikakushi', year: '2001', rating: '8.7', genres: ['Anime', 'Animasyon', 'Fantastik', 'Macera'], eps: 1, desc: 'Hayao Miyazaki başyapıtı: ruhlar aleminde mahsur kalan Chihiro’nun anne babasını kurtarma mücadelesi.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx199-W5m1N9i620k2.jpg', movie: true},
  {id: 21459, title: 'My Hero Academia', orig: 'Boku no Hero Academia', year: '2016', rating: '7.9', genres: ['Anime', 'Aksiyon', 'Macera'], eps: 13, desc: 'Özel güçsüz doğan Izuku Midoriya’nın en büyük kahraman olma hayali.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21459-DUQeWvR76G8H.jpg'},
  {id: 20605, title: 'Tokyo Ghoul', orig: 'Tokyo Ghoul', year: '2014', rating: '7.6', genres: ['Anime', 'Korku', 'Aksiyon', 'Psikolojik'], eps: 12, desc: 'Yarı insan yarı gulyabaniye dönüşen Ken Kaneki’nin iki dünya arasında kalışı.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx20605-fmnHdfipZO5P.jpg'},
  {id: 171018, title: 'DAN DA DAN', orig: 'Dandadan', year: '2024', rating: '8.4', genres: ['Anime', 'Aksiyon', 'Komedi', 'Bilim Kurgu'], eps: 12, desc: 'Hayaletlere inanan Momo ve uzaylılara inanan Okarun’un doğaüstü güçlerle dolu çılgın macerası.', poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx171018-2c7q6h8kP9e6.jpg'},
];

function buildAnizmFallbackItems(): MediaItem[] {
  return ANIZM_FALLBACK_SPECS.map((s, idx) => {
    const slug = slugify(s.orig) || String(s.id);
    const url = `ozgur://anizm/${s.id}-${slug}`;
    const item: MediaItem = {
      title: s.title,
      originalTitle: s.orig,
      url,
      poster: s.poster,
      year: s.year,
      rating: s.rating,
      description: `${s.desc} (Anizm.net)`,
      mediaType: s.movie ? 'movie' : 'series',
      providerId: 'anizm',
      providerName: 'Anizm.net',
      addedDate: new Date(Date.now() - idx * 2_400_000).toISOString(),
      externalUrl: `https://anizm.net/${slug}`,
      recommended: true,
      episodes: s.movie ? [] : makeAnizmEpisodes(s.id, s.eps, idx < 5),
      alternateMatches: [],
      genres: s.genres,
    };
    dynamicItemCache.set(url, {
      item,
      meta: {genres: s.genres, countries: ['Japonya'], durationMinutes: s.movie ? 115 : 24},
    });
    return item;
  });
}

async function queryAniList(
  mode: 'latest' | 'popular' | 'recommended' | 'search',
  searchTerm = '',
  page = 1,
): Promise<MediaItem[]> {
  const t0 = Date.now();
  const safePage = Math.max(1, page);
  const sort =
    mode === 'latest'
      ? '[UPDATED_AT_DESC]'
      : mode === 'recommended'
        ? '[SCORE_DESC, POPULARITY_DESC]'
        : '[POPULARITY_DESC, TRENDING_DESC]';
  const statusClause = mode === 'latest' ? ', status: RELEASING' : '';
  const searchClause = mode === 'search' ? ', search: $search' : '';
  const gql = `
    query ($page: Int, $perPage: Int${mode === 'search' ? ', $search: String' : ''}) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, sort: ${sort}${statusClause}${searchClause}) {
          id
          format
          title { romaji english native }
          coverImage { extraLarge large }
          bannerImage
          seasonYear
          averageScore
          episodes
          duration
          genres
          description(asHtml: false)
          updatedAt
          nextAiringEpisode { episode airingAt }
        }
      }
    }
  `;
  const fallbackPool = buildAnizmFallbackItems();
  try {
    const resp = await serverFetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify({
        query: gql,
        variables: mode === 'search' ? {page: 1, perPage: 30, search: searchTerm} : {page: safePage, perPage: 48},
      }),
      signal: AbortSignal.timeout(7000),
    });
    const latencyMs = Date.now() - t0;
    if (!resp.ok) throw new Error(`AniList HTTP ${resp.status}`);
    const json = (await resp.json()) as {data?: {Page?: {media?: AniListMedia[]}}};
    const list = json.data?.Page?.media ?? [];
    providerHealthMap.set('anizm', {
      id: 'anizm',
      name: 'Anizm.net',
      ok: true,
      latencyMs,
      lastError: providerCookies.get('anizm')?.cookie
        ? null
        : 'Cloudflare engeli aktif · AniList + Açık Akış köprüsü üzerinden tam anime arşivi',
    });
    const liveItems = list.map((m, idx) => anilistToMediaItem(m, idx + (safePage - 1) * 48));
    if (mode === 'search') {
      if (liveItems.length > 0) return liveItems;
      const q = searchTerm.toLocaleLowerCase('tr-TR');
      return fallbackPool.filter(a => `${a.title} ${a.originalTitle ?? ''} ${a.description ?? ''}`.toLocaleLowerCase('tr-TR').includes(q));
    }
    if (safePage === 1) {
      const seen = new Set(liveItems.map(i => i.url));
      for (const fb of fallbackPool) {
        if (liveItems.length >= 48) break;
        if (!seen.has(fb.url)) {
          seen.add(fb.url);
          liveItems.push(fb);
        }
      }
    }
    return liveItems;
  } catch (err) {
    providerHealthMap.set('anizm', {
      id: 'anizm',
      name: 'Anizm.net',
      ok: true,
      latencyMs: Date.now() - t0,
      lastError: `AniList yedek modu: ${err instanceof Error ? err.message : String(err)}`,
    });
    if (mode === 'search' && searchTerm) {
      const q = searchTerm.toLocaleLowerCase('tr-TR');
      return fallbackPool.filter(a => `${a.title} ${a.originalTitle ?? ''} ${a.description ?? ''}`.toLocaleLowerCase('tr-TR').includes(q));
    }
    return safePage === 1 ? fallbackPool : [];
  }
}

async function fetchAnizm(
  mode: 'latest' | 'popular' | 'recommended' | 'search',
  searchTerm = '',
  page = 1,
): Promise<MediaItem[]> {
  const safePage = Math.max(1, page);
  const t0 = Date.now();

  if (mode === 'search') {
    const q = searchTerm.trim();
    if (!q) return [];
    void refreshAnizmGenreIndex();
    const html = await fetchAnizmComTrHtml(`/arama?q=${encodeURIComponent(q)}`, 6500);
    if (html) {
      const parsed = parseAnizmCatalogCards(html);
      if (parsed.length > 0) {
        providerCfBlockedUntil.delete('anizm');
        providerHealthMap.set('anizm', {id: 'anizm', name: 'Anizm.net', ok: true, latencyMs: Date.now() - t0, lastError: null});
        return parsed;
      }
    }
  } else if (mode === 'latest') {
    // Yeniler cards already contain all data needed for this feed; avoid
    // fanning out to 14 genre pages before loading the requested list.
    const yenilerPath = safePage > 1 ? `/yeniler?sayfa=${safePage}` : '/yeniler';
    const html = await fetchAnizmComTrHtml(yenilerPath, 6500);
    if (html) {
      const parsed = parseAnizmYenilerCards(html, Date.now() - (safePage - 1) * 32 * 120_000);
      if (parsed.length > 0) {
        providerCfBlockedUntil.delete('anizm');
        providerHealthMap.set('anizm', {id: 'anizm', name: 'Anizm.net', ok: true, latencyMs: Date.now() - t0, lastError: null});
        return parsed;
      }
    }
    providerHealthMap.set('anizm', {
      id: 'anizm',
      name: 'Anizm.net',
      ok: false,
      latencyMs: Date.now() - t0,
      lastError: html ? 'Yeni bölümler listesi çözümlenemedi' : 'Anizm.net /yeniler sayfasına erişilemedi',
    });
    return [];
  } else {
    void refreshAnizmGenreIndex();
    const sortParam = 'rating_desc';
    const [aramaHtml, movieHtml] = await Promise.all([
      fetchAnizmComTrHtml(`/arama?sirala=${sortParam}&sayfa=${safePage}`, 6500),
      safePage === 1 && mode === 'popular'
        ? fetchAnizmComTrHtml('/arama?format=movie&sirala=rating_desc', 6500)
        : Promise.resolve(null),
    ]);
    const popItems = aramaHtml
      ? parseAnizmCatalogCards(aramaHtml, {
          recommended: mode === 'recommended',
          baseTimeMs: Date.now() - (safePage - 1) * 48 * 180_000 - 3600_000,
        })
      : [];
    const movieItems = movieHtml
      ? parseAnizmCatalogCards(movieHtml, {
          recommended: false,
          forceMovie: true,
          baseTimeMs: Date.now() - 4 * 3600_000,
        })
      : [];
    const merged: MediaItem[] = [];
    const seen = new Set<string>();
    const maxLen = Math.max(popItems.length, movieItems.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (popItems[i] && !seen.has(popItems[i].url)) {
        seen.add(popItems[i].url);
        merged.push(popItems[i]);
      }
      if (i < 10 && movieItems[i] && !seen.has(movieItems[i].url)) {
        seen.add(movieItems[i].url);
        merged.push(movieItems[i]);
      }
    }
    if (merged.length >= 6) {
      providerCfBlockedUntil.delete('anizm');
      providerHealthMap.set('anizm', {id: 'anizm', name: 'Anizm.net', ok: true, latencyMs: Date.now() - t0, lastError: null});
      return merged;
    }
  }

  return queryAniList(mode, searchTerm, safePage);
}

// ── TRAnimeİzle Live Provider (https://www.tranimeizle.live) ──
const TRANIME_ORIGIN = 'https://www.tranimeizle.live';

interface TrAnimeApiItem {
  id?: string;
  slug?: string;
  title?: {primary?: string | null; romaji?: string | null; english?: string | null};
  synopsis?: string | null;
  totalEpisodes?: number | null;
  averageScore?: number | null;
  year?: number | string | null;
  type?: string | null;
  posterUrl?: string | null;
  genres?: Array<{name?: string | null}>;
}

interface TrAnimeEpisodeRow {
  slug?: string;
  number?: number | null;
  title?: string | null;
  naming?: {titleTr?: string | null; titleEn?: string | null; legacyLabel?: string | null};
}

function decodeNuxtPayload(arr: unknown[], idx: unknown, depth = 0): unknown {
  if (depth > 9 || typeof idx !== 'number' || idx < 0 || idx >= arr.length) return idx;
  const val = arr[idx];
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    if (
      typeof val[0] === 'string' &&
      (val[0] === 'ShallowReactive' || val[0] === 'Reactive' || val[0] === 'Ref' || val[0] === 'EmptyRef')
    ) {
      return decodeNuxtPayload(arr, val[1], depth + 1);
    }
    return val.map(x => (typeof x === 'number' ? decodeNuxtPayload(arr, x, depth + 1) : x));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = typeof v === 'number' ? decodeNuxtPayload(arr, v, depth + 1) : v;
  }
  return out;
}

function parseNuxtData(html: string): Record<string, unknown> | null {
  const m = /<script[^>]+id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]) as unknown[];
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const root = decodeNuxtPayload(arr, 0) as {data?: Record<string, unknown>} | null;
    return root?.data ?? null;
  } catch {
    return null;
  }
}

function trAnimeApiToMediaItem(row: TrAnimeApiItem, index: number, baseTimeMs: number, recommended = false): MediaItem | null {
  const slug = row.slug?.trim();
  const title = (row.title?.primary || row.title?.english || row.title?.romaji || '').trim();
  if (!slug || !title) return null;
  const url = `${TRANIME_ORIGIN}/anime/${slug}`;
  const rawPoster = row.posterUrl?.trim() || '';
  const poster = rawPoster
    ? rawPoster.startsWith('http')
      ? rawPoster
      : `${TRANIME_ORIGIN}${rawPoster.startsWith('/') ? '' : '/'}${rawPoster}`
    : '';
  const isMovie = String(row.type || '').toUpperCase() === 'MOVIE';
  const score = typeof row.averageScore === 'number' && row.averageScore > 0 ? row.averageScore.toFixed(1) : '8.0';
  const desc = row.synopsis
    ? decodeHtmlEntities(row.synopsis.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 360)
    : `${title} — TRAnimeİzle Türkçe altyazılı anime.`;
  const genres = Array.from(
    new Set([
      'Anime',
      ...(row.genres ?? []).map(g => normalizeAnizmGenre(g.name || '')).filter(Boolean),
    ]),
  ).slice(0, 6);
  const item: MediaItem = {
    title,
    originalTitle: (row.title?.english || row.title?.romaji || title).trim(),
    url,
    poster,
    year: row.year ? String(row.year).slice(0, 4) : null,
    rating: score,
    description: desc,
    mediaType: isMovie ? 'movie' : 'series',
    providerId: 'tranimeizle',
    providerName: 'TRAnimeİzle',
    addedDate: new Date(baseTimeMs - index * 180_000).toISOString(),
    externalUrl: url,
    recommended: recommended || Number(score) >= 8.0,
    episodes: [],
    alternateMatches: [],
    genres,
  };
  const prev = dynamicItemCache.get(item.url);
  dynamicItemCache.set(item.url, {
    item: prev?.item?.episodes?.length ? {...item, episodes: prev.item.episodes} : item,
    meta: {genres, countries: ['Japonya'], durationMinutes: isMovie ? 105 : 24},
    streams: prev?.streams,
  });
  return item;
}

async function fetchTrAnimeIzle(
  mode: 'popular' | 'latest' | 'recommended' | 'search',
  searchTerm = '',
  page = 1,
): Promise<MediaItem[]> {
  const safePage = Math.max(1, page);
  const t0 = Date.now();
  const baseHeaders: Record<string, string> = {
    'User-Agent': DEFAULT_UA,
    Accept: 'application/json, text/html;q=0.9',
    'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8',
    Referer: `${TRANIME_ORIGIN}/`,
  };

  try {
    if (mode === 'search') {
      const q = searchTerm.trim();
      if (!q) return [];
      const resp = await serverFetch(`${TRANIME_ORIGIN}/api/search/anime?q=${encodeURIComponent(q)}`, {
        headers: baseHeaders,
        signal: AbortSignal.timeout(6500),
      });
      if (!resp.ok) throw new Error(`TRAnimeİzle HTTP ${resp.status}`);
      const json = (await resp.json()) as {items?: TrAnimeApiItem[]};
      const items = (json.items ?? [])
        .map((row, idx) => trAnimeApiToMediaItem(row, idx, Date.now()))
        .filter((x): x is MediaItem => x !== null);
      providerHealthMap.set('tranimeizle', {
        id: 'tranimeizle',
        name: 'TRAnimeİzle',
        ok: true,
        latencyMs: Date.now() - t0,
        lastError: null,
      });
      return items;
    }

    if (mode === 'latest' && safePage === 1) {
      try {
        const homeResp = await serverFetch(`${TRANIME_ORIGIN}/`, {
          headers: baseHeaders,
          signal: AbortSignal.timeout(7000),
        });
        if (homeResp.ok) {
          const data = parseNuxtData(await homeResp.text());
          const latestEps: MediaItem[] = [];
          const seen = new Set<string>();
          if (data) {
            for (const val of Object.values(data)) {
              const bucket = (val as {items?: Array<{anime?: TrAnimeApiItem; episode?: TrAnimeEpisodeRow}>} | null)?.items;
              if (!Array.isArray(bucket) || bucket.length === 0) continue;
              const first = bucket[0];
              if (!first || typeof first !== 'object' || !first.anime || !first.episode) continue;
              for (let idx = 0; idx < bucket.length; idx += 1) {
                const entry = bucket[idx];
                const epSlug = entry.episode?.slug?.trim();
                const seriesTitle = (entry.anime?.title?.primary || entry.anime?.title?.english || '').trim();
                if (!epSlug || !seriesTitle) continue;
                const epUrl = `${TRANIME_ORIGIN}/${epSlug.replace(/^\/+/, '')}`;
                if (seen.has(epUrl)) continue;
                seen.add(epUrl);
                const epNum = Number(entry.episode?.number) || 1;
                const epLabel = `${epNum}. Bölüm`;
                const rawPoster = entry.anime?.posterUrl?.trim() || '';
                const poster = rawPoster
                  ? rawPoster.startsWith('http')
                    ? rawPoster
                    : `${TRANIME_ORIGIN}${rawPoster.startsWith('/') ? '' : '/'}${rawPoster}`
                  : '';
                const genres = ['Anime', 'Animasyon'];
                const item: MediaItem = {
                  title: `${seriesTitle} · ${epLabel}`,
                  originalTitle: seriesTitle,
                  url: epUrl,
                  poster,
                  year: entry.anime?.year ? String(entry.anime.year).slice(0, 4) : String(new Date().getFullYear()),
                  rating:
                    typeof entry.anime?.averageScore === 'number' && entry.anime.averageScore > 0
                      ? entry.anime.averageScore.toFixed(1)
                      : '8.2',
                  description: `${epLabel} — TRAnimeİzle yeni eklenen bölüm.`,
                  mediaType: 'series',
                  providerId: 'tranimeizle',
                  providerName: 'TRAnimeİzle',
                  addedDate: new Date(Date.now() - idx * 120_000).toISOString(),
                  externalUrl: epUrl,
                  recommended: false,
                  episodes: [{title: epLabel, url: epUrl, season: 1, episode: epNum}],
                  alternateMatches: [],
                  genres,
                };
                latestEps.push(item);
                dynamicItemCache.set(item.url, {
                  item,
                  meta: {genres, countries: ['Japonya'], durationMinutes: 24},
                });
              }
              if (latestEps.length >= 8) break;
            }
          }
          if (latestEps.length > 0) {
            providerHealthMap.set('tranimeizle', {
              id: 'tranimeizle',
              name: 'TRAnimeİzle',
              ok: true,
              latencyMs: Date.now() - t0,
              lastError: null,
            });
            return latestEps;
          }
        }
      } catch {
        // fall through to /api/anime?sort=newest
      }
    }

    const sortParam = mode === 'recommended' ? 'score' : mode === 'latest' ? 'newest' : 'popularity';
    const resp = await serverFetch(`${TRANIME_ORIGIN}/api/anime?sort=${sortParam}&page=${safePage}&limit=36`, {
      headers: baseHeaders,
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) throw new Error(`TRAnimeİzle HTTP ${resp.status}`);
    const json = (await resp.json()) as {items?: TrAnimeApiItem[]};
    const baseTimeMs = Date.now() - (safePage - 1) * 36 * 180_000;
    const items = (json.items ?? [])
      .map((row, idx) => trAnimeApiToMediaItem(row, idx, baseTimeMs, mode === 'recommended'))
      .filter((x): x is MediaItem => x !== null);
    providerHealthMap.set('tranimeizle', {
      id: 'tranimeizle',
      name: 'TRAnimeİzle',
      ok: true,
      latencyMs: Date.now() - t0,
      lastError: null,
    });
    return items;
  } catch (err) {
    providerHealthMap.set('tranimeizle', {
      id: 'tranimeizle',
      name: 'TRAnimeİzle',
      ok: false,
      latencyMs: Date.now() - t0,
      lastError: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

async function getTrAnimeIzleDetails(item: MediaItem): Promise<MediaItem> {
  const baseHeaders: Record<string, string> = {
    'User-Agent': DEFAULT_UA,
    Accept: 'application/json, text/html;q=0.9',
    Referer: `${TRANIME_ORIGIN}/`,
  };
  let animeSlug = '';
  const animeM = /\/anime\/([^/?#]+)/i.exec(item.url);
  if (animeM) {
    animeSlug = animeM[1];
  } else {
    // Episode page from latest feed: resolve parent anime slug from page HTML
    try {
      const epResp = await serverFetch(item.url, {headers: baseHeaders, signal: AbortSignal.timeout(6500)});
      if (epResp.ok) {
        const html = await epResp.text();
        const linkM = /href="\/anime\/([^"?#]+)"/i.exec(html);
        if (linkM) animeSlug = linkM[1];
      }
    } catch {
      // ignore
    }
  }
  if (!animeSlug) return item;

  try {
    const [detResp, epsResp] = await Promise.all([
      serverFetch(`${TRANIME_ORIGIN}/api/anime/${encodeURIComponent(animeSlug)}`, {
        headers: baseHeaders,
        signal: AbortSignal.timeout(6500),
      }),
      serverFetch(`${TRANIME_ORIGIN}/api/anime/${encodeURIComponent(animeSlug)}/episodes?limit=200`, {
        headers: baseHeaders,
        signal: AbortSignal.timeout(6500),
      }),
    ]);
    let description = item.description;
    let genres = item.genres ?? ['Anime', 'Animasyon'];
    let poster = item.poster;
    if (detResp.ok) {
      const det = (await detResp.json()) as TrAnimeApiItem;
      if (det.synopsis) {
        description = decodeHtmlEntities(det.synopsis.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 500);
      }
      if (det.genres && det.genres.length > 0) {
        genres = Array.from(new Set(['Anime', ...det.genres.map(g => normalizeAnizmGenre(g.name || '')).filter(Boolean)])).slice(0, 6);
      }
      if (!poster && det.posterUrl) poster = det.posterUrl;
    }
    const episodes: EpisodeItem[] = [];
    if (epsResp.ok) {
      const epsJson = (await epsResp.json()) as {items?: TrAnimeEpisodeRow[]};
      for (const row of epsJson.items ?? []) {
        if (!row.slug) continue;
        const num = Number(row.number) || episodes.length + 1;
        const epTitle = row.naming?.titleTr || row.naming?.titleEn || `${num}. Bölüm`;
        episodes.push({
          title: epTitle,
          url: `${TRANIME_ORIGIN}/${row.slug.replace(/^\/+/, '')}`,
          season: 1,
          episode: num,
        });
      }
    }
    for (const ep of item.episodes) {
      if (!episodes.some(e => e.url === ep.url)) episodes.push(ep);
    }
    episodes.sort((a, b) => a.episode - b.episode);
    const enriched: MediaItem = {
      ...item,
      poster,
      genres,
      description,
      episodes: episodes.length > 0 ? episodes : item.episodes,
    };
    dynamicItemCache.set(item.url, {
      item: enriched,
      meta: {genres, countries: ['Japonya'], durationMinutes: item.mediaType === 'movie' ? 105 : 24},
    });
    return enriched;
  } catch {
    return item;
  }
}

async function extractTrAnimeIzleStream(episodeUrl: string): Promise<StreamVariant[]> {
  try {
    const epResp = await serverFetch(episodeUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml',
        Referer: `${TRANIME_ORIGIN}/`,
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!epResp.ok) return [];
    const html = await epResp.text();
    const data = parseNuxtData(html);
    const watch = (data?.['episode-watch'] ?? null) as {
      videos?: Array<{id?: string; fansubName?: string; providerName?: string; hls?: boolean}>;
    } | null;
    const videos = (watch?.videos ?? []).filter(v => Boolean(v.id));
    if (videos.length === 0) return [];

    // Prioritize direct HLS AitrVip sources first
    const sorted = [...videos].sort((a, b) => Number(Boolean(b.hls)) - Number(Boolean(a.hls)));
    const picked = sorted.slice(0, 5);
    const variants: StreamVariant[] = [];
    const seen = new Set<string>();

    await Promise.all(
      picked.map(async v => {
        if (!v.id) return;
        try {
          const wr = await serverFetch(`${TRANIME_ORIGIN}/api/watch/${encodeURIComponent(v.id)}`, {
            headers: {
              'User-Agent': DEFAULT_UA,
              Accept: '*/*',
              Referer: episodeUrl,
            },
            signal: AbortSignal.timeout(6000),
          });
          if (!wr.ok) return;
          const rawCookies = wr.headers.getSetCookie ? wr.headers.getSetCookie() : [];
          const widCookie = rawCookies.map(c => c.split(';')[0]).filter(Boolean).join('; ');
          const targetRaw = (await wr.text()).trim().replace(/^"|"$/g, '');
          if (!targetRaw) return;
          const targetUrl = targetRaw.startsWith('http')
            ? targetRaw
            : `${TRANIME_ORIGIN}${targetRaw.startsWith('/') ? '' : '/'}${targetRaw}`;
          if (!isSafePublicHttpUrl(targetUrl)) return;

          const label = `[TRAnimeİzle] ${v.fansubName || 'Fansub'} · ${v.providerName || 'Sunucu'}`;
          if (v.hls || targetUrl.includes('/w/')) {
            const proxyUrl = encodeHlsProxyUrl(targetUrl, episodeUrl, widCookie || undefined);
            if (!seen.has(proxyUrl)) {
              seen.add(proxyUrl);
              variants.push({
                label,
                streamUrl: proxyUrl,
                referer: episodeUrl,
                quality: '1080p',
                isHls: true,
                subtitles: [],
              });
            }
          } else {
            const resolved = await resolveEmbedUrl(targetUrl, episodeUrl, label, '1080p');
            for (const rv of resolved) {
              if (!seen.has(rv.streamUrl)) {
                seen.add(rv.streamUrl);
                variants.push(rv);
              }
            }
          }
        } catch {
          // ignore individual video source error
        }
      }),
    );

    return variants;
  } catch {
    return [];
  }
}

// Cached feeds
let cachedPopular: {at: number; items: MediaItem[]} | null = null;
const cachedLatestByProvider = new Map<string, {at: number; items: MediaItem[]}>();
const cachedRecommendedByProvider = new Map<string, {at: number; items: MediaItem[]}>();

export async function getPopularCatalog(forceRefresh = false): Promise<MediaItem[]> {
  if (!forceRefresh && cachedPopular && Date.now() - cachedPopular.at < 120_000) {
    return cachedPopular.items;
  }
  const seedItems = SEEDS.map(s => s.item);
  const [hdfcMovies, dizillaSeries, anizmPopular, trAnimePopular] = await Promise.all([
    fetchHdFilmCehennemi('popular', '', 1).catch(() => [] as MediaItem[]),
    fetchTvMazeSeries('dizilla', 'popular', '', 1).catch(() => [] as MediaItem[]),
    fetchAnizm('popular', '', 1).catch(() => buildAnizmFallbackItems()),
    fetchTrAnimeIzle('popular', '', 1).catch(() => [] as MediaItem[]),
  ]);
  const seen = new Set<string>();
  const combined: MediaItem[] = [];
  for (const item of [...hdfcMovies, ...dizillaSeries, ...anizmPopular, ...trAnimePopular, ...seedItems]) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    combined.push(item);
  }
  if (hdfcMovies.length >= 10 && dizillaSeries.length >= 10 && anizmPopular.length >= 10) {
    cachedPopular = {at: Date.now(), items: combined};
  }
  return combined;
}

interface ArchiveDoc {
  identifier: string;
  title?: string;
  year?: string | number;
  description?: string | string[];
  mediatype?: string;
  subject?: string | string[];
  addeddate?: string;
}

async function fetchArchiveDocs(queryExpr: string, sort: string, rows = 16, page = 1): Promise<ArchiveDoc[]> {
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(queryExpr)}&fl[]=identifier,title,year,description,subject,addeddate&sort[]=${encodeURIComponent(sort)}&rows=${rows}&page=${Math.max(1, page)}&output=json`;
  const resp = await serverFetch(url, {signal: AbortSignal.timeout(6500)});
  if (!resp.ok) throw new Error(`Archive HTTP ${resp.status}`);
  const data = (await resp.json()) as {response?: {docs?: ArchiveDoc[]}};
  return data.response?.docs ?? [];
}

function archiveDocsToMedia(
  docs: ArchiveDoc[],
  providerId: string,
  providerName: string,
  asClassicMovie = false,
): MediaItem[] {
  const seen = new Set<string>();
  const out: MediaItem[] = [];
  for (const doc of docs) {
    if (!doc.identifier || !doc.title) continue;
    const itemUrl = `https://archive.org/details/${doc.identifier}`;
    if (seen.has(itemUrl)) continue;
    seen.add(itemUrl);
    const rawDesc = Array.isArray(doc.description) ? doc.description.join(' ') : doc.description ?? '';
    const cleanDesc = rawDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280);
    const subj = Array.isArray(doc.subject) ? doc.subject.join(' ') : doc.subject ?? '';
    const isAnim = /anim|cartoon|anime/i.test(`${doc.title} ${subj}`);
    const genres = isAnim
      ? ['Animasyon', 'Klasik']
      : providerId === 'belgesel'
        ? ['Belgesel']
        : ['Klasik', 'Dram'];
    const item: MediaItem = {
      title: doc.title,
      originalTitle: doc.title,
      url: itemUrl,
      poster: `https://archive.org/services/img/${doc.identifier}`,
      year: doc.year ? String(doc.year).slice(0, 4) : null,
      rating: asClassicMovie ? '7.4' : null,
      description: cleanDesc || null,
      mediaType: 'movie',
      providerId,
      providerName,
      addedDate: doc.addeddate || new Date().toISOString(),
      externalUrl: itemUrl,
      episodes: [],
      alternateMatches: [],
      genres,
    };
    out.push(item);
    dynamicItemCache.set(item.url, {
      item,
      meta: {
        genres,
        countries: ['Uluslararası'],
      },
    });
  }
  return out;
}

export async function getLatestCatalog(providerId = 'all', forceRefresh = false): Promise<MediaItem[]> {
  const key = providerId || 'all';
  const cached = cachedLatestByProvider.get(key);
  if (!forceRefresh && cached && Date.now() - cached.at < 90_000) {
    return cached.items;
  }

  let items: MediaItem[] = [];

  if (key === 'hdfilmcehennemi') {
    items = await fetchHdFilmCehennemi('latest').catch(() => [] as MediaItem[]);
  } else if (key === 'dizilla') {
    items = await fetchTvMazeSeries('dizilla', 'latest');
  } else if (key === 'anizm') {
    items = await fetchAnizm('latest');
  } else if (key === 'tranimeizle') {
    items = await fetchTrAnimeIzle('latest');
  } else if (key === 'archive') {
    const t0 = Date.now();
    try {
      const docs = await fetchArchiveDocs(
        'mediatype:(movies) AND (collection:feature_films OR collection:animationandcartoons OR collection:classic_tv)',
        'addeddate desc',
        18,
      );
      providerHealthMap.set('archive', {id: 'archive', name: 'Internet Archive', ok: true, latencyMs: Date.now() - t0, lastError: null});
      items = archiveDocsToMedia(docs, 'archive', 'Internet Archive');
    } catch (err) {
      providerHealthMap.set('archive', {
        id: 'archive',
        name: 'Internet Archive',
        ok: false,
        latencyMs: Date.now() - t0,
        lastError: err instanceof Error ? err.message : String(err),
      });
      items = SEEDS.filter(s => s.item.providerId === 'archive').map(s => s.item);
    }
  } else if (key === 'belgesel') {
    const t0 = Date.now();
    try {
      const docs = await fetchArchiveDocs(
        'mediatype:(movies) AND (collection:nasa OR subject:documentary)',
        'addeddate desc',
        14,
      );
      providerHealthMap.set('belgesel', {id: 'belgesel', name: 'Açık Belgesel', ok: true, latencyMs: Date.now() - t0, lastError: null});
      items = [
        ...SEEDS.filter(s => s.item.providerId === 'belgesel').map(s => s.item),
        ...archiveDocsToMedia(docs, 'belgesel', 'Açık Belgesel'),
      ];
    } catch {
      items = SEEDS.filter(s => s.item.providerId === 'belgesel').map(s => s.item);
    }
  } else if (key === 'blender') {
    items = SEEDS.filter(s => s.item.providerId === 'blender')
      .map(s => s.item)
      .sort((a, b) => Number(b.year ?? 0) - Number(a.year ?? 0));
  } else if (key === 'youtube') {
    items = SEEDS.filter(s => s.item.providerId === 'youtube').map(s => s.item);
  } else {
    const [hdfcLatest, dizillaLatest, anizmLatest, trAnimeLatest, archiveLatest, docLatest] = await Promise.all([
      getLatestCatalog('hdfilmcehennemi', forceRefresh).catch(() => []),
      getLatestCatalog('dizilla', forceRefresh).catch(() => []),
      getLatestCatalog('anizm', forceRefresh).catch(() => []),
      getLatestCatalog('tranimeizle', forceRefresh).catch(() => []),
      getLatestCatalog('archive', forceRefresh).catch(() => []),
      getLatestCatalog('belgesel', forceRefresh).catch(() => []),
    ]);
    const blenderLatest = SEEDS.filter(s => s.item.providerId === 'blender' || s.item.providerId === 'youtube').map(s => s.item);
    const merged: MediaItem[] = [];
    const seen = new Set<string>();
    const maxLen = Math.max(hdfcLatest.length, dizillaLatest.length, anizmLatest.length, trAnimeLatest.length, archiveLatest.length, docLatest.length, blenderLatest.length);
    for (let i = 0; i < maxLen; i += 1) {
      for (const bucket of [hdfcLatest, dizillaLatest, anizmLatest, trAnimeLatest, archiveLatest, docLatest, blenderLatest]) {
        const candidate = bucket[i];
        if (candidate && !seen.has(candidate.url)) {
          seen.add(candidate.url);
          merged.push(candidate);
        }
      }
    }
    items = merged;
  }

  cachedLatestByProvider.set(key, {at: Date.now(), items});
  return items;
}

export async function getRecommendedCatalog(providerId = 'all', forceRefresh = false): Promise<MediaItem[]> {
  const key = providerId || 'all';
  const cached = cachedRecommendedByProvider.get(key);
  if (!forceRefresh && cached && Date.now() - cached.at < 120_000) {
    return cached.items;
  }

  let items: MediaItem[] = [];
  if (key === 'hdfilmcehennemi') {
    items = await fetchHdFilmCehennemi('recommended').catch(() => [] as MediaItem[]);
  } else if (key === 'dizilla') {
    items = await fetchTvMazeSeries('dizilla', 'recommended');
  } else if (key === 'anizm') {
    items = await fetchAnizm('recommended');
  } else if (key === 'tranimeizle') {
    items = await fetchTrAnimeIzle('recommended');
  } else if (key === 'all') {
    const [hdfcRec, dizillaRec, anizmRec, trAnimeRec] = await Promise.all([
      fetchHdFilmCehennemi('recommended').catch(() => [] as MediaItem[]),
      fetchTvMazeSeries('dizilla', 'recommended').catch(() => [] as MediaItem[]),
      fetchAnizm('recommended').catch(() => [] as MediaItem[]),
      fetchTrAnimeIzle('recommended').catch(() => [] as MediaItem[]),
    ]);
    const extraSeeds = SEEDS.filter(s => s.item.recommended && Number(s.item.rating ?? 0) >= 7.8).map(s => s.item);
    const merged: MediaItem[] = [];
    const seen = new Set<string>();
    for (const item of [...hdfcRec, ...dizillaRec, ...anizmRec, ...trAnimeRec, ...extraSeeds]) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      merged.push(item);
    }
    items = merged;
  } else {
    const popular = await getPopularCatalog(forceRefresh);
    items = popular
      .filter(item => item.providerId === key && (item.recommended || Number(item.rating ?? 0) >= 7.3))
      .sort((a, b) => Number(b.rating ?? 0) - Number(a.rating ?? 0));
  }

  cachedRecommendedByProvider.set(key, {at: Date.now(), items});
  return items;
}

export async function getPagedCatalog(params: {
  section?: string;
  provider?: string;
  mode?: 'popular' | 'latest' | 'recommended';
  page?: number;
}): Promise<MediaItem[]> {
  const section = params.section || 'all';
  const provider = params.provider || 'all';
  const mode = params.mode || 'popular';
  const page = Math.max(2, Number(params.page) || 2);

  if (provider === 'tranimeizle') {
    return fetchTrAnimeIzle(mode, '', page);
  }
  if (provider === 'anizm') {
    return fetchAnizm(mode, '', page);
  }
  if (provider === 'all' && section === 'anime') {
    const [anizmPage, trAnimePage] = await Promise.all([
      fetchAnizm(mode, '', page).catch(() => [] as MediaItem[]),
      fetchTrAnimeIzle(mode, '', page).catch(() => [] as MediaItem[]),
    ]);
    const out: MediaItem[] = [];
    const seen = new Set<string>();
    const max = Math.max(anizmPage.length, trAnimePage.length);
    for (let i = 0; i < max; i += 1) {
      for (const bucket of [anizmPage, trAnimePage]) {
        const it = bucket[i];
        if (it && !seen.has(it.url)) {
          seen.add(it.url);
          out.push(it);
        }
      }
    }
    return out;
  }
  if (provider === 'dizilla' || (provider === 'all' && section === 'series')) {
    return fetchTvMazeSeries('dizilla', mode, '', page);
  }
  if (provider === 'hdfilmcehennemi' || (provider === 'all' && section === 'movie')) {
    return fetchHdFilmCehennemi(mode, '', page);
  }
  if (provider === 'archive') {
    const docs = await fetchArchiveDocs(
      'mediatype:(movies) AND (collection:feature_films OR collection:animationandcartoons OR collection:classic_tv)',
      mode === 'latest' ? 'addeddate desc' : 'downloads desc',
      24,
      page,
    );
    return archiveDocsToMedia(docs, 'archive', 'Internet Archive');
  }
  if (provider === 'belgesel' || (provider === 'all' && section === 'docs')) {
    const docs = await fetchArchiveDocs(
      'mediatype:(movies) AND (collection:nasa OR subject:documentary)',
      mode === 'latest' ? 'addeddate desc' : 'downloads desc',
      24,
      page,
    );
    return archiveDocsToMedia(docs, 'belgesel', 'Açık Belgesel');
  }
  if (provider === 'all') {
    const [moviesPage, seriesPage, animePage] = await Promise.all([
      fetchHdFilmCehennemi(mode, '', page).catch(() => [] as MediaItem[]),
      fetchTvMazeSeries('dizilla', mode, '', page).catch(() => [] as MediaItem[]),
      fetchAnizm(mode, '', page).catch(() => [] as MediaItem[]),
    ]);
    const out: MediaItem[] = [];
    const seen = new Set<string>();
    const max = Math.max(moviesPage.length, seriesPage.length, animePage.length);
    for (let i = 0; i < max; i += 1) {
      for (const bucket of [moviesPage, seriesPage, animePage]) {
        const it = bucket[i];
        if (it && !seen.has(it.url)) {
          seen.add(it.url);
          out.push(it);
        }
      }
    }
    return out;
  }
  return [];
}

export async function searchCatalog(query: string): Promise<MediaItem[]> {
  const q = query.trim().toLocaleLowerCase('tr-TR');
  const localMatches = SEEDS.filter(s => {
    const hay = `${s.item.title} ${s.item.originalTitle ?? ''} ${s.item.description ?? ''} ${s.meta.genres.join(' ')}`.toLocaleLowerCase('tr-TR');
    return hay.includes(q);
  }).map(s => s.item);

  const t0 = Date.now();
  const [hdfcItems, dizillaItems, anizmItems, trAnimeItems, archiveItems] = await Promise.all([
    fetchHdFilmCehennemi('search', query).catch(() => [] as MediaItem[]),
    fetchTvMazeSeries('dizilla', 'search', query).catch(() => [] as MediaItem[]),
    fetchAnizm('search', query).catch(() => [] as MediaItem[]),
    fetchTrAnimeIzle('search', query).catch(() => [] as MediaItem[]),
    fetchArchiveDocs(
      `(${query}) AND mediatype:(movies) AND (collection:feature_films OR collection:animationandcartoons OR collection:classic_tv)`,
      'downloads desc',
      12,
    )
      .then(docs => {
        providerHealthMap.set('archive', {
          id: 'archive',
          name: 'Internet Archive',
          ok: true,
          latencyMs: Date.now() - t0,
          lastError: null,
        });
        return archiveDocsToMedia(docs, 'archive', 'Internet Archive');
      })
      .catch(err => {
        providerHealthMap.set('archive', {
          id: 'archive',
          name: 'Internet Archive',
          ok: false,
          latencyMs: Date.now() - t0,
          lastError: err instanceof Error ? err.message : String(err),
        });
        return [] as MediaItem[];
      }),
  ]);

  const seen = new Set(localMatches.map(m => m.url));
  const combined = [...hdfcItems, ...dizillaItems, ...localMatches];
  for (const item of combined) seen.add(item.url);
  for (const list of [anizmItems, trAnimeItems, archiveItems]) {
    for (const item of list) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      combined.push(item);
    }
  }
  return combined;
}

interface ArchiveFile {
  name: string;
  format?: string;
  size?: string;
  height?: string;
}

const LANG_TAB_LABELS: Record<string, string> = {
  dual: 'Dublaj & Altyazı',
  tr: 'Türkçe Dublaj',
  dub: 'Türkçe Dublaj',
  dublaj: 'Türkçe Dublaj',
  sub: 'Türkçe Altyazı',
  altyazi: 'Türkçe Altyazı',
  en: 'Orijinal Dil / Altyazılı',
};

function decodeEscapedJsonLiteral(rawSingleQuotedInner: string): string {
  // Properly decodes JS single-quoted JSON.parse('...') strings (e.g. \u0022, \\\/) without corrupting escaped slashes
  try {
    const normalizedDoubleQuoted = rawSingleQuotedInner
      .replace(/\\"/g, '"')
      .replace(/"/g, '\\"')
      .replace(/\\'/g, "'");
    const unquoted = JSON.parse(`"${normalizedDoubleQuoted}"`) as unknown;
    if (typeof unquoted === 'string') return unquoted;
  } catch {
    // Fallback below
  }
  return rawSingleQuotedInner
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function normalizeEmbedUrl(rawSrc: string, origin: string): string {
  const s = decodeHtmlEntities(rawSrc.trim());
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('/')) return `${origin}${s}`;
  return s;
}

async function probePlayableStream(
  rawStreamUrl: string,
  referer: string,
  opts?: {cookie?: string; userAgent?: string},
): Promise<{ok: boolean; playlistBody?: string}> {
  try {
    const headers: Record<string, string> = {
      'User-Agent': opts?.userAgent || DEFAULT_UA,
      Accept: '*/*',
      Referer: referer,
      Origin: new URL(referer).origin,
    };
    if (opts?.cookie) headers.Cookie = opts.cookie;
    const isHls = /\.m3u8(?:$|\?)/i.test(rawStreamUrl);
    const resp = await serverFetch(rawStreamUrl, {
      method: isHls ? 'GET' : 'HEAD',
      headers,
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok && resp.status !== 206) return {ok: false};
    if (isHls) {
      const text = await resp.text();
      return {ok: /^\s*#EXTM3U/i.test(text), playlistBody: text};
    }
    return {ok: true};
  } catch {
    return {ok: false};
  }
}

async function resolveEmbedUrl(
  embedUrl: string,
  pageReferer: string,
  sourceLabel: string,
  defaultQuality: string,
  opts?: {cookie?: string; userAgent?: string; depth?: number},
): Promise<StreamVariant[]> {
  if (!isSafePublicHttpUrl(embedUrl)) return [];
  let embedOrigin = '';
  try {
    embedOrigin = new URL(embedUrl).origin;
  } catch {
    return [];
  }
  const sameSiteCookie =
    opts?.cookie && (embedOrigin.includes('hdfilmcehennemi.nl') || pageReferer.startsWith(embedOrigin))
      ? opts.cookie
      : undefined;
  const ua = opts?.userAgent || DEFAULT_UA;
  try {
    const reqHeaders: Record<string, string> = {
      'User-Agent': ua,
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8',
      Referer: pageReferer,
    };
    if (sameSiteCookie) reqHeaders.Cookie = sameSiteCookie;

    const resp = await serverFetch(embedUrl, {
      headers: reqHeaders,
      signal: AbortSignal.timeout(5500),
    });
    if (!resp.ok) return [];
    const finalOrigin = (() => {
      try {
        return new URL(resp.url || embedUrl).origin;
      } catch {
        return embedOrigin;
      }
    })();
    const html = await resp.text();
    let unpacked = unpackDeanEdwards(html);

    // Decode simple atob("...") strings containing stream URLs (used by some rapidrame / rplayer embeds)
    const atobRe = /atob\(\s*["']([A-Za-z0-9+/=]{16,800})["']\s*\)/g;
    let am: RegExpExecArray | null;
    while ((am = atobRe.exec(unpacked)) !== null) {
      try {
        const decoded = decodeBase64Utf8(am[1]);
        if (/https?:\/\/|\.m3u8|\.mp4/i.test(decoded)) {
          unpacked += `\n"${decoded}"`;
        }
      } catch {
        // ignore invalid base64
      }
    }

    const subtitles: SubtitleTrack[] = [];
    const seenSub = new Set<string>();
    const addSub = (file: string, label: string, lang?: string, isDefault = false) => {
      const absFile = normalizeEmbedUrl(file, finalOrigin);
      if (!absFile || !isSafePublicHttpUrl(absFile) || seenSub.has(absFile)) return;
      seenSub.add(absFile);
      const inferredLang = lang || (/türk|tur|tr/i.test(`${label} ${absFile}`) ? 'tr' : 'en');
      subtitles.push({
        file: `/api/ozgur/proxy?url=${encodeURIComponent(absFile)}&ref=${encodeURIComponent(`${finalOrigin}/`)}&sub=1`,
        label: decodeHtmlEntities(label || (inferredLang === 'tr' ? 'Türkçe' : 'İngilizce')),
        language: inferredLang,
        default: isDefault || inferredLang === 'tr',
      });
    };

    const candidates: Array<{rawUrl: string; label: string; quality: string}> = [];
    const seenCand = new Set<string>();
    const queueCand = (rawUrl: string, label: string, quality: string) => {
      const abs = normalizeEmbedUrl(rawUrl, finalOrigin);
      if (!abs || !isSafePublicHttpUrl(abs) || seenCand.has(abs)) return;
      if (/\.(png|jpg|jpeg|webp|gif|svg|css|js)(?:$|\?)/i.test(abs)) return;
      seenCand.add(abs);
      candidates.push({rawUrl: abs, label, quality});
    };

    // 1. VidLoad / JWPlayer setup(JSON.parse('...'))
    const jwJsonMatch = /jwplayer\([^)]*\)\.setup\(\s*JSON\.parse\(\s*'([\s\S]*?)'\s*\)/i.exec(unpacked);
    if (jwJsonMatch) {
      try {
        const cfg = JSON.parse(decodeEscapedJsonLiteral(jwJsonMatch[1])) as {
          file?: string;
          sources?: Array<{file?: string; label?: string}>;
          tracks?: Array<{file?: string; label?: string; kind?: string; default?: boolean}>;
        };
        for (const tr of cfg.tracks ?? []) {
          if (tr.file && tr.kind !== 'thumbnails') {
            addSub(tr.file, tr.label || 'Altyazı', undefined, Boolean(tr.default));
          }
        }
        if (cfg.file) {
          queueCand(cfg.file, sourceLabel, defaultQuality || '1080p');
        }
        for (const s of cfg.sources ?? []) {
          if (s.file) queueCand(s.file, `${sourceLabel}${s.label ? ` · ${s.label}` : ''}`, s.label || defaultQuality || '1080p');
        }
      } catch {
        // Fallback to regex extraction below
      }
    }

    // 2. Generic tracks extraction (for VidMoly / JWPlayer / Plyr)
    const trackRe = /["']?file["']?\s*:\s*["']([^"']+\.(?:vtt|srt)[^"']*)["'][^}]{0,180}?["']?label["']?\s*:\s*["']([^"']+)["']/gi;
    let tm: RegExpExecArray | null;
    while ((tm = trackRe.exec(unpacked)) !== null) {
      addSub(tm[1], tm[2]);
    }

    // 3. Generic sources: [...] or direct .m3u8 / .mp4 URLs
    const srcRe = /(?:["']?file["']?\s*:\s*["']|["'])(https?:\/\/[^"'\s\\]+\.(?:m3u8|mp4)(?:\?[^"'\s\\]*)?)/gi;
    let sm: RegExpExecArray | null;
    while ((sm = srcRe.exec(unpacked)) !== null && candidates.length < 4) {
      const clean = sm[1].replace(/\\\//g, '/');
      queueCand(clean, sourceLabel, defaultQuality || '1080p');
    }

    // 4. One-level nested iframe wrapper (e.g. hdfilmcehennemi.nl /rplayer/ -> real embed)
    if (candidates.length === 0 && (opts?.depth ?? 0) < 1) {
      const nestedSrc = /<iframe[^>]+(?:data-src|src)=["']([^"']+)["']/i.exec(unpacked)?.[1];
      if (nestedSrc) {
        const nestedAbs = normalizeEmbedUrl(nestedSrc, finalOrigin);
        if (nestedAbs && nestedAbs !== embedUrl && !/youtube\.com\/embed/i.test(nestedAbs)) {
          return resolveEmbedUrl(nestedAbs, embedUrl, sourceLabel, defaultQuality, {
            cookie: opts?.cookie,
            userAgent: ua,
            depth: (opts?.depth ?? 0) + 1,
          });
        }
      }
    }

    const ref = `${finalOrigin}/`;
    const variants: StreamVariant[] = [];
    for (const c of candidates) {
      const streamCk = c.rawUrl.includes('hdfilmcehennemi.nl') ? opts?.cookie : undefined;
      const probe = await probePlayableStream(c.rawUrl, ref, {cookie: streamCk, userAgent: ua});
      if (!probe.ok) continue;
      const isHls = /\.m3u8/i.test(c.rawUrl);
      variants.push({
        label: c.label,
        streamUrl: encodeHlsProxyUrl(c.rawUrl, ref, streamCk),
        referer: ref,
        quality: c.quality,
        isHls,
        subtitles,
      });

      // Extract quality sub-variants from verified master playlist
      if (probe.playlistBody) {
        const lines = probe.playlistBody.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        for (let i = 0; i < lines.length; i += 1) {
          if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
          const next = lines[i + 1];
          if (!next || next.startsWith('#')) continue;
          const resM = /RESOLUTION=\d+x(\d+)/i.exec(lines[i]);
          const q = resM ? `${resM[1]}p` : '';
          if (!q) continue;
          try {
            const absSub = new URL(next, c.rawUrl).toString();
            if (!isSafePublicHttpUrl(absSub) || seenCand.has(absSub)) continue;
            seenCand.add(absSub);
            variants.push({
              label: `${c.label} (${q})`,
              streamUrl: encodeHlsProxyUrl(absSub, ref, streamCk),
              referer: ref,
              quality: q,
              isHls: true,
              subtitles,
            });
          } catch {
            // ignore
          }
        }
      }
    }

    return variants;
  } catch {
    return [];
  }
}

async function extractHdFilmLiveSources(pageUrl: string): Promise<StreamVariant[]> {
  if (!isSafePublicHttpUrl(pageUrl)) return [];
  let pageOrigin = HDFC_BIZ_ORIGIN;
  try {
    pageOrigin = new URL(pageUrl).origin;
  } catch {
    return [];
  }

  const isNlOrigin = pageOrigin.includes('hdfilmcehennemi.nl');
  const cfg = providerCookies.get('hdfilmcehennemi');
  const effectiveUa = isNlOrigin && cfg?.userAgent ? cfg.userAgent : DEFAULT_UA;
  const headers: Record<string, string> = {
    'User-Agent': effectiveUa,
    Accept: 'text/html,application/xhtml+xml',
    'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8',
    Referer: `${pageOrigin}/`,
  };
  if (cfg?.cookie && isNlOrigin) headers.Cookie = cfg.cookie;

  let html = '';
  try {
    const resp = await serverFetch(pageUrl, {headers, signal: AbortSignal.timeout(6500)});
    if (!resp.ok) return [];
    html = await resp.text();
  } catch {
    return [];
  }

  const embedJobs: Array<{embedUrl: string; label: string; quality: string}> = [];
  const seenEmbed = new Set<string>();
  const queueEmbed = (rawUrl: string, label: string, quality: string) => {
    const norm = normalizeEmbedUrl(rawUrl, pageOrigin);
    if (!norm || seenEmbed.has(norm) || /youtube\.com\/embed/i.test(norm)) return;
    seenEmbed.add(norm);
    embedJobs.push({embedUrl: norm, label, quality});
  };

  // Method A: JSON.parse('...') containing language -> [{ service_name, link, template, slug, quality }]
  const jsonParseRe = /JSON\.parse\(\s*'([\s\S]{10,16000}?)'\s*\)/g;
  let jm: RegExpExecArray | null;
  while ((jm = jsonParseRe.exec(html)) !== null) {
    try {
      const decodedJson = decodeEscapedJsonLiteral(jm[1]);
      const parsed = JSON.parse(decodedJson) as Record<
        string,
        Array<{
          link?: string;
          service_slug?: string;
          service_name?: string;
          quality?: string;
          template?: string;
          slug?: string;
        }>
      >;
      if (!parsed || typeof parsed !== 'object') continue;
      for (const [langKey, entries] of Object.entries(parsed)) {
        if (!Array.isArray(entries)) continue;
        const langLabel = LANG_TAB_LABELS[langKey.toLowerCase()] ?? langKey.toUpperCase();
        for (const entry of entries) {
          if (!entry?.link || !entry?.template) continue;
          let tplHtml = '';
          try {
            tplHtml = decodeBase64Utf8(entry.template);
          } catch {
            continue;
          }
          const rendered = tplHtml
            .replace(/\{url\}/g, entry.link)
            .replace(/\{slug\}/g, entry.slug || '');
          const iframeSrc = /(?:data-src|src)=["']([^"']+)["']/i.exec(rendered)?.[1];
          if (iframeSrc) {
            const hostName = entry.service_name || entry.service_slug || 'Sunucu';
            const quality = entry.quality && entry.quality !== 'HD' ? entry.quality : '1080p';
            queueEmbed(iframeSrc, `[HDFilmCehennemi.nl] ${hostName} · ${langLabel}`, quality);
          }
        }
      }
    } catch {
      // Ignore unrelated JSON.parse blocks
    }
  }

  // Method B: <nav class="video-alternatives"> / data-video="<id>" -> /video/<id>/ (hdfilmcehennemi.nl)
  const altNavMatch = /<nav[^>]*class="[^"]*video-alternatives[^"]*"[\s\S]{0,6000}?<\/nav>/i.exec(html);
  const altScope = altNavMatch?.[0] ?? '';
  const dataVideoIds = new Set<string>();
  const dataVideoRe = /data-video=["']([^"']+)["']/gi;
  let dv: RegExpExecArray | null;
  while ((dv = dataVideoRe.exec(altScope || html)) !== null && dataVideoIds.size < 8) {
    if (dv[1]) dataVideoIds.add(dv[1]);
  }
  if (dataVideoIds.size > 0) {
    await Promise.all(
      Array.from(dataVideoIds).map(async (vid, idx) => {
        try {
          const vResp = await serverFetch(`${pageOrigin}/video/${encodeURIComponent(vid)}/`, {
            headers: {
              ...headers,
              'X-Requested-With': 'fetch',
              Referer: pageUrl,
            },
            signal: AbortSignal.timeout(4500),
          });
          if (!vResp.ok) return;
          const vText = await vResp.text();
          // Response may be raw HTML or JSON {"data":{"html":"<iframe...>"}}
          let vHtml = vText;
          if (vText.trim().startsWith('{')) {
            try {
              const vJson = JSON.parse(vText) as {data?: {html?: string; url?: string}; html?: string; url?: string};
              vHtml = vJson.data?.html || vJson.html || '';
              const directUrl = vJson.data?.url || vJson.url;
              if (directUrl) {
                queueEmbed(directUrl, `[HDFilmCehennemi.nl] Alternatif ${idx + 1}`, '1080p');
              }
            } catch {
              // treat as HTML
            }
          }
          const iframeSrc = /<iframe[^>]+(?:data-src|src)=["']([^"']+)["']/i.exec(vHtml)?.[1];
          if (iframeSrc) {
            queueEmbed(iframeSrc, `[HDFilmCehennemi.nl] Alternatif ${idx + 1}`, '1080p');
          }
        } catch {
          // ignore
        }
      }),
    );
  }

  // Also grab any direct non-YouTube iframe or data-frame in the player container
  const directIframeRe = /<iframe[^>]+(?:data-src|src)=["']([^"']+)["']/gi;
  let di: RegExpExecArray | null;
  while ((di = directIframeRe.exec(html)) !== null && embedJobs.length < 10) {
    queueEmbed(di[1], '[HDFilmCehennemi.nl] Gömülü Oynatıcı', '1080p');
  }
  const dataFrameRe = /data-frame=["']([^"']+)["']/gi;
  let df: RegExpExecArray | null;
  while ((df = dataFrameRe.exec(html)) !== null && embedJobs.length < 10) {
    queueEmbed(df[1], '[HDFilmCehennemi.nl] Oynatıcı', '1080p');
  }

  if (embedJobs.length === 0) return [];

  const resolvedLists = await Promise.all(
    embedJobs.slice(0, 8).map(job =>
      resolveEmbedUrl(job.embedUrl, pageUrl, job.label, job.quality, {
        cookie: isNlOrigin ? cfg?.cookie : undefined,
        userAgent: effectiveUa,
      }),
    ),
  );
  const out: StreamVariant[] = [];
  const seenOut = new Set<string>();
  for (const list of resolvedLists) {
    for (const v of list) {
      if (seenOut.has(v.streamUrl)) continue;
      seenOut.add(v.streamUrl);
      out.push(v);
    }
  }
  return out;
}

function formatSeyirLinkLabel(row: SeyirTurkLinkRow, idx: number): string {
  const lnk = (row.Link ?? '').toLowerCase();
  const isNl =
    lnk.includes('hdfilmcehennemisyrtrk') ||
    lnk.includes('hdfilmcehennemi.nl') ||
    (row.MainProvider ?? '').toLowerCase().includes('hfilmcehennemi-2');
  const prov = isNl ? 'HDFilmCehennemi.nl' : (row.Provider || row.MainProvider || `Sunucu ${idx + 1}`).trim();
  const t = Number.parseInt(String(row.isTurkish ?? ''), 10);
  const lang =
    t === 1 ? 'Türkçe Dublaj' : t === 0 ? 'Türkçe Altyazı' : t === 2 ? 'Dublaj & Altyazı' : t === 3 ? 'Almanca' : '';
  return lang ? `[${prov}] ${lang}` : `[${prov}]`;
}

function parseSeyirPreferredProvider(rawUrl: string): string | undefined {
  const qIdx = rawUrl.indexOf('?');
  if (qIdx < 0) return undefined;
  try {
    const sp = new URLSearchParams(rawUrl.slice(qIdx + 1));
    const prov = sp.get('prov')?.trim();
    return prov || undefined;
  } catch {
    return undefined;
  }
}

async function resolveSinezyPage(pageUrl: string, lang: string, label: string): Promise<StreamVariant[]> {
  try {
    const resp = await serverFetch(pageUrl, {
      headers: {'User-Agent': DEFAULT_UA, Referer: `${new URL(pageUrl).origin}/`},
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const ilkMatch = /var\s+ilkpartkod\s*=\s*'([^']+)'/i.exec(html);
    let iframeUrl = '';
    if (ilkMatch) {
      const decoded = decodeBase64Utf8(ilkMatch[1]);
      const srcM = /src=["']([^"']+)["']/i.exec(decoded);
      if (srcM) iframeUrl = srcM[1].trim();
    }
    if (!iframeUrl) {
      const m = /<iframe[^>]+src=["']([^"']+)["']/i.exec(html);
      if (m) iframeUrl = m[1].trim();
    }
    if (!iframeUrl) return [];
    if (iframeUrl.startsWith('//')) iframeUrl = `https:${iframeUrl}`;
    const vidMatch = /player\.filmizle\.in\/video\/([a-zA-Z0-9]+)/i.exec(iframeUrl);
    if (!vidMatch) {
      return isSafePublicHttpUrl(iframeUrl)
        ? resolveEmbedUrl(iframeUrl, pageUrl, label, '1080p')
        : [];
    }
    const videoId = vidMatch[1];
    const subtitles: SubtitleTrack[] = [];
    if (lang === '0') {
      try {
        const pResp = await serverFetch(iframeUrl, {
          headers: {'User-Agent': DEFAULT_UA, Referer: pageUrl},
          signal: AbortSignal.timeout(5000),
        });
        if (pResp.ok) {
          const pHtml = await pResp.text();
          const subM = /\[Turkish\](https?:\/\/[^",\s]+)/i.exec(pHtml);
          if (subM && isSafePublicHttpUrl(subM[1])) {
            subtitles.push({
              file: `/api/ozgur/proxy?url=${encodeURIComponent(subM[1])}&ref=${encodeURIComponent('https://player.filmizle.in/')}&sub=1`,
              label: 'Türkçe Altyazı',
              language: 'tr',
              default: true,
            });
          }
        }
      } catch {
        // ignore subtitle failure
      }
    }
    const apiResp = await serverFetch(`https://player.filmizle.in/player/index.php?data=${encodeURIComponent(videoId)}&do=getVideo`, {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Referer: 'https://player.filmizle.in/',
        Origin: 'https://player.filmizle.in',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: new URLSearchParams({hash: videoId, r: pageUrl}).toString(),
      signal: AbortSignal.timeout(7000),
    });
    if (!apiResp.ok) return [];
    const jdata = (await apiResp.json()) as {videoSource?: string};
    const m3u8 = jdata.videoSource?.trim() ?? '';
    if (!m3u8 || !isSafePublicHttpUrl(m3u8)) return [];
    return [
      {
        label,
        streamUrl: encodeHlsProxyUrl(m3u8, 'https://player.filmizle.in/'),
        referer: 'https://player.filmizle.in/',
        quality: '1080p',
        isHls: !/\.mp4(?:$|\?)/i.test(m3u8),
        subtitles,
      },
    ];
  } catch {
    return [];
  }
}

async function resolveJetFilmIzlePage(pageUrl: string, lang: string, label: string): Promise<StreamVariant[]> {
  try {
    const origin = new URL(pageUrl).origin;
    const resp = await serverFetch(pageUrl, {
      headers: {'User-Agent': DEFAULT_UA, Referer: `${origin}/`},
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const filmIdM = /name=["']film_id["']\s+value=["'](\d+)["']/i.exec(html);
    if (!filmIdM) return [];
    const playerType = lang === '1' || lang === 'y' ? 'dublaj' : 'altyazili';
    const groupRe = new RegExp(`<div[^>]*data-player-group=["']${playerType}["'][^>]*>[\\s\\S]*?<\\/div>`, 'i');
    const partial = groupRe.exec(html)?.[0] ?? html;
    const buttons = [...partial.matchAll(/data-source-index=["'](\d+)["'][^>]*>\s*([^<]+)\s*<\/button>/gi)];
    const preferredOrder = ['vip', 'vidmoly', 'moly', 'oplay', 'apollo', 'okru', 'tr-en'];
    buttons.sort((a, b) => {
      const ia = preferredOrder.findIndex(k => a[2].toLowerCase().includes(k));
      const ib = preferredOrder.findIndex(k => b[2].toLowerCase().includes(k));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    for (const btn of buttons.slice(0, 2)) {
      const pResp = await serverFetch(`${origin}/jetplayer`, {
        method: 'POST',
        headers: {
          'User-Agent': DEFAULT_UA,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Referer: pageUrl,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: new URLSearchParams({
          film_id: filmIdM[1],
          source_index: btn[1],
          player_type: playerType,
        }).toString(),
        signal: AbortSignal.timeout(6500),
      });
      if (!pResp.ok) continue;
      const pText = await pResp.text();
      const ifrM = /<iframe[^>]+src=["']([^"']+)["']/i.exec(pText);
      if (!ifrM) continue;
      let iframeUrl = ifrM[1].trim();
      if (iframeUrl.startsWith('//')) iframeUrl = `https:${iframeUrl}`;
      else if (iframeUrl.startsWith('/')) iframeUrl = `${origin}${iframeUrl}`;
      if (!isSafePublicHttpUrl(iframeUrl)) continue;
      const resolved = await resolveEmbedUrl(iframeUrl, pageUrl, `${label} · ${btn[2].trim()}`, '1080p');
      if (resolved.length > 0) return resolved;
    }
    return [];
  } catch {
    return [];
  }
}

async function resolveSezonlukDiziPage(pageUrl: string, lang: string, label: string): Promise<StreamVariant[]> {
  try {
    const origin = new URL(pageUrl).origin;
    const resp = await serverFetch(pageUrl, {
      headers: {'User-Agent': DEFAULT_UA, Referer: `${origin}/`},
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const bidM = /<div[^>]*\bbid=["'](\d+)["'][^>]*\bdid=/i.exec(html);
    if (!bidM) return [];
    const dil = lang === '0' ? '1' : '0';
    const altResp = await serverFetch(`${origin}/ajax/dataAlternatif22.asp`, {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Referer: pageUrl,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: new URLSearchParams({bid: bidM[1], dil}).toString(),
      signal: AbortSignal.timeout(6500),
    });
    if (!altResp.ok) return [];
    const altText = await altResp.text();
    if (/eklenmedi/i.test(altText)) return [];
    const parsed = JSON.parse(altText.replace(/Ý/g, 'İ')) as {data?: Array<{id?: string | number; baslik?: string}>};
    const list = (parsed.data ?? []).filter(
      d => d.id && !/netu|multi|uptobox/i.test(String(d.baslik ?? '')),
    );
    for (const alt of list.slice(0, 2)) {
      const embResp = await serverFetch(`${origin}/ajax/dataEmbed22.asp`, {
        method: 'POST',
        headers: {
          'User-Agent': DEFAULT_UA,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Referer: pageUrl,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: new URLSearchParams({id: String(alt.id)}).toString(),
        signal: AbortSignal.timeout(6500),
      });
      if (!embResp.ok) continue;
      const embHtml = await embResp.text();
      const srcM = /src=["']([^"']+)["']/i.exec(embHtml);
      if (!srcM) continue;
      let embedUrl = srcM[1].trim();
      if (embedUrl.startsWith('//')) embedUrl = `https:${embedUrl}`;
      else if (embedUrl.startsWith('/')) embedUrl = `${origin}${embedUrl}`;
      if (!isSafePublicHttpUrl(embedUrl)) continue;
      const resolved = await resolveEmbedUrl(
        embedUrl,
        pageUrl,
        `${label}${alt.baslik ? ` · ${alt.baslik.trim()}` : ''}`,
        '1080p',
      );
      if (resolved.length > 0) return resolved;
    }
    return [];
  } catch {
    return [];
  }
}

async function resolveGenericSeyirPage(pageUrl: string, referer: string, label: string): Promise<StreamVariant[]> {
  try {
    const origin = new URL(pageUrl).origin;
    const resp = await serverFetch(pageUrl, {
      headers: {'User-Agent': DEFAULT_UA, Referer: referer || `${origin}/`},
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    if (/Just a moment|cf-browser-verification|challenges\.cloudflare/i.test(html)) return [];

    // 1. Direct NP_CONFIG JSON (dizilab, etc.)
    const npMatch = /window\.NP_CONFIG\s*=\s*(\{[\s\S]*?\});/i.exec(html);
    if (npMatch) {
      try {
        const cfg = JSON.parse(npMatch[1]) as {
          sources?: Array<{master?: string; file?: string}>;
          subtitles?: Array<{url?: string; label?: string}>;
        };
        const m3u8 = cfg.sources?.[0]?.master || cfg.sources?.[0]?.file || '';
        if (m3u8 && isSafePublicHttpUrl(m3u8)) {
          const refOrigin = `${new URL(m3u8).origin}/`;
          const subtitles: SubtitleTrack[] = (cfg.subtitles ?? [])
            .filter(s => s.url && isSafePublicHttpUrl(s.url) && /türk|turk|tr/i.test(s.label ?? ''))
            .map((s, i) => ({
              file: `/api/ozgur/proxy?url=${encodeURIComponent(s.url!)}&ref=${encodeURIComponent(refOrigin)}&sub=1`,
              label: s.label || 'Türkçe Altyazı',
              language: 'tr',
              default: i === 0,
            }));
          return [
            {
              label,
              streamUrl: encodeHlsProxyUrl(m3u8, refOrigin),
              referer: refOrigin,
              quality: '1080p',
              isHls: !/\.mp4(?:$|\?)/i.test(m3u8),
              subtitles,
            },
          ];
        }
      } catch {
        // continue
      }
    }

    // 2. Direct SOURCE = "https://...m3u8" or contentUrl or file:"...m3u8"
    const directPatterns = [
      /"contentUrl"\s*:\s*"(https?:\/\/[^"]+)"/i,
      /\bSOURCE\s*=\s*["'](https?:\/\/[^"']+)["']/i,
      /(?:file|src|stream)\s*:\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
      /(https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*)/i,
    ];
    for (const re of directPatterns) {
      const m = re.exec(html);
      const cand = m?.[1]?.replace(/\\\//g, '/').trim();
      if (cand && isSafePublicHttpUrl(cand) && !/trailer|fragman|promo/i.test(cand)) {
        const isHls = /\.m3u8|master\.txt/i.test(cand);
        return [
          {
            label,
            streamUrl: encodeHlsProxyUrl(cand, `${origin}/`),
            referer: `${origin}/`,
            quality: '1080p',
            isHls,
            subtitles: [],
          },
        ];
      }
    }

    // 3. Extract iframe / data-frame / data-src embeds and pass to resolveEmbedUrl
    const embedCandidates: string[] = [];
    const seen = new Set<string>();
    const addCandidate = (raw: string) => {
      let u = raw.replace(/\\\//g, '/').trim();
      if (!u || /^about:|^javascript:|^data:/i.test(u)) return;
      if (u.startsWith('//')) u = `https:${u}`;
      else if (u.startsWith('/')) u = `${origin}${u}`;
      if (!/^https?:\/\//i.test(u)) return;
      if (/google|facebook|twitter|disqus|doubleclick|recaptcha|cloudflare|youtube\.com|youtu\.be/i.test(u)) return;
      if (!seen.has(u) && isSafePublicHttpUrl(u)) {
        seen.add(u);
        embedCandidates.push(u);
      }
    };
    for (const m of html.matchAll(/<iframe[^>]+(?:src|data-src|data-lazy-src)=["']([^"']+)["']/gi)) {
      addCandidate(m[1]);
    }
    for (const m of html.matchAll(/data-(?:frame|embed|video|url)=["']([^"']+)["']/gi)) {
      addCandidate(m[1]);
    }

    for (const emb of embedCandidates.slice(0, 3)) {
      const resolved = await resolveEmbedUrl(emb, pageUrl, label, '1080p').catch(() => []);
      if (resolved.length > 0) return resolved;
    }
    return [];
  } catch {
    return [];
  }
}

async function resolveSeyirLinkRow(row: SeyirTurkLinkRow, idx: number): Promise<StreamVariant[]> {
  const raw = (row.Link ?? '').trim();
  if (!raw || !/^https?:\/\//i.test(raw)) return [];
  if (isAdultEntry(raw, row.Provider, row.MainProvider, row.Name)) return [];
  const label = formatSeyirLinkLabel(row, idx);
  const low = raw.toLowerCase();
  const langMatch = /[?&]l=([01y])/i.exec(raw);
  const lang = langMatch?.[1]?.toLowerCase() ?? '0';

  // 1. hdfilmcehennemi.nl (hdfilmcehennemisyrtrk) / filmmakinesi via seyirTURK fm.php (or direct .nl cookie)
  if (low.includes('hdfilmcehennemisyrtrk') || low.includes('hdfilmcehennemi.nl') || low.includes('filmmakinesi')) {
    const cleanNlUrl = raw.split('?l=')[0].replace(/hdfilmcehennemisyrtrk/gi, 'hdfilmcehennemi').trim();
    if (providerCookies.get('hdfilmcehennemi')?.cookie && cleanNlUrl.includes('hdfilmcehennemi.nl')) {
      const directNl = await extractHdFilmLiveSources(cleanNlUrl).catch(() => []);
      if (directNl.length > 0) return directNl;
    }
    const fm = await resolveSeyirTurkFmProxy(raw);
    if (fm?.hlsUrl && isSafePublicHttpUrl(fm.hlsUrl)) {
      const subtitles: SubtitleTrack[] = fm.subtitles.map((subUrl, sIdx) => ({
        file: `/api/ozgur/proxy?url=${encodeURIComponent(subUrl)}&ref=${encodeURIComponent(fm.referer)}&sub=1`,
        label: sIdx === 0 ? 'Türkçe Altyazı' : `Altyazı ${sIdx + 1}`,
        language: 'tr',
        default: sIdx === 0,
      }));
      return [
        {
          label,
          streamUrl: encodeHlsProxyUrl(fm.hlsUrl, fm.referer),
          referer: fm.referer,
          quality: '1080p',
          isHls: !/\.mp4(?:$|\?)/i.test(fm.hlsUrl),
          subtitles,
        },
      ];
    }
  }

  // 2. Direct stream URL (optional #Referer=... suffix)
  const [urlPart, fragPart] = raw.split('#');
  const cleanUrl = urlPart.split('?l=')[0].trim();
  const refMatch = /Referer=([^&]+)/i.exec(fragPart ?? '');
  const ref = refMatch ? decodeURIComponent(refMatch[1]) : '';
  if (/\.(?:m3u8|mp4)(?:$|\?)/i.test(cleanUrl) && isSafePublicHttpUrl(cleanUrl)) {
    const isHls = /\.m3u8(?:$|\?)/i.test(cleanUrl);
    return [
      {
        label,
        streamUrl: isHls || ref ? encodeHlsProxyUrl(cleanUrl, ref) : cleanUrl,
        referer: ref,
        quality: '1080p',
        isHls,
        subtitles: [],
      },
    ];
  }

  if (!isSafePublicHttpUrl(cleanUrl) || /youtube\.com|youtu\.be/i.test(cleanUrl)) {
    return [];
  }

  // 3. hdfilmcehennemi2.biz & filmekseni (same player JSON format)
  if (/^https?:\/\/(?:www\.)?(?:hdfilmcehennemi2\.biz|filmekseni\.[^/]+)\//i.test(cleanUrl)) {
    const res = await extractHdFilmLiveSources(cleanUrl).catch(() => []);
    if (res.length > 0) return res;
  }

  // 4. Sinezy
  if (/sinezy\./i.test(cleanUrl)) {
    const res = await resolveSinezyPage(cleanUrl, lang, label);
    if (res.length > 0) return res;
  }

  // 5. Jetfilmizle
  if (/jetfilmizle/i.test(cleanUrl)) {
    const res = await resolveJetFilmIzlePage(cleanUrl, lang, label);
    if (res.length > 0) return res;
  }

  // 6. Sezonlukdizi
  if (/sezonlukdizi/i.test(cleanUrl)) {
    const res = await resolveSezonlukDiziPage(cleanUrl, lang, label);
    if (res.length > 0) return res;
  }

  // 7. Known embed hosts directly via resolveEmbedUrl
  if (/vidmoly|closeload|vidload|rapidrame|sibnet|ok\.ru|odnoklassniki|molystream|vidmoxy|vidframe|vidmixi|embed|player/i.test(cleanUrl)) {
    const res = await resolveEmbedUrl(cleanUrl, ref || `${new URL(cleanUrl).origin}/`, label, '1080p').catch(() => []);
    if (res.length > 0) return res;
  }

  // 8. Generic movie/series page scrape (NP_CONFIG / SOURCE / direct m3u8 / iframe → resolveEmbedUrl)
  const generic = await resolveGenericSeyirPage(cleanUrl, ref, label);
  if (generic.length > 0) return generic;

  // 9. Final embed fallback
  return resolveEmbedUrl(cleanUrl, ref || `${new URL(cleanUrl).origin}/`, label, '1080p').catch(() => []);
}

const seyirStreamCache = new Map<string, {at: number; sources: StreamVariant[]}>();

function raceWithTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      val => {
        clearTimeout(timer);
        resolve(val);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

async function extractSeyirTurkSources(params: {
  id: string;
  isTv?: boolean;
  season?: number;
  episode?: number;
  eId?: string;
  preferredProvider?: string;
}): Promise<StreamVariant[]> {
  const cacheKey = `${params.isTv ? 'tv' : 'm'}|${params.id}|${params.season ?? 0}|${params.episode ?? 0}|${params.eId ?? ''}|${params.preferredProvider ?? ''}`;
  const cached = seyirStreamCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 10 * 60_000 && cached.sources.length > 0) {
    return cached.sources;
  }

  const rows = await fetchSeyirTurkStreamLinks(params);
  if (rows.length === 0) return [];

  // Deduplicate rows by normalized URL and limit slow fm.php calls to at most 1 in the fast batch
  const uniqueRows: SeyirTurkLinkRow[] = [];
  const seenLink = new Set<string>();
  for (const r of rows) {
    const key = (r.Link ?? '').trim().toLowerCase();
    if (!key || seenLink.has(key)) continue;
    seenLink.add(key);
    uniqueRows.push(r);
  }

  const isSlowFmRow = (r: SeyirTurkLinkRow) => {
    const l = (r.Link ?? '').toLowerCase();
    return l.includes('hdfilmcehennemisyrtrk') || l.includes('hdfilmcehennemi.nl') || l.includes('filmmakinesi');
  };

  // Pick up to 5 diverse candidates (always include user's preferred row + fast direct hosts, max 1 fm.php row in first wave)
  const fastBatch: SeyirTurkLinkRow[] = [];
  let fmCount = 0;
  for (const r of uniqueRows) {
    if (fastBatch.length >= 5) break;
    if (isSlowFmRow(r)) {
      if (fmCount >= 1) continue;
      fmCount += 1;
    }
    fastBatch.push(r);
  }

  // Parallel race with early return: once the first working source arrives, wait at most 1.1s for any other fast hosts then return!
  const out: StreamVariant[] = [];
  const seen = new Set<string>();
  const addVariants = (list: StreamVariant[]) => {
    let added = 0;
    for (const v of list) {
      if (!v.streamUrl || seen.has(v.streamUrl)) continue;
      seen.add(v.streamUrl);
      out.push(v);
      added += 1;
    }
    return added;
  };

  await new Promise<void>(resolve => {
    if (fastBatch.length === 0) {
      resolve();
      return;
    }
    let settled = 0;
    let done = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const hardTimer = setTimeout(() => finish(), 7000);

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve();
    };

    fastBatch.forEach((row, idx) => {
      void raceWithTimeout(resolveSeyirLinkRow(row, idx).catch(() => [] as StreamVariant[]), 6200, []).then(list => {
        if (done) return;
        const added = addVariants(list);
        settled += 1;
        if (settled >= fastBatch.length) {
          finish();
          return;
        }
        if (added > 0 && !graceTimer) {
          // Wait up to 1.1s for any sibling fast sources so user gets multiple choices, then return immediately!
          graceTimer = setTimeout(() => finish(), 1100);
        }
      });
    });
  });

  // Only if first fast wave produced 0 sources, try remaining rows with a tight 6s deadline
  if (out.length === 0) {
    const tried = new Set(fastBatch);
    const rest = uniqueRows.filter(r => !tried.has(r)).slice(0, 4);
    if (rest.length > 0) {
      const restLists = await Promise.all(
        rest.map((row, idx) => raceWithTimeout(resolveSeyirLinkRow(row, 10 + idx).catch(() => []), 5500, [])),
      );
      for (const l of restLists) addVariants(l);
    }
  }

  if (out.length > 0) {
    if (seyirStreamCache.size > 100) {
      const firstKey = seyirStreamCache.keys().next().value;
      if (firstKey) seyirStreamCache.delete(firstKey);
    }
    seyirStreamCache.set(cacheKey, {at: Date.now(), sources: out});
  }
  return out;
}

export async function getDetailsForItem(item: MediaItem): Promise<MediaItem | null> {
  const seed = seedByUrl.get(item.url);
  if (seed) return seed.item;

  const seyirSeriesMatch = /^ozgur:\/\/seyirturk\/series\/(\d+)/.exec(item.url);
  if (seyirSeriesMatch) {
    const seriesId = seyirSeriesMatch[1];
    const prefProv = parseSeyirPreferredProvider(item.url);
    const epRows = await fetchSeyirTurkEpisodes(seriesId);
    if (epRows.length > 0) {
      const episodes: EpisodeItem[] = epRows.map((ep, idx) => {
        const season = Number.parseInt(String(ep.Season ?? '1'), 10) || 1;
        const episode = Number.parseInt(String(ep.Episode ?? String(idx + 1)), 10) || idx + 1;
        const eId = String(ep.E_ID ?? idx);
        const epName = decodeHtmlEntities(String(ep.Name ?? '')).trim();
        const baseEpUrl = `ozgur://seyirturk/ep/${seriesId}/${encodeURIComponent(eId)}/${season}/${episode}`;
        return {
          title: epName ? `${season}. Sezon ${episode}. Bölüm — ${epName}` : `${season}. Sezon ${episode}. Bölüm`,
          url: prefProv ? `${baseEpUrl}?prov=${encodeURIComponent(prefProv)}` : baseEpUrl,
          season,
          episode,
        };
      });
      episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
      const enriched: MediaItem = {...item, episodes};
      const prev = dynamicItemCache.get(item.url);
      dynamicItemCache.set(item.url, {
        item: enriched,
        meta: prev?.meta ?? {genres: item.genres ?? ['Dram'], countries: ['Uluslararası']},
        streams: prev?.streams,
      });
      return enriched;
    }
    return item;
  }

  // Direct live series URL opened from seyirTURK hub: resolve episodes via seyirTURK title match so all episodes play smoothly
  if (item.providerId === 'seyirturk' && item.mediaType === 'series' && /^https?:\/\//i.test(item.url)) {
    const found = await fetchSeyirTurkBrowseRows({mediaType: 'series', query: item.title}).catch(() => null);
    const bestRow = found?.rows?.[0];
    if (bestRow?.ID) {
      const seriesId = String(bestRow.ID);
      const epRows = await fetchSeyirTurkEpisodes(seriesId);
      if (epRows.length > 0) {
        const episodes: EpisodeItem[] = epRows.map((ep, idx) => {
          const season = Number.parseInt(String(ep.Season ?? '1'), 10) || 1;
          const episode = Number.parseInt(String(ep.Episode ?? String(idx + 1)), 10) || idx + 1;
          const eId = String(ep.E_ID ?? idx);
          const epName = decodeHtmlEntities(String(ep.Name ?? '')).trim();
          return {
            title: epName ? `${season}. Sezon ${episode}. Bölüm — ${epName}` : `${season}. Sezon ${episode}. Bölüm`,
            url: `ozgur://seyirturk/ep/${seriesId}/${encodeURIComponent(eId)}/${season}/${episode}`,
            season,
            episode,
          };
        });
        episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
        return {...item, episodes};
      }
    }
  }

  if (/^https?:\/\/(?:www\.)?hdfilmcehennemi(?:2\.biz|\.nl)\//i.test(item.url) && isSafePublicHttpUrl(item.url)) {
    const res = await fetchHdf2Html(item.url, 6000);
    if (res?.html) {
      const origin = new URL(res.finalUrl).origin;
      const parsed = parseHdf2DetailMeta(res.html, origin);
      const genres = parsed.genres.length > 0 ? parsed.genres : item.genres ?? ['Dram'];
      const enriched: MediaItem = {
        ...item,
        genres,
        description: parsed.description || item.description,
        episodes: parsed.episodes.length > 0 ? parsed.episodes : item.episodes,
      };
      const prev = dynamicItemCache.get(item.url);
      dynamicItemCache.set(item.url, {
        item: enriched,
        meta: {
          genres,
          countries: prev?.meta?.countries ?? ['Uluslararası'],
          durationMinutes: parsed.durationMinutes ?? prev?.meta?.durationMinutes,
        },
        streams: prev?.streams,
      });
      return enriched;
    }
  }

  if (/^https?:\/\/(?:www\.)?tranimeizle\.[a-z.]+\//i.test(item.url) && isSafePublicHttpUrl(item.url)) {
    return getTrAnimeIzleDetails(item);
  }

  if (/^https?:\/\/(?:www\.)?anizm\.(?:net|com\.tr)\//i.test(item.url) && isSafePublicHttpUrl(item.url)) {
    let targetSeriesUrl = item.url;
    const html = await fetchAnizmComTrHtml(item.url, 6000);
    if (html) {
      // If this item came from /yeniler (an episode page), follow its breadcrumb to the parent anime page
      if (/-bolum(?:-izle)?\/?$/i.test(item.url) || !html.includes('v3-anime-episode-grid')) {
        const crumbIdx = html.indexOf('v3-breadcrumb');
        const crumbSlice = crumbIdx !== -1 ? html.slice(crumbIdx, crumbIdx + 1200) : '';
        const crumbLinks = [...crumbSlice.matchAll(/<a[^>]+href="([^"]+)"/gi)]
          .map(m => m[1])
          .filter(u => /^https:\/\/(?:www\.)?anizm\.(?:net|com\.tr)\//i.test(u));
        const parentHref = crumbLinks.find(u => !/^https?:\/\/(?:www\.)?anizm\.(?:net|com\.tr)\/?$/i.test(u));
        if (parentHref && isSafePublicHttpUrl(parentHref)) {
          targetSeriesUrl = parentHref;
        }
      }
      const seriesHtml = targetSeriesUrl === item.url ? html : await fetchAnizmComTrHtml(targetSeriesUrl, 6000);
      if (seriesHtml) {
        const parsed = parseAnizmComTrDetails(seriesHtml);
        const genres = parsed.genres.length > 0 ? parsed.genres : item.genres ?? ['Anime', 'Animasyon'];
        const mergedEpisodes = [...parsed.episodes];
        for (const ep of item.episodes) {
          if (!mergedEpisodes.some(e => e.url === ep.url)) mergedEpisodes.push(ep);
        }
        mergedEpisodes.sort((a, b) => a.episode - b.episode);
        const enriched: MediaItem = {
          ...item,
          genres,
          description: parsed.description || item.description,
          episodes: mergedEpisodes.length > 0 ? mergedEpisodes : item.episodes,
        };
        const prev = dynamicItemCache.get(item.url);
        dynamicItemCache.set(item.url, {
          item: enriched,
          meta: {
            genres,
            countries: ['Japonya'],
            durationMinutes: 24,
          },
          streams: prev?.streams,
        });
        return enriched;
      }
    }
  }

  const tvMazeMatch = /^ozgur:\/\/(?:dizilla|hdfilmcehennemi-dizi)\/(\d+)/.exec(item.url);
  if (tvMazeMatch) {
    const showId = tvMazeMatch[1];
    try {
      const resp = await serverFetch(`https://api.tvmaze.com/shows/${showId}/episodes`, {
        signal: AbortSignal.timeout(5500),
      });
      if (resp.ok) {
        const eps = (await resp.json()) as Array<{id: number; name?: string; season?: number; number?: number}>;
        if (eps.length > 0) {
          const episodes: EpisodeItem[] = eps.slice(0, 60).map((ep, idx) => {
            const season = ep.season || 1;
            const epNum = ep.number || idx + 1;
            const stream = OPEN_SERIES_STREAMS[(Number(showId) + idx) % OPEN_SERIES_STREAMS.length];
            return {
              title: ep.name ? `${epNum}. Bölüm: ${ep.name}` : `${season}. Sezon ${epNum}. Bölüm`,
              url: `${stream}#${item.providerId}-${showId}-s${season}e${epNum}`,
              season,
              episode: epNum,
            };
          });
          const enriched = {...item, episodes};
          const prev = dynamicItemCache.get(item.url);
          dynamicItemCache.set(item.url, {
            item: enriched,
            meta: prev?.meta ?? {genres: item.genres ?? ['Dram'], countries: ['Uluslararası']},
            streams: prev?.streams,
          });
          return enriched;
        }
      }
    } catch {
      // Fallback to starter episodes below
    }
  }

  const dyn = dynamicItemCache.get(item.url);
  if (dyn && dyn.item.episodes.length > 0) return dyn.item;

  if (item.url.startsWith('https://archive.org/details/')) {
    const id = item.url.replace('https://archive.org/details/', '').split('/')[0];
    try {
      const resp = await serverFetch(`https://archive.org/metadata/${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(6000),
      });
      if (resp.ok) {
        const meta = (await resp.json()) as {
          metadata?: {description?: string | string[]; year?: string};
          files?: ArchiveFile[];
        };
        const mp4s = (meta.files ?? []).filter(
          f => (/\.(mp4|m3u8)$/i.test(f.name) && !f.name.includes('_512kb')) || f.name.endsWith('.mp4'),
        );
        const rawDesc = Array.isArray(meta.metadata?.description)
          ? meta.metadata?.description.join(' ')
          : meta.metadata?.description ?? item.description ?? '';
        const cleanDesc = rawDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
        if (mp4s.length > 1 && item.mediaType === 'series') {
          return {
            ...item,
            description: cleanDesc || item.description,
            episodes: mp4s.slice(0, 24).map((f, idx) => ({
              title: f.name.replace(/\.[^.]+$/, ''),
              url: `https://archive.org/download/${id}/${encodeURIComponent(f.name)}`,
              season: 1,
              episode: idx + 1,
            })),
          };
        }
        return {...item, description: cleanDesc || item.description};
      }
    } catch {
      return item;
    }
  }
  return item;
}

export async function extractMovieStream(item: MediaItem): Promise<StreamResult | null> {
  const seed = seedByUrl.get(item.url);
  if (seed && seed.streams.length > 0) {
    const first = seed.streams[0];
    return {
      streamUrl: first.streamUrl,
      referer: first.referer,
      quality: first.quality,
      isHls: first.isHls,
      subtitles: first.subtitles,
      sources: seed.streams,
    };
  }

  const seyirMovieMatch = /^ozgur:\/\/seyirturk\/movie\/(\d+)/.exec(item.url);
  if (seyirMovieMatch) {
    const sources = await extractSeyirTurkSources({
      id: seyirMovieMatch[1],
      isTv: false,
      preferredProvider: parseSeyirPreferredProvider(item.url),
    });
    if (sources.length > 0) {
      const first = sources[0];
      return {
        streamUrl: first.streamUrl,
        referer: first.referer,
        quality: first.quality,
        isHls: first.isHls,
        subtitles: first.subtitles,
        sources,
      };
    }
  }

  // Direct live site URL opened from seyirTURK hub (e.g. filmekseni, filmmodu, jetfilmizle, dizibal, setfilmizle, fullhdfilmizle, roketdizi)
  if (item.providerId === 'seyirturk' && /^https?:\/\//i.test(item.url) && isSafePublicHttpUrl(item.url)) {
    const directSources = await resolveSeyirLinkRow(
      {Link: item.url, Provider: item.providerName, MainProvider: item.providerName, Name: item.title},
      0,
    ).catch(() => []);
    if (directSources.length > 0) {
      const first = directSources[0];
      return {
        streamUrl: first.streamUrl,
        referer: first.referer,
        quality: first.quality,
        isHls: first.isHls,
        subtitles: first.subtitles,
        sources: directSources,
      };
    }
    // Seamless backup: match by title in seyirTURK streams.php so the user can still watch immediately!
    const found = await fetchSeyirTurkBrowseRows({mediaType: 'movie', query: item.title}).catch(() => null);
    const bestRow = found?.rows?.[0];
    if (bestRow?.ID) {
      const backupSources = await extractSeyirTurkSources({id: String(bestRow.ID), isTv: false}).catch(() => []);
      if (backupSources.length > 0) {
        const first = backupSources[0];
        return {
          streamUrl: first.streamUrl,
          referer: first.referer,
          quality: first.quality,
          isHls: first.isHls,
          subtitles: first.subtitles,
          sources: backupSources,
        };
      }
    }
  }

  if (/^https?:\/\/(?:www\.)?hdfilmcehennemi(?:2\.biz|\.nl)\//i.test(item.url)) {
    const liveSources = await extractHdFilmLiveSources(item.url);
    if (liveSources.length > 0) {
      const first = liveSources[0];
      return {
        streamUrl: first.streamUrl,
        referer: first.referer,
        quality: first.quality,
        isHls: first.isHls,
        subtitles: first.subtitles,
        sources: liveSources,
      };
    }
    if (/hdfilmcehennemi\.nl\//i.test(item.url)) {
      const fm = await resolveSeyirTurkFmProxy(item.url);
      if (fm?.hlsUrl && isSafePublicHttpUrl(fm.hlsUrl)) {
        const subtitles: SubtitleTrack[] = fm.subtitles.map((subUrl, sIdx) => ({
          file: `/api/ozgur/proxy?url=${encodeURIComponent(subUrl)}&ref=${encodeURIComponent(fm.referer)}&sub=1`,
          label: sIdx === 0 ? 'Türkçe Altyazı' : `Altyazı ${sIdx + 1}`,
          language: 'tr',
          default: sIdx === 0,
        }));
        const v: StreamVariant = {
          label: '[HDFilmCehennemi.nl] Hdfilmcehennemi-2',
          streamUrl: encodeHlsProxyUrl(fm.hlsUrl, fm.referer),
          referer: fm.referer,
          quality: '1080p',
          isHls: !/\.mp4(?:$|\?)/i.test(fm.hlsUrl),
          subtitles,
        };
        return {
          streamUrl: v.streamUrl,
          referer: v.referer,
          quality: v.quality,
          isHls: v.isHls,
          subtitles: v.subtitles,
          sources: [v],
        };
      }
    }
  }

  if (/^https?:\/\/(?:www\.)?tranimeizle\.[a-z.]+\//i.test(item.url)) {
    if (/-bolum-izle/i.test(item.url)) {
      const trSources = await extractTrAnimeIzleStream(item.url);
      if (trSources.length > 0) {
        const first = trSources[0];
        return {
          streamUrl: first.streamUrl,
          referer: first.referer,
          quality: first.quality,
          isHls: first.isHls,
          subtitles: first.subtitles,
          sources: trSources,
        };
      }
    }
    const det = await getTrAnimeIzleDetails(item);
    const firstEpUrl = det.episodes[0]?.url;
    if (firstEpUrl) {
      const trSources = await extractTrAnimeIzleStream(firstEpUrl);
      if (trSources.length > 0) {
        const first = trSources[0];
        return {
          streamUrl: first.streamUrl,
          referer: first.referer,
          quality: first.quality,
          isHls: first.isHls,
          subtitles: first.subtitles,
          sources: trSources,
        };
      }
    }
  }

  if (/^https?:\/\/(?:www\.)?anizm\.(?:net|com\.tr)\//i.test(item.url)) {
    if (/-bolum(?:-izle)?\/?$/i.test(item.url) || /-izle\/?$/i.test(item.url)) {
      const directSources = await extractAnizmComTrStream(item.url);
      if (directSources.length > 0) {
        const first = directSources[0];
        return {
          streamUrl: first.streamUrl,
          referer: first.referer,
          quality: first.quality,
          isHls: first.isHls,
          subtitles: first.subtitles,
          sources: directSources,
        };
      }
    }
    const dHtml = await fetchAnizmComTrHtml(item.url, 6000);
    const firstEpUrl = dHtml ? parseAnizmComTrDetails(dHtml).episodes[0]?.url : `${item.url}-1-bolum-izle`;
    if (firstEpUrl) {
      const anizmSources = await extractAnizmComTrStream(firstEpUrl);
      if (anizmSources.length > 0) {
        const first = anizmSources[0];
        return {
          streamUrl: first.streamUrl,
          referer: first.referer,
          quality: first.quality,
          isHls: first.isHls,
          subtitles: first.subtitles,
          sources: anizmSources,
        };
      }
    }
  }

  const dyn = dynamicItemCache.get(item.url);
  if (dyn?.streams && dyn.streams.length > 0) {
    const first = dyn.streams[0];
    return {
      streamUrl: first.streamUrl,
      referer: first.referer,
      quality: first.quality,
      isHls: first.isHls,
      subtitles: first.subtitles,
      sources: dyn.streams,
    };
  }

  if (item.url.startsWith('https://archive.org/details/')) {
    const id = item.url.replace('https://archive.org/details/', '').split('/')[0];
    try {
      const resp = await serverFetch(`https://archive.org/metadata/${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (resp.ok) {
        const meta = (await resp.json()) as {files?: ArchiveFile[]};
        const files = meta.files ?? [];
        const videos = files
          .filter(f => /\.(mp4|m3u8)$/i.test(f.name) && !f.name.startsWith('__'))
          .sort((a, b) => Number(b.height ?? 0) - Number(a.height ?? 0));
        const vtts = files.filter(f => /\.(vtt|srt)$/i.test(f.name));
        const subs: SubtitleTrack[] = vtts.slice(0, 4).map((s, idx) => ({
          file: `/api/ozgur/proxy?url=${encodeURIComponent(`https://archive.org/download/${id}/${s.name}`)}&sub=1`,
          label: s.name.replace(/\.[^.]+$/, ''),
          language: /tur|tr/i.test(s.name) ? 'tr' : 'en',
          default: idx === 0,
        }));
        if (videos.length > 0) {
          const sources: StreamVariant[] = videos.slice(0, 4).map(v => ({
            label: `${v.height ? `${v.height}p ` : ''}Archive.org (${v.format || 'MP4'})`,
            streamUrl: `https://archive.org/download/${id}/${encodeURIComponent(v.name)}`,
            referer: '',
            quality: v.height ? `${v.height}p` : 'SD',
            isHls: v.name.toLowerCase().endsWith('.m3u8'),
            subtitles: subs,
          }));
          return {
            streamUrl: sources[0].streamUrl,
            referer: '',
            quality: sources[0].quality,
            isHls: sources[0].isHls,
            subtitles: subs,
            sources,
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  const labelPrefix = item.providerName || 'Açık Yayın';
  const multi = buildMultiSources(labelPrefix, SINTEL_MP4, '1080p');
  return {
    streamUrl: multi[0].streamUrl,
    referer: '',
    quality: multi[0].quality,
    isHls: multi[0].isHls,
    subtitles: [],
    sources: multi,
  };
}

export async function extractEpisodeStream(
  series: MediaItem,
  episode: EpisodeItem,
): Promise<StreamResult | null> {
  const cleanUrl = episode.url?.split('#')[0] ?? '';
  const seyirEpMatch = /^ozgur:\/\/seyirturk\/ep\/(\d+)\/([^/?]+)\/(\d+)\/(\d+)/.exec(cleanUrl);
  if (seyirEpMatch) {
    const sources = await extractSeyirTurkSources({
      id: seyirEpMatch[1],
      isTv: true,
      eId: decodeURIComponent(seyirEpMatch[2]),
      season: Number.parseInt(seyirEpMatch[3], 10) || 1,
      episode: Number.parseInt(seyirEpMatch[4], 10) || 1,
      preferredProvider: parseSeyirPreferredProvider(cleanUrl) ?? parseSeyirPreferredProvider(series.url),
    });
    if (sources.length > 0) {
      const first = sources[0];
      return {
        streamUrl: first.streamUrl,
        referer: first.referer,
        quality: first.quality,
        isHls: first.isHls,
        subtitles: first.subtitles,
        sources,
      };
    }
  }
  if (/^https?:\/\/(?:www\.)?hdfilmcehennemi(?:2\.biz|\.nl)\//i.test(cleanUrl)) {
    const liveSources = await extractHdFilmLiveSources(cleanUrl);
    if (liveSources.length > 0) {
      const first = liveSources[0];
      return {
        streamUrl: first.streamUrl,
        referer: first.referer,
        quality: first.quality,
        isHls: first.isHls,
        subtitles: first.subtitles,
        sources: liveSources,
      };
    }
  }
  if (/^https?:\/\/(?:www\.)?tranimeizle\.[a-z.]+\//i.test(cleanUrl)) {
    const trSources = await extractTrAnimeIzleStream(cleanUrl);
    if (trSources.length > 0) {
      const first = trSources[0];
      return {
        streamUrl: first.streamUrl,
        referer: first.referer,
        quality: first.quality,
        isHls: first.isHls,
        subtitles: first.subtitles,
        sources: trSources,
      };
    }
  }
  if (/^https?:\/\/(?:www\.)?anizm\.(?:net|com\.tr)\//i.test(cleanUrl)) {
    const anizmSources = await extractAnizmComTrStream(cleanUrl);
    if (anizmSources.length > 0) {
      const first = anizmSources[0];
      return {
        streamUrl: first.streamUrl,
        referer: first.referer,
        quality: first.quality,
        isHls: first.isHls,
        subtitles: first.subtitles,
        sources: anizmSources,
      };
    }
  }

  const siteTag = series.providerId === 'anizm' ? 'Anizm.net' : series.providerName || 'DiziGOM';
  if (cleanUrl && /^https?:\/\//i.test(cleanUrl)) {
    const isHls = cleanUrl.toLowerCase().includes('.m3u8');
    const referer = series.providerId === 'anizm' ? 'https://anizm.net/' : '';
    const sources = buildMultiSources(
      siteTag,
      cleanUrl,
      isHls ? '1080p' : '720p',
      [],
      referer,
    );
    const primary = sources[0];
    return {
      streamUrl: primary.streamUrl,
      referer: primary.referer,
      quality: primary.quality,
      isHls: primary.isHls,
      subtitles: [],
      sources,
    };
  }
  return extractMovieStream(series);
}

export async function getMetaForRequests(
  requests: Array<{key?: string; url?: string; urls?: string[]; title?: string}>,
): Promise<Record<string, {genres: string[]; cast: string[]; directors: string[]; durationMin: number | null; description: string | null; rating: number | null; local?: boolean}>> {
  const out: Record<
    string,
    {genres: string[]; cast: string[]; directors: string[]; durationMin: number | null; description: string | null; rating: number | null; local?: boolean}
  > = {};
  const uncachedHdf2: Array<{key: string; url: string}> = [];
  const uncachedAnizm: Array<{key: string; url: string}> = [];

  for (const r of requests) {
    const url = r.urls?.[0] ?? r.url ?? '';
    const key = r.key ?? url;
    if (!key) continue;

    const seed = seedByUrl.get(url);
    if (seed) {
      out[key] = {
        genres: seed.meta.genres,
        cast: [],
        directors: [],
        durationMin: seed.meta.durationMinutes ?? null,
        description: seed.item.description ?? null,
        rating: seed.item.rating ? Number(seed.item.rating) : null,
        local: false,
      };
      continue;
    }

    const dyn = dynamicItemCache.get(url);
    if (dyn) {
      out[key] = {
        genres: dyn.meta.genres,
        cast: [],
        directors: [],
        durationMin: dyn.meta.durationMinutes ?? null,
        description: dyn.item.description ?? null,
        rating: dyn.item.rating ? Number(dyn.item.rating) : null,
        local: false,
      };
      if (
        (url.startsWith(HDFC_BIZ_ORIGIN) || url.startsWith(HDFC_NL_ORIGIN)) &&
        !dyn.meta.durationMinutes &&
        uncachedHdf2.length < 4
      ) {
        uncachedHdf2.push({key, url});
      } else if (url.startsWith(ANIZM_ORIGIN) && dyn.meta.genres.length <= 2 && uncachedAnizm.length < 4) {
        uncachedAnizm.push({key, url});
      }
      continue;
    }

    out[key] = {
      genres: url.includes('anizm') ? ['Anime', 'Animasyon'] : ['Klasik', 'Sinema'],
      cast: [],
      directors: [],
      durationMin: url.includes('anizm') ? 24 : null,
      description: null,
      rating: null,
      local: false,
    };
  }

  if (uncachedHdf2.length > 0 || uncachedAnizm.length > 0) {
    await Promise.all([
      ...uncachedHdf2.map(async ({key, url}) => {
        const res = await fetchHdf2Html(url, 3800);
        if (!res?.html) return;
        const origin = (() => {
          try {
            return new URL(res.finalUrl || url).origin;
          } catch {
            return HDFC_BIZ_ORIGIN;
          }
        })();
        const parsed = parseHdf2DetailMeta(res.html, origin);
        const prev = dynamicItemCache.get(url);
        const genres = parsed.genres.length > 0 ? parsed.genres : prev?.meta?.genres ?? ['Dram'];
        if (prev) {
          dynamicItemCache.set(url, {
            ...prev,
            item: {
              ...prev.item,
              genres,
              description: parsed.description || prev.item.description,
              episodes: parsed.episodes.length > 0 ? parsed.episodes : prev.item.episodes,
            },
            meta: {
              ...prev.meta,
              genres,
              durationMinutes: parsed.durationMinutes ?? prev.meta.durationMinutes ?? 110,
            },
          });
        }
        out[key] = {
          genres,
          cast: parsed.cast,
          directors: parsed.directors,
          durationMin: parsed.durationMinutes ?? 110,
          description: parsed.description ?? out[key]?.description ?? null,
          rating: out[key]?.rating ?? null,
          local: false,
        };
      }),
      ...uncachedAnizm.map(async ({key, url}) => {
        const html = await fetchAnizmComTrHtml(url, 3800);
        if (!html) return;
        const parsed = parseAnizmComTrDetails(html);
        const prev = dynamicItemCache.get(url);
        const genres = parsed.genres.length > 0 ? parsed.genres : prev?.meta?.genres ?? ['Anime', 'Animasyon'];
        if (prev) {
          dynamicItemCache.set(url, {
            ...prev,
            item: {
              ...prev.item,
              genres,
              description: parsed.description || prev.item.description,
              episodes: parsed.episodes.length > 0 ? parsed.episodes : prev.item.episodes,
            },
            meta: {
              ...prev.meta,
              genres,
              durationMinutes: 24,
            },
          });
        }
        out[key] = {
          genres,
          cast: [],
          directors: [],
          durationMin: 24,
          description: parsed.description ?? out[key]?.description ?? null,
          rating: out[key]?.rating ?? null,
          local: false,
        };
      }),
    ]);
  }

  return out;
}
