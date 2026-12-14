import type {ReactNode} from 'react';
import {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppShell} from '@astryxdesign/core/AppShell';
import {Divider} from '@astryxdesign/core/Divider';
import {BottomNav, BottomNavDivider, BottomNavItem} from './BottomNav';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {Banner} from '@astryxdesign/core/Banner';
import {Token} from '@astryxdesign/core/Token';
import {Button} from '@astryxdesign/core/Button';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import type {DropdownMenuOption} from '@astryxdesign/core/DropdownMenu';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {
  UsersThree,
  ArrowsClockwise,
  ArrowsLeftRight,
  CalendarBlank,
  Clock,
  DeviceMobile,
  DownloadSimple,
  UploadSimple,
  MagicWand,
  Screencast,
  BookmarkSimple,
  Heart,
  ChartBar,
  Broadcast,
  Planet,
  Sparkle,
  Star,
  Shuffle,
  EyeSlash,
  FilmReel,
  FilmSlate,
  GearSix,
  Keyboard,
  House,
  ImageSquare,
  ListBullets,
  MagnifyingGlass,
  Plus,
  SquaresFour,
  Television,
  DotsThreeOutline,
  SlidersHorizontal,
  UserSwitch,
} from '@phosphor-icons/react';

import modern from './modern.module.css';

import type {MediaItem} from './api';
import {api, canUseNativeProviderVerification, errorText, openNativeProviderVerification} from './api';
import {useIptvConfig} from './iptvStore';
import {playDownload} from './downloads';
import {openWatchTogether} from './watchTogether';
import {useActiveProfile} from './profiles';
import type {DownloadItem} from './downloads';
import {isLocal} from './local';
import {RandomDialog} from './RandomDialog';
import {ensureTmdbLanguage} from './artwork';
import {useOzgurceizle} from './useOzgurceizle';
import {hideSplash} from './splash';
import {reloadSettings, useSettings, withoutHiddenProviders} from './settings';
import {useT} from './i18n';
import {fold, ratingOf, yearOf} from './robot';
import {GENRES, genresOf, metaOf, useMetaVersion} from './meta';
import {MediaGrid} from './MediaGrid';
import {Discover, isAnime, isAnimeOnly, isArchiveItem, isDocumentaryOrArchive} from './Discover';
import {ProfileNavItem} from './ProfileSwitcher';
import {AppContextMenu} from './ContextMenu';
import {switchProfile} from './profiles';
import {ContentRobot} from './ContentRobot';
import {SeriesDialog} from './SeriesDialog';
import {SourcePicker} from './SourcePicker';
import {CastBar} from './CastDialog';
import {resumePosition} from './history';
import {ListNameDialog} from './ListMenu';
import {providerDisplayName} from './sourceNames';
// Oynatıcı ve canlı TV ilk açılışta gerekmez; kullanılınca yüklenir.
const Player = lazy(() => import('./Player').then(m => ({default: m.Player})));
const LiveTv = lazy(() => import('./LiveTv').then(m => ({default: m.LiveTv})));
const IptvLibrary = lazy(() => import('./IptvLibrary').then(m => ({default: m.IptvLibrary})));
const PanicSettings = lazy(() => import('./PanicSettings').then(m => ({default: m.PanicSettings})));
const QualitySettings = lazy(() => import('./QualitySettings').then(m => ({default: m.QualitySettings})));
const StatsDialog = lazy(() => import('./StatsDialog').then(m => ({default: m.StatsDialog})));
const TransferDialog = lazy(() => import('./TransferDialog').then(m => ({default: m.TransferDialog})));
const YoutubeDialog = lazy(() => import('./YoutubeDialog').then(m => ({default: m.YoutubeDialog})));
const TmdbSettings = lazy(() => import('./TmdbSettings').then(m => ({default: m.TmdbSettings})));
const DetailPage = lazy(() => import('./DetailPage').then(m => ({default: m.DetailPage})));
const PersonPage = lazy(() => import('./PersonPage').then(m => ({default: m.PersonPage})));
const WatchTogetherDialog = lazy(() => import('./WatchTogetherDialog').then(m => ({default: m.WatchTogetherDialog})));
import {PersonCard, matchCatalog} from './TmdbCards';
import {usePeopleSearch} from './tmdbData';
import {Carousel} from '@astryxdesign/core/Carousel';
import type {TmdbTitle} from './TmdbCards';
import type {TmdbRef} from './artwork';
const TvPageDialog = lazy(() => import('./TvPageDialog').then(m => ({default: m.TvPageDialog})));
const SettingsDialog = lazy(() => import('./SettingsDialog').then(m => ({default: m.SettingsDialog})));
const ShortcutsDialog = lazy(() => import('./ShortcutsDialog').then(m => ({default: m.ShortcutsDialog})));
const WizardDialog = lazy(() => import('./DiscoveryDialogs').then(m => ({default: m.WizardDialog})));
const CalendarDialog = lazy(() => import('./DiscoveryDialogs').then(m => ({default: m.CalendarDialog})));
const WhatsNew = lazy(() => import('./DiscoveryDialogs').then(m => ({default: m.WhatsNew})));
const DownloadsDialog = lazy(() => import('./DiscoveryDialogs').then(m => ({default: m.DownloadsDialog})));
const RemoteControlDialog = lazy(() => import('./DiscoveryDialogs').then(m => ({default: m.RemoteControlDialog})));
const CsvImportDialog = lazy(() => import('./CsvImport').then(m => ({default: m.CsvImportDialog})));
import {listenRemoteSearch, listenVoiceSearch} from './remoteControl';
import {checkFollowedPeople} from './personFollow';
import {notifyNewEpisodes, notifyNow} from './notify';
import {takeDueReminders} from './liveExtras';
import {useToast} from '@astryxdesign/core/Toast';
import {ListDropDrawer} from './ListDropDrawer';
import {clearRecentSearches, useRecentSearches} from './recentSearches';
import {initTvPage} from './cast';
import {qualityLabel, useMaxVideoHeight} from './quality';
import {hasNativePlayer} from './nativePlayer';
import {initPanicShortcut, usePanicShortcut} from './panic';
import {FAVORITES_ID, WATCH_LATER_ID, addToList, createList, deleteList, isBuiltInList, listItems, removeFromList, renameList, useLists} from './lists';

type BrowseSection = 'discover' | 'all' | 'movie' | 'series' | 'anime' | 'docs' | 'live' | 'iptv';
/** A browse section, or one of the user's lists (`list:<id>`). */
type Section = BrowseSection | `list:${string}`;

// Bu modül profil seçildikten sonra yüklenir: o profilin kişisel ayarlarını oku.
reloadSettings();

const SEARCH_DEBOUNCE_MS = 450;

/** Search / grid filters. Dub info is only known once a title's sources are resolved, so the closest filter is "several sources" (usually dub + subtitles). */
const YEAR_FILTERS = [
  {value: 'all', label: 'Her yıl'},
  {value: String(new Date().getFullYear() - 1), label: `${new Date().getFullYear() - 1} ve sonrası`},
  {value: '2020', label: '2020 ve sonrası'},
  {value: '2010', label: '2010 ve sonrası'},
  {value: '2000', label: '2000 ve sonrası'},
  {value: 'old', label: '2000 öncesi'},
];
const RATING_FILTERS = [
  {value: '0', label: 'Her puan'},
  {value: '6', label: 'IMDb 6+'},
  {value: '7', label: 'IMDb 7+'},
  {value: '8', label: 'IMDb 8+'},
];
const SORT_OPTIONS = [
  {value: 'default', label: 'Önerilen sıralama'},
  {value: 'newest', label: 'Yeni çıkanlar'},
  {value: 'rating', label: 'En yüksek puan'},
  {value: 'oldest', label: 'En eskiler'},
  {value: 'title', label: 'Ada göre'},
];
/** Süre sitelerin sayfalarından okunur; henüz okunmamış içerik süre filtresinde görünmez. */
const DURATION_FILTERS = [
  {value: 'all', label: 'Her süre'},
  {value: 'short', label: '90 dk altı'},
  {value: 'mid', label: '90–120 dk'},
  {value: 'long', label: '2 saatten uzun'},
];
const LANGUAGE_FILTERS = [
  {value: 'all', label: 'Tümü'},
  {value: 'tr', label: 'Türkçe'},
  {value: 'en', label: 'İngilizce'},
  {value: 'ko', label: 'Korece'},
  {value: 'ja', label: 'Japonca'},
  {value: 'es', label: 'İspanyolca'},
  {value: 'fr', label: 'Fransızca'},
];
const TMDB_ARTWORK_CACHE_KEY = 'ozgurceizle:tmdb-artwork:v3';

