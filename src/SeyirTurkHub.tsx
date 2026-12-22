import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Selector} from '@astryxdesign/core/Selector';
import {Banner} from '@astryxdesign/core/Banner';
import {Token} from '@astryxdesign/core/Token';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Icon} from '@astryxdesign/core/Icon';
import {
  ArrowsClockwise,
  CheckCircle,
  FilmSlate,
  Globe,
  LockKey,
  MagnifyingGlass,
  SignOut,
  Sparkle,
  Star,
  Tag,
  Television,
  X,
} from '@phosphor-icons/react';

import type {MediaItem, MediaType, SeyirTurkDirectory, SeyirTurkSiteEntry} from './api';
import {api, errorText} from './api';
import {MediaGrid} from './MediaGrid';
import modern from './modern.module.css';

interface SeyirTurkHubProps {
  busyUrl: string | null;
  onOpen: (item: MediaItem) => void;
}

const FEATURED_SITE_ORDER = [
  'hdfilmcehennemi',
  'filmekseni',
  'filmmodu',
  'jetfilmizle',
  'setfilmizleyin',
  'hfilmcehennemi-2',
  'hdfilmcehennemi-4',
  'sinezy',
  'hdfilmizle',
  'mavifilm',
  'filmmakinesi',
  'fullhdfilmizlesene',
  'webteizle',
  'dizilla',
  'dizibox',
  'dizibal',
  'roketdizi',
  'dizilab',
  'diziyou',
  'sezonlukdizi',
  'yabancidizi',
  'yabancidizibox',
  'unutulmazfilmler',
];

function sortSites(sites: SeyirTurkSiteEntry[]): SeyirTurkSiteEntry[] {
  return [...sites].sort((a, b) => {
    const ia = FEATURED_SITE_ORDER.indexOf(a.slug.toLowerCase());
    const ib = FEATURED_SITE_ORDER.indexOf(b.slug.toLowerCase());
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.name.localeCompare(b.name, 'tr');
  });
}