function normalizeArtworkKey(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function readOriginalLanguages(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(TMDB_ARTWORK_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, {o?: string}>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.o === 'string' && v.o) out[k] = v.o.toLowerCase();
    }
    return out;
  } catch {
    return {};
  }
}
/** Üst üste açılan sayfalar: içerik, kataloğda olmayan yapım, kişi. */
type Page =
  | {kind: 'item'; item: MediaItem}
  | {kind: 'title'; ref: TmdbRef; title: string}
  | {kind: 'person'; id: number};

/** Below this width the top menu shows icons only. */
const NARROW_QUERY = '(max-width: 900px)';
const PHONE_QUERY = '(max-width: 560px)';

export function App() {
  const t = useT();
  const isNarrow = useMediaQuery(NARROW_QUERY, false);
  const isPhone = useMediaQuery(PHONE_QUERY, false);
  // Sade mod (varsayılan): akış platformu kadar az düğme. Araçlar Gelişmiş modda.
  const {advancedMode: advanced, showSiteNames, hiddenProviders} = useSettings();
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isTmdbOpen, setIsTmdbOpen] = useState(false);
  const [pages, setPages] = useState<Page[]>([]);
  const zs = useOzgurceizle();
  const {
    providers, catalog, results, isLoading, isSearching, error, activeQuery,
    loadPopular, runSearch, clearSearch, series, setSeries, busyUrl, loadingEpisodeUrl,
    player, setPlayer, openMovie, playEpisode,
  } = zs;
  // Vitrinin ilk içerikleri gelince (ya da hata çıkınca) açılış ekranı kalkar.
  useEffect(() => {
    if (!isLoading || catalog.length > 0) hideSplash();
  }, [isLoading, catalog.length]);

  const [section, setSection] = useState<Section>('discover');
  const hasIptv = useIptvConfig().lists.length > 0;
  const [providerFilter, setProviderFilter] = useState('all');
  const [feedMode, setFeedMode] = useState<'popular' | 'latest' | 'recommended'>('popular');
  const [latestItems, setLatestItems] = useState<MediaItem[]>([]);
  const [isLatestLoading, setIsLatestLoading] = useState(false);
  const [recommendedItems, setRecommendedItems] = useState<MediaItem[]>([]);
  const [isRecommendedLoading, setIsRecommendedLoading] = useState(false);
  const [extraPages, setExtraPages] = useState<MediaItem[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [hasMorePages, setHasMorePages] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [cfNotice, setCfNotice] = useState<{
    providerId: string;
    hasCookie: boolean;
    hasDirectCookie?: boolean;
    cfBlocked: boolean;
    activeOrigin?: string;
    seyirTurkVip?: boolean;
  } | null>(null);
  const [yearFilter, setYearFilter] = useState('all');
  const [ratingFilter, setRatingFilter] = useState('0');
  const [sortOrder, setSortOrder] = useState('default');
  const [multiOnly, setMultiOnly] = useState(false);
  const [genreFilter, setGenreFilter] = useState('all');
  const [durationFilter, setDurationFilter] = useState('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'local' | 'foreign'>('all');
  const [languageFilter, setLanguageFilter] = useState('all');
  const metaVersion = useMetaVersion();
  // "Yerli" veya orijinal dil seçilince TMDB'de dil bilgisi olmayan içeriklere bakılır; geldikçe liste yenilenir.
  const [langVersion, setLangVersion] = useState(0);
  useEffect(() => {
    if (originFilter === 'all' && languageFilter === 'all') return undefined;
    let timer: number | undefined;
    const stop = ensureTmdbLanguage(catalog, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setLangVersion(v => v + 1), 400);
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, [originFilter, languageFilter, catalog]);
  const originalLanguages = useMemo(
    () => (languageFilter === 'all' ? {} : readOriginalLanguages()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [languageFilter, langVersion],
  );
  // Sade moda dönünce yalnız Gelişmiş modda görünen süzgeçler sıfırlanır; görünmeyen bir süzgeç listeyi daraltmasın.
  useEffect(() => {
    if (advanced) return;
    setYearFilter('all');
    setRatingFilter('0');
    setMultiOnly(false);
    setOriginFilter('all');
    setDurationFilter('all');
    setLanguageFilter('all');
  }, [advanced]);

  const loadLatest = useCallback(
    async (forceRefresh = false) => {
      setIsLatestLoading(true);
      try {
        const targetProvider = providerFilter !== 'all' ? providerFilter : section === 'anime' ? 'anizm' : 'all';
        const list = await api.latest(targetProvider, forceRefresh);
        setLatestItems(withoutHiddenProviders(list, hiddenProviders));
      } catch {
        setLatestItems([]);
      } finally {
        setIsLatestLoading(false);
      }
    },
    [providerFilter, section, hiddenProviders],
  );

  const loadRecommended = useCallback(
    async (forceRefresh = false) => {
      setIsRecommendedLoading(true);
      try {
        const targetProvider = providerFilter !== 'all' ? providerFilter : section === 'anime' ? 'anizm' : 'all';
        const list = await api.recommended(targetProvider, forceRefresh);
        setRecommendedItems(withoutHiddenProviders(list, hiddenProviders));
      } catch {
        setRecommendedItems([]);
      } finally {
        setIsRecommendedLoading(false);
      }
    },
    [providerFilter, section, hiddenProviders],
  );

  const isAnizmContext =
    providerFilter === 'anizm' ||
    providerFilter === 'tranimeizle' ||
    (providerFilter === 'all' && section === 'anime');
  const effectiveFeedMode: 'popular' | 'latest' | 'recommended' =
    feedMode === 'latest' || (isAnizmContext && sortOrder === 'newest') ? 'latest' : feedMode;

  useEffect(() => {
    if (effectiveFeedMode === 'latest') void loadLatest(false);
    else if (effectiveFeedMode === 'recommended') void loadRecommended(false);
  }, [effectiveFeedMode, loadLatest, loadRecommended]);

  useEffect(() => {
    setExtraPages([]);
    setCurrentPage(1);
    setHasMorePages(section !== 'live' && section !== 'iptv' && !section.startsWith('list:'));
    setIsLoadingMore(false);
  }, [section, providerFilter, effectiveFeedMode]);

  useEffect(() => {
    const targetProvider =
      providerFilter === 'hdfilmcehennemi' || providerFilter === 'anizm'
        ? providerFilter
        : section === 'anime'
          ? 'anizm'
          : null;
    if (!targetProvider) {
      setCfNotice(null);
      return;
    }
    let cancelled = false;
    void api.providerStatus(targetProvider).then(st => {
      if (!cancelled) setCfNotice(st);
    });
    return () => {
      cancelled = true;
    };
  }, [providerFilter, section, feedMode, catalog.length]);

  useEffect(() => {
    const onSessionUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{providerId?: string}>).detail;
      const pid = detail?.providerId || 'hdfilmcehennemi';
      void api.providerStatus(pid).then(st => {
        if (providerFilter === pid || (providerFilter === 'all' && pid === 'hdfilmcehennemi')) {
          setCfNotice(st);
        }
      });
      void loadPopular(true);
      if (effectiveFeedMode === 'latest') void loadLatest(true);
      else if (effectiveFeedMode === 'recommended') void loadRecommended(true);
    };
    window.addEventListener('ozgur:provider-session-updated', onSessionUpdated);
    return () => window.removeEventListener('ozgur:provider-session-updated', onSessionUpdated);
  }, [providerFilter, effectiveFeedMode, loadPopular, loadLatest, loadRecommended]);

  const loadMorePages = useCallback(async () => {
    if (isLoadingMore || !hasMorePages) return;
    const nextPage = currentPage + 1;
    setIsLoadingMore(true);
    try {
      const more = await api.page({
        section: section.startsWith('list:') ? 'all' : section,
        provider: providerFilter,
        mode: effectiveFeedMode,
        page: nextPage,
      });
      const visible = withoutHiddenProviders(more, hiddenProviders);
      if (visible.length === 0) {
        setHasMorePages(false);
      } else {
        setExtraPages(prev => {
          const seen = new Set(prev.map(p => p.url));
          const appended = visible.filter(v => !seen.has(v.url));
          if (appended.length === 0) setHasMorePages(false);
          return [...prev, ...appended];
        });
        setCurrentPage(nextPage);
      }
    } catch {
      setHasMorePages(false);
    } finally {
      setIsLoadingMore(false);
    }
  }, [isLoadingMore, hasMorePages, currentPage, section, providerFilter, effectiveFeedMode, hiddenProviders]);
  const hasFilters =
    yearFilter !== 'all' ||
    ratingFilter !== '0' ||
    multiOnly ||
    genreFilter !== 'all' ||
    originFilter !== 'all' ||
    durationFilter !== 'all' ||
    languageFilter !== 'all';
  const byFilters = useCallback(
    (item: MediaItem) => {
      const year = yearOf(item);
      if (yearFilter === 'old' && !(year > 0 && year < 2000)) return false;
      if (yearFilter !== 'all' && yearFilter !== 'old' && year < Number(yearFilter)) return false;
      if (ratingOf(item) < Number(ratingFilter)) return false;
      if (multiOnly && item.alternateMatches.length === 0) return false;
      if (genreFilter !== 'all' && !genresOf(item).includes(genreFilter)) return false;
      if (durationFilter !== 'all') {
        const minutes = metaOf(item)?.durationMin ?? 0;
        if (!minutes) return false;
        if (durationFilter === 'short' && minutes > 90) return false;
        if (durationFilter === 'mid' && (minutes <= 90 || minutes > 120)) return false;
        if (durationFilter === 'long' && minutes <= 120) return false;
      }
      if (originFilter !== 'all' && isLocal(item) !== (originFilter === 'local')) return false;
      if (languageFilter !== 'all') {
        const key = `${item.mediaType}|${normalizeArtworkKey(item.originalTitle || item.title)}|${item.year ?? ''}`;
        const lang = originalLanguages[key] ?? (isLocal(item) ? 'tr' : null);
        if (lang !== languageFilter) return false;
      }
      return true;
    },
    // metaVersion / langVersion: re-filter as genres and TMDB languages arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [yearFilter, ratingFilter, multiOnly, genreFilter, originFilter, durationFilter, languageFilter, originalLanguages, metaVersion, langVersion],
  );
  const [query, setQuery] = useState('');
  const lists = useLists();
  const panic = usePanicShortcut();
  const [isPanicOpen, setIsPanicOpen] = useState(false);
  const [isQualityOpen, setIsQualityOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [isTvPageOpen, setIsTvPageOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const activeProfile = useActiveProfile();
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isRandomOpen, setIsRandomOpen] = useState(false);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isDownloadsOpen, setIsDownloadsOpen] = useState(false);
  const [autoSaveIds, setAutoSaveIds] = useState<string[]>([]);
  const [isRemoteOpen, setIsRemoteOpen] = useState(false);
  const [watchTogetherTitle, setWatchTogetherTitle] = useState<string | null | undefined>(undefined);
  const showToast = useToast();
  useEffect(() => {
    const onWatchOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<{title?: string | null}>).detail;
      setWatchTogetherTitle(detail?.title ?? null);
    };
    const onDownloadsOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<{autoSaveId?: string}>).detail;
      if (detail?.autoSaveId) {
        const id = detail.autoSaveId;
        setAutoSaveIds(prev => (prev.includes(id) ? prev : [...prev, id]));
      }
      setIsDownloadsOpen(true);
    };
    window.addEventListener('ozgur:watch-together-open', onWatchOpen);
    window.addEventListener('ozgur:downloads-open', onDownloadsOpen);
    return () => {
      window.removeEventListener('ozgur:watch-together-open', onWatchOpen);
      window.removeEventListener('ozgur:downloads-open', onDownloadsOpen);
    };
  }, []);
  // Android TV sesli arama (`ozgurceizle:voice`) ve LAN telefon kumandasından gelen arama komutları.
  useEffect(() => {
    const applySpokenQuery = (spoken: string) => {
      setPages([]);
      setIsSearchOpen(true);
      setQuery(spoken);
      void runSearch(spoken);
    };
    const stopVoice = listenVoiceSearch(applySpokenQuery);
    const stopRemote = listenRemoteSearch(applySpokenQuery);
    return () => {
      stopVoice();
      stopRemote();
    };
  }, [runSearch]);
  // Takip edilen oyuncu / yönetmenlerin kataloğa yeni düşen yapımları (açılıştan biraz sonra).
  const hasCatalog = catalog.length > 0;
  useEffect(() => {
    if (!hasCatalog) return undefined;
    const timer = window.setTimeout(() => {
      void checkFollowedPeople(catalog).then(found => {
        for (const hit of found.slice(0, 3)) {
          const body = `${hit.person}: “${hit.item.title}” artık kaynaklarda`;
          showToast({body, uniqueID: `person-${hit.item.url}`});
          void notifyNewEpisodes(body);
        }
      });
    }, 12_000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasCatalog]);
  // Program hatırlatıcıları: başlamadan 5 dakika önce (uygulama açıkken).
  useEffect(() => {
    const check = () => {
      for (const reminder of takeDueReminders()) {
        const minutes = Math.max(0, Math.round((reminder.start - Date.now() / 1000) / 60));
        const body = `${reminder.channelName}: “${reminder.title}” ${minutes > 0 ? `${minutes} dakika sonra başlıyor` : 'başlıyor'}`;
        showToast({body, uniqueID: `reminder-${reminder.channelId}-${reminder.start}`});
        void notifyNow(body);
      }
    };
    check();
    const timer = window.setInterval(check, 30_000);
    return () => window.clearInterval(timer);
  }, [showToast]);
  useEffect(() => initTvPage(), []);
  const maxHeight = useMaxVideoHeight();
  // The quality cap applies to Android's native player.
  const hasQualitySetting = hasNativePlayer();
  useEffect(() => initPanicShortcut(), []);
  const [naming, setNaming] = useState<
    null | {mode: 'new'; withItem: MediaItem | null} | {mode: 'rename'; id: string; name: string}
  >(null);
  const activeList = section.startsWith('list:') ? lists.find(l => `list:${l.id}` === section) ?? null : null;
  // A deleted list falls back to Discover.
  useEffect(() => {
    if (section.startsWith('list:') && !activeList) setSection('discover');
  }, [section, activeList]);
  const [isEditingList, setIsEditingList] = useState(false);
  useEffect(() => setIsEditingList(false), [section]);
  const activeListItems = useMemo(() => (activeList ? listItems(activeList, catalog) : []), [activeList, catalog]);

  // Debounced search as the user types.
  useEffect(() => {
    if (query.trim() === activeQuery) return;
    const t = window.setTimeout(() => void runSearch(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [query, activeQuery, runSearch]);

  const byProvider = useCallback(
    (item: MediaItem) =>
      providerFilter === 'all' ||
      item.providerId === providerFilter ||
      item.alternateMatches.some(m => m.providerId === providerFilter),
    [providerFilter],
  );

  const isSearchView = activeQuery.length > 0;
  const sortMediaList = useCallback(
    (list: MediaItem[]) => {
      if (sortOrder === 'default') return list;
      return [...list].sort((a, b) => {
        if (sortOrder === 'newest') {
          if (effectiveFeedMode === 'latest') {
            const ta = a.addedDate ? Date.parse(a.addedDate) || 0 : 0;
            const tb = b.addedDate ? Date.parse(b.addedDate) || 0 : 0;
            if (tb !== ta) return tb - ta;
          }
          return (yearOf(b) || 0) - (yearOf(a) || 0);
        }
        if (sortOrder === 'oldest') return (yearOf(a) || 9999) - (yearOf(b) || 9999);
        if (sortOrder === 'rating') return ratingOf(b) - ratingOf(a);
        return fold(a.title).localeCompare(fold(b.title), 'tr');
      });
    },
    [sortOrder, effectiveFeedMode],
  );
  const mergedPool = useMemo(() => {
    const baseSource =
      effectiveFeedMode === 'latest'
        ? latestItems
        : effectiveFeedMode === 'recommended'
          ? recommendedItems
          : catalog;
    if (extraPages.length === 0) return baseSource;
    const seen = new Set(baseSource.map(i => i.url));
    return [...baseSource, ...extraPages.filter(i => !seen.has(i.url))];
  }, [effectiveFeedMode, latestItems, recommendedItems, catalog, extraPages]);

  const gridItems = useMemo(() => {
    const baseSource = isSearchView ? results : mergedPool;
    const filtered = baseSource.filter(item => {
      if (!isSearchView && section === 'docs') return isDocumentaryOrArchive(item) && byProvider(item) && byFilters(item);
      if (!isSearchView && section === 'anime') return isAnime(item) && byProvider(item) && byFilters(item);
      if (!isSearchView && (section === 'movie' || section === 'series')) {
        const isPureArchiveOrDoc =
          providerFilter === 'all' &&
          item.providerId !== 'hdfilmcehennemi' &&
          isArchiveItem(item);
        if (item.mediaType !== section || isPureArchiveOrDoc || isAnimeOnly(item)) return false;
      }
      return byProvider(item) && byFilters(item);
    });
    return sortMediaList(filtered);
  }, [isSearchView, results, mergedPool, section, providerFilter, byProvider, byFilters, sortMediaList]);
  const discoverItems = useMemo(() => {
    return sortMediaList(mergedPool.filter(item => byProvider(item) && byFilters(item)));
  }, [mergedPool, byProvider, byFilters, sortMediaList]);
  const genreOptions = useMemo(() => {
    const baseSet = new Set<string>(GENRES);
    for (const item of mergedPool) {
      if (!byProvider(item)) continue;
      for (const g of genresOf(item)) baseSet.add(g);
    }
    return [
      {value: 'all', label: 'Her tür'},
      ...Array.from(baseSet).map(g => ({value: g, label: g})),
    ];
  }, [mergedPool, byProvider, metaVersion]);

  const visibleProviders = useMemo(
    () => providers.filter(p => !hiddenProviders.includes(p.id)),
    [providers, hiddenProviders],
  );
  const providerOptions = useMemo(
    () => [
      {value: 'all', label: `Tüm siteler (${visibleProviders.length})`},
      ...visibleProviders.map(p => ({value: p.id, label: providerDisplayName(p, showSiteNames)})),
    ],
    [visibleProviders, showSiteNames],
  );

  const searchBox = useRef<HTMLElement | null>(null);
  // Alt menüdeki "Ara": arama kutusu sayfanın en üstünde açılır, imleç içine girer.
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const openSettings = useCallback(() => setIsSettingsOpen(true), []);
  const openSearch = useCallback(() => {
    setIsSearchOpen(true);
    setSearchFocusTick(n => n + 1);
  }, []);
  // Kutu çizildikten sonra: sayfa başa kayar, imleç kutuya girer.
  useEffect(() => {
    if (!searchFocusTick) return;
    document.getElementById('astryx-app-shell-main')?.scrollTo({top: 0, behavior: 'smooth'});
    searchBox.current?.querySelector('input')?.focus();
  }, [searchFocusTick]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (player || series) return;
      const target = e.target as HTMLElement | null;
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || Boolean(target?.isContentEditable);
      if (e.key === '?' && !typing) {
        e.preventDefault();
        setIsShortcutsOpen(true);
        return;
      }
      if (e.key === '/' && !typing) {
        e.preventDefault();
        setIsSearchOpen(true);
        window.setTimeout(() => searchBox.current?.querySelector('input')?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player, series]);

  const scrollToTop = () => {
    const reset = () => {
      const main = document.getElementById('astryx-app-shell-main');
      if (main) main.scrollTo({top: 0, behavior: 'auto'});
      window.scrollTo({top: 0, behavior: 'auto'});
    };
    reset();
    window.requestAnimationFrame(reset);
  };

  const goTo = (next: Section) => {
    setPages([]);
    setSeries(null);
    setIsSearchOpen(false);
    setSection(next);
    setQuery('');
    clearSearch();
    if (next === 'movie' && (providerFilter === 'anizm' || providerFilter === 'tranimeizle' || providerFilter === 'dizilla' || providerFilter === 'belgesel' || providerFilter === 'archive')) {
      setProviderFilter('all');
    } else if (next === 'series' && (providerFilter === 'anizm' || providerFilter === 'tranimeizle' || providerFilter === 'youtube' || providerFilter === 'blender')) {
      setProviderFilter('all');
    } else if (next === 'anime' && (providerFilter === 'dizilla' || providerFilter === 'hdfilmcehennemi' || providerFilter === 'belgesel' || providerFilter === 'youtube')) {
      setProviderFilter('all');
    } else if (next === 'docs' && providerFilter !== 'all' && providerFilter !== 'belgesel' && providerFilter !== 'archive') {
      setProviderFilter('all');
    }
    if ((next === 'movie' || next === 'series') && (genreFilter === 'Anime' || genreFilter === 'Belgesel')) {
      setGenreFilter('all');
    }
    scrollToTop();
  };
  const selectProvider = (nextId: string) => {
    setProviderFilter(nextId);
    if ((nextId === 'anizm' || nextId === 'tranimeizle') && (section === 'movie' || section === 'series' || section === 'docs')) {
      setSection('anime');
    } else if (nextId === 'dizilla' && (section === 'movie' || section === 'anime' || section === 'docs')) {
      setSection('series');
    } else if (nextId === 'hdfilmcehennemi' && section === 'anime') {
      setSection('movie');
    }
    scrollToTop();
  };

  // Sites search descriptions too, so a result may not carry the query in its
  // title at all. Say so instead of presenting it as a match.
  const noTitleMatch = useMemo(() => {
    if (!isSearchView || results.length === 0) return false;
    const words = fold(activeQuery).split(/[^a-z0-9]+/).filter(w => w.length >= 3);
    if (words.length === 0) return false;
    return !results.some(r => {
      const titles = [r.title, r.originalTitle ?? '', ...r.alternateMatches.map(a => a.title)].map(fold);
      return titles.some(t => words.some(w => t.includes(w)));
    });
  }, [isSearchView, results, activeQuery]);
  const openDetail = useCallback((item: MediaItem) => setPages([{kind: 'item', item}]), []);
  const pushPage = (page: Page) => setPages(stack => [...stack, page].slice(-12));
  const openTitle = (title: TmdbTitle) => {
    const match = matchCatalog(catalog, title);
    pushPage(match ? {kind: 'item', item: match} : {kind: 'title', ref: {id: title.id, type: title.type}, title: title.title});
  };
  const searchFor = (text: string) => {
    setPages([]);
    setQuery(text);
    void runSearch(text);
  };
  /** Vitrindeki Oynat: film doğrudan kaynak seçimine, dizi kendi sayfasına. */
  const playOrOpen = (item: MediaItem) => (item.mediaType === 'series' ? openDetail(item) : void openMovie(item));
  const topPage = pages[pages.length - 1] ?? null;
  /** İçerik sayfasındaki tür etiketi: o türün bütün içerikleri. */
  const openGenre = (genre: string) => {
    setPages([]);
    setQuery('');
    clearSearch();
    setSection('all');
    setGenreFilter(genre);
  };
  const people = usePeopleSearch(activeQuery);

  const showDiscover = section === 'discover' && !isSearchView;
  const isFilteredDiscover =
    showDiscover && (providerFilter !== 'all' || feedMode !== 'popular' || hasFilters || sortOrder !== 'default');
  const showList = activeList !== null && !isSearchView;
  const showLive = section === 'live' && !isSearchView;
  const showIptv = section === 'iptv' && !isSearchView;
  /** Pages with their own toolbar (no catalog filters or count). */
  const isOwnPage = showLive || showIptv;
  const selectedProviderObj = visibleProviders.find(p => p.id === providerFilter) ?? null;
  const selectedProviderLabel = selectedProviderObj ? providerDisplayName(selectedProviderObj, showSiteNames) : '';
  const sectionTitles: Record<BrowseSection, string> = {
    discover: t('nav.home'),
    all: t('nav.allTitles'),
    movie: t('nav.movies'),
    series: t('nav.series'),
    anime: 'Anime',
    docs: 'Belgesel & NASA',
    live: t('nav.live'),
    iptv: 'IPTV Arşivi',
  };
  const feedModeLabel =
    feedMode === 'latest'
      ? 'En Son Yüklenenler'
      : feedMode === 'recommended'
        ? providerFilter === 'hdfilmcehennemi'
          ? 'Tavsiye Filmler'
          : 'Tavsiye Edilenler'
        : null;
  const heading = isSearchView
    ? `“${activeQuery}” ${t('search.resultsSuffix')}`
    : activeList
      ? activeList.name
      : isFilteredDiscover
        ? [selectedProviderLabel || 'Tüm Siteler', feedModeLabel, genreFilter !== 'all' ? genreFilter : null].filter(Boolean).join(' • ')
        : [sectionTitles[section as BrowseSection], selectedProviderLabel || null, feedModeLabel, genreFilter !== 'all' ? genreFilter : null]
            .filter(Boolean)
            .join(' • ');
  const count = isFilteredDiscover
    ? discoverItems.length
    : showDiscover
      ? discoverItems.length
      : showList
        ? activeListItems.length
        : gridItems.length;
  const busy =
    isLoading ||
    isSearching ||
    (effectiveFeedMode === 'latest' && isLatestLoading) ||
    (effectiveFeedMode === 'recommended' && isRecommendedLoading);
  const refresh = () =>
    isSearchView
      ? void runSearch(activeQuery)
      : effectiveFeedMode === 'latest'
        ? void loadLatest(true)
        : effectiveFeedMode === 'recommended'
          ? void loadRecommended(true)
          : void loadPopular(true);

  const isSearchVisible = isSearchOpen || query.length > 0;
  const recentSearches = useRecentSearches();
  const listMenuItems: DropdownMenuOption[] = [
    ...lists.map(list => ({
      id: list.id,
      label: list.name,
      icon: <Icon icon={list.id === WATCH_LATER_ID ? BookmarkSimple : list.id === FAVORITES_ID ? Heart : ListBullets} />,
      endContent: list.entries.length > 0 ? String(list.entries.length) : undefined,
      onClick: () => goTo(`list:${list.id}`),
    })),
    {type: 'divider'},
    {id: 'new', label: t('nav.newList'), icon: <Icon icon={Plus} />, onClick: () => setNaming({mode: 'new', withItem: null})},
  ];
  const settingsItems: DropdownMenuOption[] = [
    {id: 'settings', label: t('action.settings'), icon: <Icon icon={GearSix} />, onClick: () => setIsSettingsOpen(true)},
    {id: 'shortcuts', label: t('action.shortcuts'), icon: <Icon icon={Keyboard} />, endContent: '?', onClick: () => setIsShortcutsOpen(true)},
    {id: 'wizard', label: t('action.wizard'), icon: <Icon icon={MagicWand} />, onClick: () => setIsWizardOpen(true)},
    {id: 'calendar', label: t('action.calendar'), icon: <Icon icon={CalendarBlank} />, onClick: () => setIsCalendarOpen(true)},
    {id: 'stats', label: t('action.stats'), icon: <Icon icon={ChartBar} />, onClick: () => setIsStatsOpen(true)},
    {id: 'transfer', label: t('action.transfer'), icon: <Icon icon={ArrowsLeftRight} />, onClick: () => setIsTransferOpen(true)},
    {id: 'import', label: t('action.import'), icon: <Icon icon={UploadSimple} />, onClick: () => setIsImportOpen(true)},
    {id: 'downloads', label: 'İndirilenler', icon: <Icon icon={DownloadSimple} />, onClick: () => setIsDownloadsOpen(true)},
    {
      id: 'remote',
      label: 'Telefon Kumandası',
      icon: <Icon icon={DeviceMobile} />,
      onClick: () => setIsRemoteOpen(true),
    },
    {id: 'tvpage', label: t('action.tvPage'), icon: <Icon icon={Screencast} />, onClick: () => setIsTvPageOpen(true)},
    {id: 'tmdb', label: t('action.tmdb'), icon: <Icon icon={ImageSquare} />, onClick: () => setIsTmdbOpen(true)},
    ...(hasQualitySetting
      ? [{id: 'quality', label: t('action.quality'), icon: <Icon icon={FilmReel} />, endContent: qualityLabel(maxHeight), onClick: () => setIsQualityOpen(true)}]
      : []),
    ...(panic.isAvailable
      ? [{id: 'panic', label: t('action.panic'), icon: <Icon icon={EyeSlash} />, endContent: panic.shortcut ?? t('action.panicOff'), onClick: () => setIsPanicOpen(true)}]
      : []),
    {type: 'divider'},
    {id: 'refresh', label: t('action.refresh'), icon: <Icon icon={ArrowsClockwise} />, onClick: refresh},
  ];

  /** İndirilenlerden oynat: dosya yerel vekilden (Range destekli) açılır, internet gerekmez. */
  const playOffline = async (item: DownloadItem) => {
    try {
      const {videoUrl, subtitles} = await playDownload(item.id);
      const subs = subtitles.map((s, i) => ({
        file: s.url,
        label: s.label,
        language: s.language,
        default: i === subtitles.findIndex(x => /^tr|türk/i.test(`${x.language} ${x.label}`)),
      }));
      const variant = {label: 'İndirilen dosya', streamUrl: videoUrl, referer: '', quality: item.quality ?? '', isHls: false, subtitles: subs};
      setIsDownloadsOpen(false);
      setIsSettingsOpen(false);
      setPlayer({title: item.title, mediaUrl: videoUrl, stream: {...variant, sources: [variant]}, item: null, series: null, episode: null, startIndex: 0});
    } catch (err) {
      showToast({body: `Oynatılamadı: ${errorText(err)}`, type: 'error', uniqueID: 'offline-play'});
    }
  };

  // Eski dişli menüsündeki araçlar artık Ayarlar sayfasında ("Araçlar").
  const settingsTools = settingsItems.flatMap(item =>
    'id' in item && item.id !== 'settings' && 'onClick' in item && item.onClick
      ? [{
          id: String(item.id),
          label: String(item.label),
          icon: item.icon as ReactNode,
          endContent: typeof item.endContent === 'string' ? item.endContent : undefined,
          onClick: item.onClick as () => void,
        }]
      : [],
  );

  const bottomSection = (target: BrowseSection, label: string, icon: typeof House) => (
    <BottomNavItem
      key={target}
      label={label}
      icon={icon}
      isSelected={section === target && !isSearchView}
      onClick={() => goTo(target)}
    />
  );
  // Telefonda alt çubuğa sığmayanlar "Daha fazla" menüsünde.
  const phoneMoreItems: DropdownMenuOption[] = [
    {id: 'anime', label: 'Anime', icon: <Icon icon={Sparkle} />, onClick: () => goTo('anime')},
    {id: 'all', label: t('nav.all'), icon: <Icon icon={SquaresFour} />, onClick: () => goTo('all')},
    {id: 'downloads', label: 'İndirilenler', icon: <Icon icon={DownloadSimple} />, onClick: () => setIsDownloadsOpen(true)},
    {type: 'divider'},
    ...(advanced
      ? ([
          {id: 'docs', label: 'Belgesel & NASA', icon: <Icon icon={Planet} />, onClick: () => goTo('docs')},
          {id: 'live', label: t('nav.live'), icon: <Icon icon={Broadcast} />, onClick: () => goTo('live')},
          ...(hasIptv ? [{id: 'iptv', label: 'IPTV Arşivi', icon: <Icon icon={FilmReel} />, onClick: () => goTo('iptv')}] : []),
          {type: 'divider'},
          {id: 'random', label: t('action.random'), icon: <Icon icon={Shuffle} />, isDisabled: catalog.length === 0, onClick: () => setIsRandomOpen(true)},
          {id: 'party', label: 'Birlikte İzle', icon: <Icon icon={UsersThree} />, onClick: () => openWatchTogether()},
          {type: 'divider'},
        ] as DropdownMenuOption[])
      : []),
    {id: 'profile', label: 'Profil değiştir', icon: <Icon icon={UserSwitch} />, onClick: switchProfile},
    {id: 'settings', label: t('action.settings'), icon: <Icon icon={GearSix} />, onClick: () => setIsSettingsOpen(true)},
  ];

  const activeFilterCount =
    Number(yearFilter !== 'all') +
    Number(ratingFilter !== '0') +
    Number(multiOnly) +
    Number(genreFilter !== 'all') +
    Number(originFilter !== 'all') +
    Number(durationFilter !== 'all') +
    Number(languageFilter !== 'all') +
    Number(sortOrder !== 'default');

  return (
    <AppShell contentPadding={isNarrow ? 3 : 6}>
      <div className={modern.shellWrap}>
      <VStack gap={4}>
        <header className={modern.topHeader}>
          <div
            className={modern.brandGroup}
            onClick={() => goTo('discover')}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') goTo('discover');
            }}
            role="button"
            tabIndex={0}>
            <div className={modern.brandMark} aria-hidden="true">Öİ</div>
            <div className={modern.brandText}>
              <span className={modern.brandTitle}>Özgürce İzle</span>
              <span className={modern.brandSub}>
                {selectedProviderLabel || 'Tüm Kaynaklar'} ·{' '}
                {effectiveFeedMode === 'latest'
                  ? isAnizmContext
                    ? 'Yeni Bölümler'
                    : 'Son Yüklenenler'
                  : effectiveFeedMode === 'recommended'
                    ? 'Tavsiyeler'
                    : 'Popüler'}
              </span>
            </div>
          </div>
          <div className={modern.quickActions}>
            <button
              type="button"
              className={`${modern.iconPill} ${isSearchVisible ? modern.iconPillActive : ''}`}
              onClick={openSearch}
              aria-label={t('search.label')}
              title={t('search.label')}>
              <Icon icon={MagnifyingGlass} size="sm" />
              <span className={modern.iconPillLabel}>{t('search.label')}</span>
            </button>
            {!isOwnPage && !showList && (
              <button
                type="button"
                className={`${modern.iconPill} ${isFiltersOpen || activeFilterCount > 0 ? modern.iconPillActive : ''}`}
                onClick={() => setIsFiltersOpen(v => !v)}
                aria-label="Filtreler"
                title="Filtreler">
                <Icon icon={SlidersHorizontal} size="sm" />
                <span className={modern.iconPillLabel}>Filtrele</span>
                {activeFilterCount > 0 && <span className={modern.pillBadge}>{activeFilterCount}</span>}
              </button>
            )}
            <button
              type="button"
              className={modern.iconPill}
              onClick={() => setIsDownloadsOpen(true)}
              aria-label="İndirilenler"
              title="İndirilenler">
              <Icon icon={DownloadSimple} size="sm" />
              <span className={modern.iconPillLabel}>İndirilenler</span>
            </button>
            <button
              type="button"
              className={modern.iconPill}
              onClick={refresh}
              aria-label={t('action.refresh')}
              title={t('action.refresh')}>
              <Icon icon={ArrowsClockwise} size="sm" />
            </button>
            <button
              type="button"
              className={modern.iconPill}
              onClick={() => setIsSettingsOpen(true)}
              aria-label={t('action.settings')}
              title={t('action.settings')}>
              <Icon icon={GearSix} size="sm" />
            </button>
          </div>
        </header>
        {isSearchVisible && (
          <StackItem ref={searchBox}>
            <div className={modern.searchCard}>
              <VStack gap={2}>
                <TextInput
                  label={t('search.label')}
                  isLabelHidden
                  type="search"
                  placeholder={t('search.placeholder')}
                  value={query}
                  onChange={setQuery}
                  onEnter={() => void runSearch(query)}
                  onBlur={() => query.length === 0 && !isSearchView && setIsSearchOpen(false)}
                  startIcon="search"
                  hasClear
                  width="100%"
                />
                {isSearchOpen && query.length === 0 && recentSearches.length > 0 && (
                  <HStack gap={2} wrap="wrap" vAlign="center">
                    <Text type="supporting" color="secondary">
                      {t('search.recent')}
                    </Text>
                    {recentSearches.map(q => (
                      <Button
                        key={q}
                        label={q}
                        aria-label={`${t('search.label')}: ${q}`}
                        variant="secondary"
                        size="sm"
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => {
                          setQuery(q);
                          void runSearch(q);
                        }}
                      />
                    ))}
                    <Button label={t('search.clear')} variant="ghost" size="sm" onMouseDown={e => e.preventDefault()} onClick={clearRecentSearches} />
                  </HStack>
                )}
              </VStack>
            </div>
          </StackItem>
        )}
        <CastBar />
        {error && <Banner status="error" title="İçerikler yüklenemedi" description={error} collapsible={false} />}
        {zs.offlineSince !== null && (
          <Banner
            status="warning"
            title="İnternet bağlantısı yok"
            description={`${new Date(zs.offlineSince).toLocaleDateString('tr-TR')} tarihinde kaydedilen liste gösteriliyor. Bağlantı gelince kendiliğinden yenilenir.`}
            collapsible={false}
          />
        )}
        {noTitleMatch && (
          <Banner
            status="info"
            title={`“${activeQuery}” için tam eşleşme bulunamadı`}
            description="Aşağıdakiler sitelerin açıklamalarına göre benzer bulduğu sonuçlar; aradığın içerik olmayabilir."
            collapsible={false}
          />
        )}
        {cfNotice &&
          !isOwnPage &&
          !showList &&
          ((cfNotice.providerId === 'hdfilmcehennemi' &&
            (!cfNotice.hasCookie ||
              cfNotice.cfBlocked ||
              (effectiveFeedMode === 'recommended' && !cfNotice.hasDirectCookie))) ||
            (cfNotice.providerId === 'anizm' && cfNotice.cfBlocked && !cfNotice.hasCookie)) && (
            <Banner
              status="info"
              title={
                cfNotice.providerId === 'anizm'
                  ? 'Anizm.net sunucu erişimi Cloudflare koruması altında'
                  : effectiveFeedMode === 'recommended' && !cfNotice.hasDirectCookie
                    ? 'HDFilmCehennemi.nl Tavsiye Filmler Doğrulaması'
                    : cfNotice.cfBlocked
                      ? 'HDFilmCehennemi.nl oturumu yenilenmeli'
                      : 'Doğrudan hdfilmcehennemi.nl bağlantısı'
              }
              description={
                cfNotice.providerId === 'anizm'
                  ? feedMode === 'latest'
                    ? 'Anizm.net /yeniler sayfasına şu an erişilemiyor; alternatif kaynak aktif. Doğrudan Anizm.net için oturum doğrulayabilirsin.'
                    : 'Şu an alternatif anime kaynağı gösteriliyor. Anizm.net doğrudan bağlantısı için oturum doğrulayabilirsin.'
                  : effectiveFeedMode === 'recommended' && !cfNotice.hasDirectCookie
                    ? 'Doğrudan hdfilmcehennemi.nl/category/tavsiye-filmler-izle6/ listesini göstermek için siteyi cihazında bir kez doğrula.'
                    : cfNotice.cfBlocked
                      ? 'hdfilmcehennemi.nl Cloudflare oturumunun süresi dolduğu için şu an yedek liste gösteriliyor. Yeniden doğrulayabilir veya Ayarlar → Siteler’den seyirTURK VIP hesabınla bağlanabilirsin.'
                      : 'Şu an yedek kaynak (hdfilmcehennemi2.biz) gösteriliyor. Doğrudan hdfilmcehennemi.nl için siteyi doğrula veya Ayarlar → Siteler’den seyirTURK VIP hesabınla giriş yap.'
              }
              collapsible={false}>
              <HStack gap={2} wrap="wrap">
                {canUseNativeProviderVerification() && (
                  <Button
                    label={
                      cfNotice.providerId === 'anizm'
                        ? 'Anizm.net Doğrula'
                        : effectiveFeedMode === 'recommended'
                          ? 'Tavsiye Filmler İçin Doğrula'
                          : 'HDFilmCehennemi.nl Doğrula'
                    }
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      openNativeProviderVerification(
                        cfNotice.providerId,
                        cfNotice.providerId === 'anizm'
                          ? 'https://anizm.net/'
                          : effectiveFeedMode === 'recommended'
                            ? 'https://www.hdfilmcehennemi.nl/category/tavsiye-filmler-izle6/'
                            : 'https://www.hdfilmcehennemi.nl/',
                      )
                    }
                  />
                )}
                <Button
                  label={cfNotice.providerId === 'hdfilmcehennemi' ? 'seyirTURK VIP Girişi' : 'Ayarlar → Siteler'}
                  size="sm"
                  variant="secondary"
                  onClick={() => setIsSettingsOpen(true)}
                />
              </HStack>
            </Banner>
          )}
        {!isOwnPage && !showList && (
          <div className={modern.pillRailWrap}>
            <div className={modern.pillRow} role="navigation" aria-label="Kategoriler ve Akış">
              <button
                type="button"
                className={`${modern.chip} ${section === 'discover' && !isSearchView ? modern.chipActive : ''}`}
                onClick={() => goTo('discover')}>
                <Icon icon={House} size="sm" />
                {t('nav.home')}
              </button>
              <button
                type="button"
                className={`${modern.chip} ${section === 'movie' && !isSearchView ? modern.chipActive : ''}`}
                onClick={() => goTo('movie')}>
                <Icon icon={FilmSlate} size="sm" />
                {t('nav.movies')}
              </button>
              <button
                type="button"
                className={`${modern.chip} ${section === 'series' && !isSearchView ? modern.chipActive : ''}`}
                onClick={() => goTo('series')}>
                <Icon icon={Television} size="sm" />
                {t('nav.series')}
              </button>
              <button
                type="button"
                className={`${modern.chip} ${section === 'anime' && !isSearchView ? modern.chipActive : ''}`}
                onClick={() => goTo('anime')}>
                <Icon icon={Sparkle} size="sm" />
                Anime
              </button>
              <button
                type="button"
                className={`${modern.chip} ${section === 'all' && !isSearchView ? modern.chipActive : ''}`}
                onClick={() => goTo('all')}>
                <Icon icon={SquaresFour} size="sm" />
                {t('nav.all')}
              </button>
              <span className={modern.pillDivider} aria-hidden="true" />
              <button
                type="button"
                className={`${modern.chip} ${effectiveFeedMode === 'popular' ? modern.chipActive : ''}`}
                onClick={() => {
                  setFeedMode('popular');
                  if (isAnizmContext && sortOrder === 'newest') setSortOrder('default');
                }}>
                <Icon icon={Sparkle} size="sm" />
                Popüler
              </button>
              <button
                type="button"
                className={`${modern.chip} ${effectiveFeedMode === 'latest' ? modern.chipActive : ''}`}
                onClick={() => setFeedMode('latest')}>
                <Icon icon={Clock} size="sm" />
                {isAnizmContext ? 'Yeni Bölümler' : 'En Son Yüklenenler'}
              </button>
              <button
                type="button"
                className={`${modern.chip} ${effectiveFeedMode === 'recommended' ? modern.chipActive : ''}`}
                onClick={() => {
                  setFeedMode('recommended');
                  if (isAnizmContext && sortOrder === 'newest') setSortOrder('default');
                }}>
                <Icon icon={Star} size="sm" />
                {providerFilter === 'hdfilmcehennemi' ? 'Tavsiye Filmler' : 'Tavsiye Edilenler'}
              </button>
            </div>
            <div className={modern.pillRow} role="region" aria-label="Kaynak Siteler">
              <button
                type="button"
                className={`${modern.chip} ${modern.chipSoft} ${providerFilter === 'all' ? modern.chipSoftActive : ''}`}
                onClick={() => selectProvider('all')}>
                {providerFilter === 'all' && <span className={modern.liveDot} aria-hidden="true" />}
                Tüm Siteler ({visibleProviders.length})
              </button>
              {visibleProviders.map(p => (
                <button
                  key={p.id}
                  type="button"
                  className={`${modern.chip} ${modern.chipSoft} ${providerFilter === p.id ? modern.chipSoftActive : ''}`}
                  onClick={() => selectProvider(p.id)}>
                  {providerFilter === p.id && <span className={modern.liveDot} aria-hidden="true" />}
                  {providerDisplayName(p, showSiteNames)}
                </button>
              ))}
            </div>
          </div>
        )}
        {(!showDiscover || isFilteredDiscover || !isOwnPage) && !isOwnPage && (
          <VStack gap={3}>
            {(!showDiscover || isFilteredDiscover || showList) && (
              <div className={modern.sectionHeaderBar}>
                <div className={modern.sectionTitleAccent}>
                  <span className={modern.sectionAccentBar} aria-hidden="true" />
                  <Heading level={2}>{heading}</Heading>
                  {!busy && !isOwnPage && <Token label={`${count} ${t('action.itemsCount')}`} size="sm" />}
                </div>
                <HStack gap={2} vAlign="center">
                  {showList && activeListItems.length > 0 && (
                    <Button
                      label={isEditingList ? t('action.done') : t('action.edit')}
                      variant={isEditingList ? 'primary' : 'ghost'}
                      onClick={() => setIsEditingList(v => !v)}
                    />
                  )}
                  {showList && !isBuiltInList(activeList.id) && (
                    <DropdownMenu
                      button={{label: 'Liste', variant: 'ghost'}}
                      alignment="end"
                      items={[
                        {
                          label: 'Yeniden adlandır',
                          onClick: () => setNaming({mode: 'rename', id: activeList.id, name: activeList.name}),
                        },
                        {
                          label: 'Listeyi sil',
                          variant: 'destructive',
                          onClick: () => {
                            deleteList(activeList.id);
                            goTo('discover');
                          },
                        },
                      ]}
                    />
                  )}
                </HStack>
              </div>
            )}
            {!showList && (isFiltersOpen || activeFilterCount > 0) && (
              <div className={modern.filterPanel}>
                <HStack gap={2} vAlign="center" wrap="wrap">
                  <Selector
                    label="Site"
                    isLabelHidden
                    width={190}
                    options={providerOptions}
                    value={providerFilter}
                    onChange={v => selectProvider(v ?? 'all')}
                  />
                  {advanced && (
                    <Selector
                      label="Yıl"
                      isLabelHidden
                      width={165}
                      options={YEAR_FILTERS}
                      value={yearFilter}
                      onChange={v => setYearFilter(v ?? 'all')}
                    />
                  )}
                  <Selector
                    label="Tür"
                    isLabelHidden
                    width={170}
                    options={genreOptions}
                    value={genreFilter}
                    onChange={v => setGenreFilter(v ?? 'all')}
                  />
                  {advanced && (
                    <Selector
                      label="Yapım"
                      isLabelHidden
                      width={150}
                      options={[
                        {value: 'all', label: 'Yerli ve yabancı'},
                        {value: 'local', label: 'Yerli'},
                        {value: 'foreign', label: 'Yabancı'},
                      ]}
                      value={originFilter}
                      onChange={v => setOriginFilter((v as 'all' | 'local' | 'foreign' | null) ?? 'all')}
                    />
                  )}
                  {advanced && (
                    <Selector
                      label="Orijinal dil"
                      isLabelHidden
                      width={150}
                      options={LANGUAGE_FILTERS}
                      value={languageFilter}
                      onChange={v => setLanguageFilter(v ?? 'all')}
                    />
                  )}
                  {advanced && (
                    <Selector
                      label="Süre"
                      isLabelHidden
                      width={155}
                      options={DURATION_FILTERS}
                      value={durationFilter}
                      onChange={v => setDurationFilter(v ?? 'all')}
                    />
                  )}
                  {advanced && (
                    <Selector
                      label="IMDb puanı"
                      isLabelHidden
                      width={150}
                      options={RATING_FILTERS}
                      value={ratingFilter}
                      onChange={v => setRatingFilter(v ?? '0')}
                    />
                  )}
                  <Selector
                    label="Sıralama"
                    isLabelHidden
                    width={175}
                    options={SORT_OPTIONS}
                    value={sortOrder}
                    onChange={v => setSortOrder(v ?? 'default')}
                  />
                  {advanced && (
                    <Switch
                      label="Dublaj ve altyazı seçenekli"
                      value={multiOnly}
                      onChange={setMultiOnly}
                    />
                  )}
                  {(hasFilters || sortOrder !== 'default') && (
                    <Button
                      label={t('action.clearFilters')}
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setYearFilter('all');
                        setRatingFilter('0');
                        setMultiOnly(false);
                        setGenreFilter('all');
                        setDurationFilter('all');
                        setOriginFilter('all');
                        setLanguageFilter('all');
                        setSortOrder('default');
                      }}
                    />
                  )}
                </HStack>
              </div>
            )}
          </VStack>
        )}
        {showIptv ? (
          <Suspense fallback={null}>
            <IptvLibrary busyUrl={busyUrl} onOpen={openDetail} />
          </Suspense>
        ) : showLive ? (
          <Suspense fallback={null}>
            <LiveTv onPlay={zs.playLive} />
          </Suspense>
        ) : showList && activeListItems.length === 0 ? (
          <EmptyState
            icon={<Icon icon={BookmarkSimple} size="lg" />}
            title="Bu liste boş"
            description="Bir filmin kaynak seçme penceresinde ya da dizi sayfasında “Listeye ekle” düğmesiyle ekleyebilirsin."
          />
        ) : showList ? (
          <MediaGrid
            items={activeListItems}
            isLoading={false}
            busyUrl={busyUrl}
            query=""
            onOpen={openDetail}
            onRetry={refresh}
            onRemove={isEditingList ? item => removeFromList(activeList.id, item) : undefined}
            removeLabel="Listeden çıkar"
          />
        ) : isFilteredDiscover ? (
          <MediaGrid
            items={discoverItems}
            isLoading={
              effectiveFeedMode === 'latest'
                ? isLatestLoading
                : effectiveFeedMode === 'recommended'
                  ? isRecommendedLoading
                  : isLoading
            }
            busyUrl={busyUrl}
            query=""
            onOpen={openDetail}
            onRetry={refresh}
            hasMore={hasMorePages}
            isLoadingMore={isLoadingMore}
            onLoadMore={() => void loadMorePages()}
          />
        ) : showDiscover ? (
          <Discover
            robot={advanced ? <ContentRobot catalog={catalog} busyUrl={busyUrl} onOpen={openDetail} /> : undefined}
            items={discoverItems}
            isLoading={isLoading}
            busyUrl={busyUrl}
            onOpen={openDetail}
            onPlay={playOrOpen}
            onRetry={refresh}
            onShowAll={target => goTo(target)}
          />
        ) : (
          <>
            {isSearchView && people.length > 0 && (
              <VStack gap={3}>
                <Heading level={3}>Kişiler</Heading>
                <Carousel gap={3} aria-label="Kişiler">
                  {people.map(person => (
                    <PersonCard
                      key={person.id}
                      id={person.id}
                      name={person.name}
                      role={[person.knownFor, ...person.titles].filter(Boolean).join(' • ')}
                      profilePath={person.profilePath}
                      onOpen={id => pushPage({kind: 'person', id})}
                    />
                  ))}
                </Carousel>
              </VStack>
            )}
            <MediaGrid
              items={gridItems}
              isLoading={
                isSearchView
                  ? isSearching
                  : effectiveFeedMode === 'latest'
                    ? isLatestLoading
                    : effectiveFeedMode === 'recommended'
                      ? isRecommendedLoading
                      : isLoading
              }
              busyUrl={busyUrl}
              query={activeQuery}
              onOpen={openDetail}
              onRetry={refresh}
              hasMore={!isSearchView && hasMorePages}
              isLoadingMore={isLoadingMore}
              onLoadMore={!isSearchView ? () => void loadMorePages() : undefined}
            />
          </>
        )}
      </VStack>
      </div>

      <Suspense fallback={null}>
        {isPanicOpen && <PanicSettings onClose={() => setIsPanicOpen(false)} />}
        {isQualityOpen && <QualitySettings onClose={() => setIsQualityOpen(false)} />}
        {isStatsOpen && <StatsDialog onClose={() => setIsStatsOpen(false)} />}
        {isTransferOpen && <TransferDialog onClose={() => setIsTransferOpen(false)} />}
        {isTmdbOpen && <TmdbSettings onClose={() => setIsTmdbOpen(false)} />}
      </Suspense>

      {/* Oynatıcı açıkken sayfalar gizlenir, kapanınca kaldığı yerden döner. */}
      {topPage && !player && topPage.kind !== 'person' && (
        <Suspense fallback={null}>
          <DetailPage
          key={pages.length + (topPage.kind === 'item' ? topPage.item.url : `${topPage.ref.type}:${topPage.ref.id}`)}
          item={topPage.kind === 'item' ? topPage.item : null}
          tmdbRef={topPage.kind === 'title' ? topPage.ref : null}
          fallbackTitle={topPage.kind === 'title' ? topPage.title : undefined}
          catalog={catalog}
          busyUrl={busyUrl}
          loadingEpisodeUrl={loadingEpisodeUrl}
          canGoBack={pages.length > 1}
          onBack={() => setPages(stack => stack.slice(0, -1))}
          onClose={() => setPages([])}
          onResolved={resolved =>
            setPages(stack =>
              stack.map(p => (p.kind === 'item' && p.item.url === resolved.url ? {kind: 'item', item: resolved} : p)),
            )
          }
          onPlayMovie={openMovie}
          onPlayEpisode={playEpisode}
          onOpenPerson={id => pushPage({kind: 'person', id})}
          onOpenTitle={openTitle}
          onSearch={searchFor}
          onOpenGenre={openGenre}
          />
        </Suspense>
      )}
      {topPage && !player && topPage.kind === 'person' && (
        <Suspense fallback={null}>
          <PersonPage
          key={`${pages.length}:${topPage.id}`}
          id={topPage.id}
          catalog={catalog}
          canGoBack={pages.length > 1}
          onBack={() => setPages(stack => stack.slice(0, -1))}
          onClose={() => setPages([])}
          onOpenTitle={openTitle}
          />
        </Suspense>
      )}
      <Suspense fallback={null}>
        {isTvPageOpen && <TvPageDialog onClose={() => setIsTvPageOpen(false)} />}
      </Suspense>
      {!player && <ListDropDrawer onNewList={item => setNaming({mode: 'new', withItem: item})} />}
      <Suspense fallback={null}>
        {isRandomOpen && (
        <RandomDialog
          catalog={catalog}
          isLoading={zs.isRandomLoading}
          onPlay={() => {
            setIsRandomOpen(false);
            void zs.playRandom();
          }}
          onClose={() => setIsRandomOpen(false)}
        />
      )}
      {isShortcutsOpen && <ShortcutsDialog onClose={() => setIsShortcutsOpen(false)} />}
        <AppContextMenu onSearch={player ? undefined : openSearch} onSettings={openSettings} />
        {isSettingsOpen && (
          <SettingsDialog
            providers={zs.providers}
            catalog={catalog}
            tools={settingsTools}
            onOpenParty={() => openWatchTogether()}
            onClose={() => setIsSettingsOpen(false)}
          />
        )}
        {isRemoteOpen && <RemoteControlDialog onClose={() => setIsRemoteOpen(false)} />}
        {isWizardOpen && !player && !topPage && (
          <WizardDialog catalog={catalog} busyUrl={busyUrl} onOpen={openDetail} onClose={() => setIsWizardOpen(false)} />
        )}
        {isCalendarOpen && !topPage && (
          <CalendarDialog
            onOpen={item => {
              setIsCalendarOpen(false);
              openDetail(catalog.find(c => c.url === item.url) ?? item);
            }}
            onClose={() => setIsCalendarOpen(false)}
          />
        )}
        {isImportOpen && <CsvImportDialog catalog={catalog} onClose={() => setIsImportOpen(false)} />}
        {watchTogetherTitle !== undefined && (
          <WatchTogetherDialog
            initialTitle={watchTogetherTitle}
            catalog={catalog}
            onClose={() => setWatchTogetherTitle(undefined)}
          />
        )}
        <WhatsNew />
      </Suspense>

      {naming && (
        <ListNameDialog
          title={naming.mode === 'new' ? 'Yeni liste' : 'Listeyi yeniden adlandır'}
          initialName={naming.mode === 'rename' ? naming.name : ''}
          confirmLabel={naming.mode === 'new' ? 'Oluştur' : 'Kaydet'}
          onConfirm={name => {
            if (naming.mode === 'rename') {
              renameList(naming.id, name);
              return;
            }
            const id = createList(name);
            if (naming.withItem) addToList(id, naming.withItem);
            else goTo(`list:${id}`);
          }}
          onClose={() => setNaming(null)}
        />
      )}

      {series && (
        <SeriesDialog
          item={series}
          currentEpisodeUrl={player?.episode?.url ?? null}
          onClose={() => setSeries(null)}
          onPlayEpisode={playEpisode}
          onPlayWhole={openMovie}
          onResolved={resolved => setSeries(resolved)}
        />
      )}

      {zs.youtube && <YoutubeDialog video={zs.youtube} onClose={zs.closeYoutube} />}

      {zs.picker && (
        <SourcePicker
          title={zs.picker.title}
          stream={zs.picker.stream}
          isLoading={zs.picker.isLoading}
          item={zs.picker.item}
          castStartAt={resumePosition(zs.picker.item, zs.picker.episode)}
          onChoose={zs.chooseSource}
          onClose={zs.closePicker}
        />
      )}

      {player && (
        <Suspense fallback={null}>
        <Player
          key={`${player.episode?.url ?? player.title}|${player.stream.streamUrl}`}
          title={player.title}
          mediaUrl={player.mediaUrl}
          stream={player.stream}
          series={player.series}
          episode={player.episode}
          historyItem={player.item}
          initialIndex={player.startIndex}
          randomStart={player.randomStart}
          onShuffle={player.randomStart ? () => void zs.playRandom(player.item?.url) : undefined}
          isShuffling={zs.isRandomLoading}
          onChannelStep={player.isLive ? zs.stepChannel : undefined}
          isLive={player.isLive}
          liveList={player.liveList}
          liveIndex={player.liveIndex}
          onLiveSelect={player.isLive ? channel => zs.playLive(channel, player.liveList ?? [channel]) : undefined}
          loadingEpisodeUrl={loadingEpisodeUrl}
          onEpisodeSelect={ep => player.series && void playEpisode(player.series, ep, true)}
          onClose={() => setPlayer(null)}
        />
        </Suspense>
      )}
      {isDownloadsOpen && (
        <Suspense fallback={null}>
          <DownloadsDialog
            autoSaveIds={autoSaveIds}
            onClose={() => setIsDownloadsOpen(false)}
            onPlay={item => void playOffline(item)}
          />
        </Suspense>
      )}
      {!player && (
        <BottomNav label={t('nav.menu')}>
          {bottomSection('discover', t('nav.home'), House)}
          {bottomSection('series', t('nav.series'), Television)}
          {bottomSection('movie', t('nav.movies'), FilmSlate)}
          {!isPhone && bottomSection('anime', 'Anime', Sparkle)}
          {advanced && !isPhone && bottomSection('docs', 'Belgesel', Planet)}
          {advanced && !isPhone && bottomSection('live', t('nav.live'), Broadcast)}
          {advanced && hasIptv && !isPhone && bottomSection('iptv', 'IPTV Arşivi', FilmReel)}
          {!isPhone && !isNarrow && bottomSection('all', t('nav.all'), SquaresFour)}
          <BottomNavDivider />
          <BottomNavItem
            label={t('search.label')}
            icon={MagnifyingGlass}
            isSelected={isSearchView || isSearchVisible}
            onClick={openSearch}
          />
          <DropdownMenu
            items={listMenuItems}
            placement="above"
            alignment="center"
            menuWidth={240}
            renderTrigger={props => (
              <BottomNavItem {...props} label={t('nav.lists')} icon={ListBullets} isSelected={Boolean(activeList) && !isSearchView} />
            )}
          />
          {!isPhone && <BottomNavDivider />}
          {!isPhone && advanced && (
            <BottomNavItem
              label={t('action.random')}
              icon={Shuffle}
              disabled={catalog.length === 0}
              onClick={() => setIsRandomOpen(true)}
            />
          )}
          {!isPhone && advanced && <BottomNavItem label="Birlikte" icon={UsersThree} onClick={() => openWatchTogether()} />}
          {!isPhone && <BottomNavItem label={t('action.settings')} icon={GearSix} onClick={() => setIsSettingsOpen(true)} />}
          {!isPhone && <ProfileNavItem />}
          {isPhone && (
            <DropdownMenu
              items={phoneMoreItems}
              placement="above"
              alignment="end"
              menuWidth={260}
              menuMaxHeight={520}
              renderTrigger={props => <BottomNavItem {...props} label="Daha fazla" icon={DotsThreeOutline} />}
            />
          )}
        </BottomNav>
      )}
    </AppShell>
  );
}