function readCachedDirectory(mediaType: MediaType): SeyirTurkDirectory | null {
  try {
    const raw = window.localStorage.getItem(`ozgur:seyir-dir:v1:${mediaType}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {at?: number; data?: SeyirTurkDirectory};
    if (parsed?.data && Array.isArray(parsed.data.sites) && parsed.data.sites.length > 0) {
      return parsed.data;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedDirectory(mediaType: MediaType, data: SeyirTurkDirectory): void {
  try {
    window.localStorage.setItem(`ozgur:seyir-dir:v1:${mediaType}`, JSON.stringify({at: Date.now(), data}));
  } catch {
    // ignore storage errors
  }
}

export function SeyirTurkHub({busyUrl, onOpen}: SeyirTurkHubProps) {
  const [mediaType, setMediaType] = useState<MediaType>('movie');
  const [directory, setDirectory] = useState<SeyirTurkDirectory | null>(() => readCachedDirectory('movie'));
  const [dirLoading, setDirLoading] = useState(() => !readCachedDirectory('movie'));
  const [dirError, setDirError] = useState<string | null>(null);

  const [selectedSite, setSelectedSite] = useState('all');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedGenre, setSelectedGenre] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');

  const [items, setItems] = useState<MediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [vipNotice, setVipNotice] = useState<string | null>(null);

  // Account / VIP login inline state
  const [status, setStatus] = useState<{
    loggedIn: boolean;
    username: string;
    vipActive: boolean;
    lastError: string | null;
  }>({loggedIn: false, username: '', vipActive: false, lastError: null});
  const loggedInRef = useRef(false);
  loggedInRef.current = status.loggedIn;
  const [showLoginForm, setShowLoginForm] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const requestIdRef = useRef(0);
  const searchMountedRef = useRef(false);
  const forceNextRefreshRef = useRef(false);

  // Sync account status on mount AND whenever user logs in/out from SettingsDialog!
  useEffect(() => {
    const syncStatus = (triggerReload: boolean) => {
      void api
        .seyirTurkStatus()
        .then(s => {
          setStatus({
            loggedIn: s.loggedIn,
            username: s.username,
            vipActive: s.vipActive,
            lastError: s.lastError,
          });
          if (s.username) setUsername(prev => prev || s.username);
          if (triggerReload) {
            forceNextRefreshRef.current = true;
            setReloadNonce(n => n + 1);
          }
        })
        .catch(() => undefined);
    };
    syncStatus(false);
    const onSessionUpdated = () => syncStatus(true);
    window.addEventListener('ozgur:provider-session-updated', onSessionUpdated);
    return () => window.removeEventListener('ozgur:provider-session-updated', onSessionUpdated);
  }, []);

  // Instant cached directory + background refresh + prefetch opposite mediaType
  useEffect(() => {
    let cancelled = false;
    const cached = readCachedDirectory(mediaType);
    if (cached) {
      setDirectory(cached);
      setDirLoading(false);
    } else {
      setDirLoading(true);
    }
    setDirError(null);
    api
      .seyirTurkDirectory(mediaType)
      .then(dir => {
        if (cancelled) return;
        if (dir.sites.length > 0 || dir.genres.length > 0) {
          setDirectory(dir);
          writeCachedDirectory(mediaType, dir);
        }
        // Silently warm the opposite tab's directory cache so Filmler <-> Diziler switch is 0ms!
        const other: MediaType = mediaType === 'movie' ? 'series' : 'movie';
        if (!readCachedDirectory(other)) {
          void api
            .seyirTurkDirectory(other)
            .then(otherDir => {
              if (otherDir.sites.length > 0) writeCachedDirectory(other, otherDir);
            })
            .catch(() => undefined);
        }
      })
      .catch(err => {
        if (cancelled) return;
        if (!cached) setDirError(errorText(err));
      })
      .finally(() => {
        if (!cancelled) setDirLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mediaType]);

  const sortedSites = useMemo(() => sortSites(directory?.sites ?? []), [directory?.sites]);

  const selectedSiteObj = useMemo(
    () => sortedSites.find(s => s.id === selectedSite) ?? null,
    [sortedSites, selectedSite],
  );
  const selectedSiteNameRef = useRef<string | undefined>(undefined);
  selectedSiteNameRef.current = selectedSiteObj?.name;

  const siteSelectorOptions = useMemo(
    () => [
      {value: 'all', label: `Tüm Siteler (${sortedSites.length})`},
      ...sortedSites.map(s => ({value: s.id, label: s.name})),
    ],
    [sortedSites],
  );

  const genreSelectorOptions = useMemo(
    () => [
      {value: 'all', label: 'Tüm Türler'},
      ...(directory?.genres ?? []).map(g => ({value: g.key, label: g.name})),
    ],
    [directory?.genres],
  );

  // Debounce search input without firing a redundant mount effect
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setActiveSearch(searchInput.trim());
    }, 320);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Browse catalog whenever filters / mediaType / search / explicit reload change (zero duplicate fetches!)
  const loadBrowse = useCallback(
    async (targetPage: number, append: boolean) => {
      const myReq = ++requestIdRef.current;
      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setBrowseError(null);
        setVipNotice(null);
      }

      try {
        const forceRefresh = !append && forceNextRefreshRef.current;
        if (forceRefresh) forceNextRefreshRef.current = false;
        const res = await api.seyirTurkBrowse({
          mediaType,
          site: selectedSite,
          siteName: selectedSiteNameRef.current,
          category: selectedCategory,
          genre: selectedGenre,
          query: activeSearch,
          page: targetPage,
          forceRefresh,
        });
        if (myReq !== requestIdRef.current) return;

        if (res.vipBlocked) {
          setVipNotice(
            res.message ||
              'Bu site veya kategori seyirTURK VIP oturumu gerektiriyor. Yukarıdan seyirTURK hesabınla giriş yapabilirsin.',
          );
          if (!loggedInRef.current) setShowLoginForm(true);
          if (!append) setItems([]);
          setHasMore(false);
          return;
        }

        setVipNotice(null);
        setPage(targetPage);
        setHasMore(res.hasMore);
        if (append) {
          setItems(prev => {
            const seen = new Set(prev.map(i => i.url));
            const next = [...prev];
            for (const it of res.items) {
              if (!seen.has(it.url)) {
                seen.add(it.url);
                next.push(it);
              }
            }
            return next;
          });
        } else {
          setItems(res.items);
        }
      } catch (err) {
        if (myReq !== requestIdRef.current) return;
        setBrowseError(errorText(err));
        if (!append) setItems([]);
      } finally {
        if (myReq === requestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [mediaType, selectedSite, selectedCategory, selectedGenre, activeSearch],
  );

  useEffect(() => {
    void loadBrowse(1, false);
  }, [loadBrowse, reloadNonce]);

  const switchMediaType = (next: MediaType) => {
    if (next === mediaType) return;
    setMediaType(next);
    setSelectedSite('all');
    setSelectedCategory('all');
    setSelectedGenre('all');
    setPage(1);
  };

  const handleLogin = async () => {
    if (!username.trim() || !password.trim()) {
      setAuthMsg('Kullanıcı adı ve şifre gerekli.');
      return;
    }
    setAuthBusy(true);
    setAuthMsg(null);
    try {
      const res = await api.seyirTurkLogin(username.trim(), password.trim());
      if (res.ok && res.status) {
        setStatus({
          loggedIn: res.status.loggedIn,
          username: res.status.username,
          vipActive: res.status.vipActive,
          lastError: res.status.lastError,
        });
        setPassword('');
        setShowLoginForm(false);
        setVipNotice(null);
        setAuthMsg(null);
        setReloadNonce(n => n + 1);
      } else {
        setAuthMsg(res.error || 'Giriş yapılamadı.');
      }
    } catch (err) {
      setAuthMsg(errorText(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    setAuthBusy(true);
    try {
      await api.seyirTurkLogout();
      setStatus({loggedIn: false, username: '', vipActive: false, lastError: null});
      setReloadNonce(n => n + 1);
    } finally {
      setAuthBusy(false);
    }
  };

  const resetFilters = () => {
    setSelectedSite('all');
    setSelectedCategory('all');
    setSelectedGenre('all');
    setSearchInput('');
    setActiveSearch('');
  };

  const activeCategoryName =
    (directory?.categories ?? []).find(c => c.key === selectedCategory)?.name ??
    (mediaType === 'series' ? 'Yeni Bölümü Çıkanlar' : 'Son Eklenenler');
  const activeGenreName = (directory?.genres ?? []).find(g => g.key === selectedGenre)?.name ?? null;
  const hasCustomFilter =
    selectedSite !== 'all' || selectedCategory !== 'all' || selectedGenre !== 'all' || activeSearch.length > 0;

  return (
    <VStack gap={3}>
      {/* Hero header & account status card */}
      <div className={modern.seyirHeroCard}>
        <div className={modern.seyirHeaderRow}>
          <div className={modern.seyirTitleBlock}>
            <span className={modern.seyirBadge}>seyirTURK</span>
            <div>
              <Heading level={2}>seyirTURK Tüm Siteler</Heading>
              <Text type="supporting" color="secondary">
                Yetişkin içerikler hariç {sortedSites.length || (mediaType === 'series' ? 31 : 38)}{' '}
                {mediaType === 'series' ? 'dizi' : 'film'} sitesi ve tüm kategoriler tek yerde
              </Text>
            </div>
          </div>

          <HStack gap={2} wrap="wrap" vAlign="center">
            <div className={modern.seyirSegment} role="tablist" aria-label="İçerik türü">
              <button
                type="button"
                role="tab"
                aria-selected={mediaType === 'movie'}
                className={`${modern.seyirSegBtn} ${mediaType === 'movie' ? modern.seyirSegBtnActive : ''}`}
                onClick={() => switchMediaType('movie')}>
                <Icon icon={FilmSlate} size="sm" />
                Filmler
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mediaType === 'series'}
                className={`${modern.seyirSegBtn} ${mediaType === 'series' ? modern.seyirSegBtnActive : ''}`}
                onClick={() => switchMediaType('series')}>
                <Icon icon={Television} size="sm" />
                Diziler
              </button>
            </div>

            {status.loggedIn ? (
              <HStack gap={1} vAlign="center">
                <span className={modern.seyirVipPill}>
                  <Icon icon={CheckCircle} size="sm" />
                  {status.username || 'VIP'}{status.vipActive ? ' · VIP' : ''}
                </span>
                <Button
                  label="Çıkış"
                  icon={<Icon icon={SignOut} size="sm" />}
                  variant="ghost"
                  size="sm"
                  isDisabled={authBusy}
                  onClick={() => void handleLogout()}
                />
              </HStack>
            ) : (
              <Button
                label={showLoginForm ? 'Kapat' : 'VIP Girişi Yap'}
                icon={<Icon icon={LockKey} size="sm" />}
                variant="primary"
                size="sm"
                onClick={() => setShowLoginForm(v => !v)}
              />
            )}

            <button
              type="button"
              className={modern.iconPill}
              onClick={() => {
                forceNextRefreshRef.current = true;
                setReloadNonce(n => n + 1);
              }}
              aria-label="Yenile"
              title="Yenile">
              <Icon icon={ArrowsClockwise} size="sm" />
            </button>
          </HStack>
        </div>

        {/* Inline VIP login form */}
        {showLoginForm && !status.loggedIn && (
          <div className={modern.seyirLoginBox}>
            <Text type="supporting" color="secondary">
              Tüm sitelere (Hdfilmcehennemi-2, Filmmakinesi, Filmmodu, Dizilla, Sezonlukdizi vb.) ve kategori
              filtrelerine erişmek için seyirTURK VIP hesabınla giriş yap.
            </Text>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <TextInput
                label="Kullanıcı adı"
                isLabelHidden
                placeholder="seyirTURK kullanıcı adı / e-posta"
                value={username}
                onChange={setUsername}
                onEnter={() => void handleLogin()}
                width={220}
              />
              <TextInput
                label="Şifre"
                isLabelHidden
                type="password"
                placeholder="Şifre"
                value={password}
                onChange={setPassword}
                onEnter={() => void handleLogin()}
                width={180}
              />
              <Button
                label={authBusy ? 'Giriş yapılıyor…' : 'Giriş Yap'}
                variant="primary"
                size="sm"
                isDisabled={authBusy}
                onClick={() => void handleLogin()}
              />
            </HStack>
            {authMsg && (
              <Text type="supporting" color="secondary">
                {authMsg}
              </Text>
            )}
          </div>
        )}

        {/* Search + quick jump dropdowns */}
        <div className={modern.seyirControlsRow}>
          <div className={modern.seyirSearchWrap}>
            <TextInput
              label="seyirTURK içinde ara"
              isLabelHidden
              type="search"
              placeholder={
                mediaType === 'series'
                  ? 'seyirTURK dizilerinde ara…'
                  : 'seyirTURK filmlerinde ara…'
              }
              value={searchInput}
              onChange={setSearchInput}
              onEnter={() => setActiveSearch(searchInput.trim())}
              startIcon="search"
              hasClear
              width="100%"
            />
          </div>
          <Selector
            label="Site seç"
            isLabelHidden
            width={210}
            options={siteSelectorOptions}
            value={selectedSite}
            onChange={v => {
              setSelectedSite(v ?? 'all');
              setPage(1);
            }}
          />
          <Selector
            label="Tür seç"
            isLabelHidden
            width={185}
            options={genreSelectorOptions}
            value={selectedGenre}
            onChange={v => {
              setSelectedGenre(v ?? 'all');
              setPage(1);
            }}
          />
        </div>
      </div>

      {/* Swipeable Pill Strips: Categories, Genres, and Sites */}
      <div className={modern.pillRailWrap}>
        {/* Row 1: Curated Categories */}
        <div className={modern.pillRow} role="region" aria-label="Kategoriler">
          {(directory?.categories ?? []).map(cat => (
            <button
              key={cat.key}
              type="button"
              className={`${modern.chip} ${selectedCategory === cat.key && !activeSearch ? modern.chipActive : ''}`}
              onClick={() => {
                setSelectedCategory(cat.key);
                setActiveSearch('');
                setSearchInput('');
                setPage(1);
              }}>
              <Icon icon={cat.key === 'foryou' || cat.key === 'fav' || cat.key === 'top' ? Star : Sparkle} size="sm" />
              {cat.name}
            </button>
          ))}
        </div>

        {/* Row 2: Genres (Bilim-Kurgu, Aksiyon, Dram, Dublaj, Altyazı...) */}
        <div className={modern.pillRow} role="region" aria-label="Türler">
          <button
            type="button"
            className={`${modern.chip} ${modern.chipSoft} ${selectedGenre === 'all' ? modern.chipSoftActive : ''}`}
            onClick={() => {
              setSelectedGenre('all');
              setPage(1);
            }}>
            <Icon icon={Tag} size="sm" />
            Tüm Türler
          </button>
          {(directory?.genres ?? []).map(g => (
            <button
              key={g.key}
              type="button"
              className={`${modern.chip} ${modern.chipSoft} ${selectedGenre === g.key ? modern.chipSoftActive : ''}`}
              onClick={() => {
                setSelectedGenre(g.key);
                setPage(1);
              }}>
              {g.name}
            </button>
          ))}
        </div>

        {/* Row 3: All non-adult Sites */}
        <div className={modern.pillRow} role="region" aria-label="seyirTURK Siteleri">
          <button
            type="button"
            className={`${modern.chip} ${modern.chipSoft} ${selectedSite === 'all' ? modern.chipSoftActive : ''}`}
            onClick={() => {
              setSelectedSite('all');
              setPage(1);
            }}>
            {selectedSite === 'all' && <span className={modern.liveDot} aria-hidden="true" />}
            <Icon icon={Globe} size="sm" />
            Tüm Siteler ({sortedSites.length})
          </button>
          {sortedSites.map(site => (
            <button
              key={site.id}
              type="button"
              className={`${modern.chip} ${modern.chipSoft} ${selectedSite === site.id ? modern.chipSoftActive : ''}`}
              onClick={() => {
                setSelectedSite(site.id);
                setPage(1);
              }}>
              {selectedSite === site.id && <span className={modern.liveDot} aria-hidden="true" />}
              {site.name}
            </button>
          ))}
        </div>
      </div>

      {/* Notices */}
      {status.loggedIn && !status.vipActive && status.lastError && (
        <Banner status="warning" title="seyirTURK VIP Durumu" description={status.lastError} collapsible={false} />
      )}
      {dirError && <Banner status="warning" title="Site listesi alınamadı" description={dirError} collapsible={false} />}
      {browseError && <Banner status="error" title="İçerik yüklenemedi" description={browseError} collapsible={false} />}
      {vipNotice && (
        <Banner status="info" title="seyirTURK VIP Erişimi Gerekli" description={vipNotice} collapsible={false}>
          <HStack gap={2} wrap="wrap">
            {!status.loggedIn && (
              <Button
                label="VIP Hesabı ile Giriş Yap"
                size="sm"
                variant="primary"
                onClick={() => setShowLoginForm(true)}
              />
            )}
            <Button
              label="Ücretsiz Popüler Listeye Dön"
              size="sm"
              variant="secondary"
              onClick={() => {
                setSelectedSite('all');
                setSelectedGenre('all');
                setSelectedCategory(mediaType === 'series' ? 'all' : 'pop');
              }}
            />
          </HStack>
        </Banner>
      )}

      {/* Active filter summary */}
      <div className={modern.sectionHeaderBar}>
        <div className={modern.sectionTitleAccent}>
          <span className={modern.sectionAccentBar} aria-hidden="true" />
          <Heading level={3}>
            {activeSearch
              ? `“${activeSearch}” araması`
              : [
                  selectedSiteObj ? selectedSiteObj.name : 'Tüm Siteler',
                  activeGenreName || activeCategoryName,
                ].join(' · ')}
          </Heading>
          {!loading && <Token label={`${items.length} sonuç`} size="sm" />}
          {dirLoading && <Token label="Siteler yükleniyor…" size="sm" />}
        </div>
        {hasCustomFilter && (
          <Button
            label="Seçimi Sıfırla"
            icon={<Icon icon={X} size="sm" />}
            variant="ghost"
            size="sm"
            onClick={resetFilters}
          />
        )}
      </div>

      {/* Results Grid */}
      <MediaGrid
        items={items}
        isLoading={loading}
        busyUrl={busyUrl}
        query={activeSearch}
        onOpen={onOpen}
        onRetry={() => setReloadNonce(n => n + 1)}
        hasMore={hasMore && !activeSearch}
        isLoadingMore={loadingMore}
        onLoadMore={() => void loadBrowse(page + 1, true)}
      />

      {!loading && items.length === 0 && !vipNotice && !browseError && (
        <HStack gap={2} hAlign="center">
          <Icon icon={MagnifyingGlass} size="sm" />
          <Text type="supporting" color="secondary">
            Bu site ve kategori kombinasyonunda içerik bulunamadı. Farklı bir tür veya “Tüm Siteler” deneyebilirsin.
          </Text>
        </HStack>
      )}
    </VStack>
  );
}
