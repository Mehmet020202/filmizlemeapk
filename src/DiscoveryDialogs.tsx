import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {getVersion} from '@tauri-apps/api/app';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Grid} from '@astryxdesign/core/Grid';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {List, ListItem} from '@astryxdesign/core/List';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Center} from '@astryxdesign/core/Center';
import {Icon} from '@astryxdesign/core/Icon';
import {DownloadSimple, FolderOpen, GearSix, LinkSimple, Pause, Play, Trash} from '@phosphor-icons/react';
import modern from './modern.module.css';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Link} from '@astryxdesign/core/Link';
import {Banner} from '@astryxdesign/core/Banner';
import {Divider} from '@astryxdesign/core/Divider';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Token} from '@astryxdesign/core/Token';
import {useToast} from '@astryxdesign/core/Toast';

import type {MediaItem} from './api';
import {errorText} from './api';
import {resolveTmdbRef, useTmdbKey} from './artwork';
import {
  cancelDownload,
  canPickDownloadFolder,
  deleteDownload,
  formatBytes,
  formatEta,
  listDownloads,
  attachDownloadSaveHandle,
  pauseDownload,
  pickDownloadFolder,
  requestDownloadSaveHandle,
  resetDownloadFolder,
  resumeDownload,
  saveDownloadToDevice,
  startFastDownload,
  updateDownloadSettings,
  useDownloadFolder,
  useDownloadSettings,
} from './downloads';
import type {DownloadItem} from './downloads';
import {followedSeries} from './follow';
import {isWatched} from './history';
import {BackdropCard} from './MediaGrid';
import {metaOf, useMetaVersion} from './meta';
import {ReleaseNotesView} from './ReleaseNotesView';
import {remoteStart, remoteStatus, remoteStop} from './remoteControl';
import type {RemoteInfo} from './remoteControl';
import {ratingOf} from './robot';
import {fetchDetails, formatDate} from './tmdbData';
import {isTauriRuntime} from './webApi';

/* ───────────────────────── Bugün ne izlesem? ───────────────────────── */

type Mood = 'laugh' | 'tense' | 'thrill' | 'feel' | 'think' | 'any';
type Length = 'short' | 'normal' | 'long' | 'episode';
type Company = 'solo' | 'partner' | 'family' | 'friends';

const MOODS: Array<{value: Mood; label: string; genres: string[]}> = [
  {value: 'laugh', label: 'Güldürsün', genres: ['Komedi', 'Animasyon', 'Aile']},
  {value: 'tense', label: 'Gersin', genres: ['Gerilim', 'Korku', 'Suç', 'Gizem']},
  {value: 'thrill', label: 'Heyecanlandırsın', genres: ['Aksiyon', 'Macera', 'Bilim Kurgu', 'Fantastik']},
  {value: 'feel', label: 'Duygulandırsın', genres: ['Dram', 'Romantik', 'Biyografi', 'Müzik']},
  {value: 'think', label: 'Düşündürsün', genres: ['Belgesel', 'Tarih', 'Gizem', 'Dram']},
  {value: 'any', label: 'Fark etmez', genres: []},
];
const LENGTHS: Array<{value: Length; label: string}> = [
  {value: 'episode', label: 'Bir dizi bölümü kadar'},
  {value: 'short', label: 'Bir buçuk saat'},
  {value: 'normal', label: 'İki saat'},
  {value: 'long', label: 'Vaktim bol'},
];
const COMPANIES: Array<{value: Company; label: string}> = [
  {value: 'solo', label: 'Tek başıma'},
  {value: 'partner', label: 'Sevdiğimle'},
  {value: 'family', label: 'Çocuklarla'},
  {value: 'friends', label: 'Arkadaşlarla'},
];
const FAMILY_SAFE = ['Aile', 'Animasyon', 'Komedi', 'Macera', 'Fantastik', 'Müzik', 'Belgesel'];
const FAMILY_BLOCKED = ['Korku', 'Gerilim', 'Suç', 'Savaş'];
const COMPANY_BONUS: Record<Company, string[]> = {
  solo: [],
  partner: ['Romantik', 'Dram', 'Komedi'],
  family: FAMILY_SAFE,
  friends: ['Komedi', 'Aksiyon', 'Korku'],
};

function pickFor(catalog: MediaItem[], mood: Mood, length: Length, company: Company, seed: number): MediaItem[] {
  const wanted = MOODS.find(m => m.value === mood)?.genres ?? [];
  const scored: Array<{item: MediaItem; score: number}> = [];
  let state = seed || 1;
  const random = () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  for (const item of catalog) {
    if (length === 'episode' ? item.mediaType !== 'series' : item.mediaType !== 'movie') continue;
    if (isWatched(item)) continue;
    const meta = metaOf(item);
    const genres = meta?.genres ?? [];
    if (company === 'family') {
      if (genres.some(g => FAMILY_BLOCKED.includes(g))) continue;
      if (genres.length > 0 && !genres.some(g => FAMILY_SAFE.includes(g))) continue;
    }
    const minutes = meta?.durationMin ?? 0;
    if (length === 'short' && minutes > 100) continue;
    if (length === 'normal' && minutes > 135) continue;
    const overlap = genres.filter(g => wanted.includes(g)).length;
    // Ruh hali seçildiyse ve türü biliniyorsa, hiç uymayan içerik önerilmez.
    if (wanted.length > 0 && genres.length > 0 && overlap === 0) continue;
    const bonus = genres.filter(g => COMPANY_BONUS[company].includes(g)).length;
    scored.push({item, score: overlap * 3 + bonus + ratingOf(item) / 2 + random() * 2.5});
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(s => s.item);
}

function Choices<T extends string>({
  title,
  options,
  value,
  onChange,
}: {
  title: string;
  options: Array<{value: T; label: string}>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <VStack gap={2}>
      <Heading level={3}>{title}</Heading>
      <HStack gap={2} wrap="wrap">
        {options.map(option => (
          <Button
            key={option.value}
            label={option.label}
            variant={option.value === value ? 'primary' : 'secondary'}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          />
        ))}
      </HStack>
    </VStack>
  );
}

/** "Bugün ne izlesem?": üç soru, üç öneri. */
export function WizardDialog({
  catalog,
  busyUrl,
  onOpen,
  onClose,
}: {
  catalog: MediaItem[];
  busyUrl: string | null;
  onOpen: (item: MediaItem) => void;
  onClose: () => void;
}) {
  const [mood, setMood] = useState<Mood>('any');
  const [length, setLength] = useState<Length>('normal');
  const [company, setCompany] = useState<Company>('solo');
  const [seed, setSeed] = useState(() => Date.now() % 2147483647);
  // Türler ve süreler okundukça öneriler iyileşir.
  const metaVersion = useMetaVersion();
  const picks = useMemo(
    () => pickFor(catalog, mood, length, company, seed),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catalog, mood, length, company, seed, metaVersion],
  );

  return (
    <Dialog isOpen width={860} maxHeight="92dvh" onOpenChange={open => !open && onClose()}>
      <Layout
        header={<DialogHeader title="Bugün ne izlesem?" onOpenChange={open => !open && onClose()} />}
        content={
          <LayoutContent>
            <VStack gap={5}>
              <Choices title="Nasıl bir şey olsun?" options={MOODS} value={mood} onChange={setMood} />
              <Choices title="Ne kadar vaktin var?" options={LENGTHS} value={length} onChange={setLength} />
              <Choices title="Kiminle izliyorsun?" options={COMPANIES} value={company} onChange={setCompany} />
              <VStack gap={3}>
                <Heading level={3}>Robotun önerisi</Heading>
                {picks.length === 0 ? (
                  <EmptyState
                    isCompact
                    title="Bu seçimlere uyan içerik bulunamadı"
                    description="Ruh halini “Fark etmez” yapmayı ya da süreyi uzatmayı dene."
                  />
                ) : (
                  <Grid columns={{minWidth: 220, max: 3}} gap={3}>
                    {picks.map(item => (
                      <BackdropCard key={item.url} item={item} isBusy={busyUrl === item.url} onOpen={onOpen} />
                    ))}
                  </Grid>
                )}
              </VStack>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Başka öneriler" variant="secondary" onClick={() => setSeed(s => (s * 7 + 13) % 2147483647)} />
              <Button label="Kapat" variant="ghost" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/* ───────────────────────── Yayın takvimi ───────────────────────── */

interface Airing {
  item: MediaItem;
  season: number;
  episode: number;
  name: string;
  airDate: string;
}

const MAX_SERIES = 40;

/** Takip edilen dizilerin önümüzdeki bölümleri, günlere göre. */
export function CalendarDialog({onOpen, onClose}: {onOpen: (item: MediaItem) => void; onClose: () => void}) {
  const key = useTmdbKey();
  const [airings, setAirings] = useState<Airing[] | null>(null);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const series = followedSeries().slice(0, MAX_SERIES);
    setTotal(series.length);
    if (!key || series.length === 0) {
      setAirings([]);
      return;
    }
    void Promise.all(
      series.map(async item => {
        try {
          const ref = await resolveTmdbRef(item);
          if (!ref || ref.type !== 'tv') return null;
          const next = (await fetchDetails(ref)).nextEpisode;
          return next?.airDate ? {item, season: next.season, episode: next.episode, name: next.name, airDate: next.airDate} : null;
        } catch {
          return null;
        }
      }),
    ).then(list => {
      if (cancelled) return;
      setAirings(list.filter((a): a is Airing => a !== null).sort((a, b) => a.airDate.localeCompare(b.airDate)));
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const days = useMemo(() => {
    const groups = new Map<string, Airing[]>();
    for (const airing of airings ?? []) groups.set(airing.airDate, [...(groups.get(airing.airDate) ?? []), airing]);
    return [...groups.entries()];
  }, [airings]);
  const today = new Date().toISOString().slice(0, 10);
  const dayLabel = (date: string) => {
    const diff = Math.round((new Date(`${date}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86_400_000);
    const weekday = new Date(`${date}T00:00:00`).toLocaleDateString('tr-TR', {weekday: 'long'});
    const prefix = diff === 0 ? 'Bugün' : diff === 1 ? 'Yarın' : diff > 1 && diff < 7 ? weekday : null;
    return [prefix, formatDate(date)].filter(Boolean).join(' • ');
  };

  return (
    <Dialog isOpen width={620} maxHeight="88dvh" onOpenChange={open => !open && onClose()}>
      <Layout
        header={<DialogHeader title="Yayın takvimi" onOpenChange={open => !open && onClose()} />}
        content={
          <LayoutContent>
            {airings === null ? (
              <Center padding={8}>
                <Spinner size="lg" label="Takip ettiğin dizilerin yayın tarihleri getiriliyor" />
              </Center>
            ) : !key ? (
              <EmptyState
                isCompact
                title="TMDB anahtarı gerekli"
                description="Yayın tarihleri TMDB’den gelir: Ayarlar → Görseller (TMDB)."
              />
            ) : total === 0 ? (
              <EmptyState
                isCompact
                title="Takip edilen dizi yok"
                description="Bir diziyi izlemeye başladığında kendiliğinden takibe alınır."
              />
            ) : days.length === 0 ? (
              <EmptyState
                isCompact
                title="Yakında yayınlanacak bölüm yok"
                description={`Takip ettiğin ${total} dizinin hiçbiri için duyurulmuş yeni bölüm bulunamadı.`}
              />
            ) : (
              <VStack gap={5}>
                {days.map(([date, list]) => (
                  <VStack key={date} gap={2}>
                    <Heading level={3}>{dayLabel(date)}</Heading>
                    <List hasDividers density="compact">
                      {list.map(airing => (
                        <ListItem
                          key={airing.item.url}
                          label={airing.item.title}
                          description={[`${airing.season}. Sezon ${airing.episode}. Bölüm`, airing.name].filter(Boolean).join(' • ')}
                          onClick={() => onOpen(airing.item)}
                        />
                      ))}
                    </List>
                  </VStack>
                ))}
              </VStack>
            )}
          </LayoutContent>
        }
      />
    </Dialog>
  );
}

/* ───────────────────────── Yenilikler ───────────────────────── */

const LAST_VERSION_KEY = 'ozgurceizle.lastVersion';

interface LatestRelease {
  version: string;
  notes: string;
  pageUrl: string;
}

/** Güncellemeden sonraki ilk açılışta o sürümün notlarını gösterir. */
export function WhatsNew() {
  const [release, setRelease] = useState<LatestRelease | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let current: string;
      try {
        current = await getVersion();
      } catch {
        return;
      }
      let previous: string | null = null;
      try {
        previous = window.localStorage.getItem(LAST_VERSION_KEY);
        window.localStorage.setItem(LAST_VERSION_KEY, current);
      } catch {
        return;
      }
      // İlk kurulumda gösterilecek "yenilik" yok.
      if (!previous || previous === current) return;
      try {
        const latest = await invoke<LatestRelease>('latest_release');
        if (cancelled || latest.version.replace(/^v/, '') !== current || !latest.notes.trim()) return;
        setRelease(latest);
      } catch {
        /* çevrimdışı: notlar bir dahaki güncellemede */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!release) return null;
  const close = () => setRelease(null);
  return (
    <Dialog isOpen width={600} maxHeight="88dvh" onOpenChange={open => !open && close()}>
      <Layout
        header={<DialogHeader title={`Yenilikler • ${release.version}`} onOpenChange={open => !open && close()} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              <ReleaseNotesView notes={release.notes} />
              {release.pageUrl && (
                <Text type="supporting">
                  <Link href={release.pageUrl} isExternalLink target="_blank">
                    Sürüm sayfası
                  </Link>
                </Text>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Tamam" variant="primary" onClick={close} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/* ───────────────────────── İndirilenler ───────────────────────── */

const STORAGE_LIMIT_OPTIONS = [
  {value: '0', label: 'Sınırsız'},
  {value: '1024', label: '1 GB'},
  {value: '2048', label: '2 GB'},
  {value: '4096', label: '4 GB'},
  {value: '8192', label: '8 GB'},
  {value: '16384', label: '16 GB'},
];

function percentOf(item: DownloadItem): number {
  const raw = item.progress <= 1 ? item.progress * 100 : item.progress;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/** IDM tarzı çoklu bağlantılı indirme yöneticisi. */
export function DownloadsDialog({
  onClose,
  onPlay,
  autoSaveIds = [],
}: {
  onClose: () => void;
  onPlay?: (item: DownloadItem) => void;
  autoSaveIds?: string[];
}) {
  const showToast = useToast();
  const settings = useDownloadSettings();
  const folder = useDownloadFolder();
  const folderPickerAvailable = canPickDownloadFolder();
  const [items, setItems] = useState<DownloadItem[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const [manualTitle, setManualTitle] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<'list' | 'link' | 'settings'>('list');
  const autoSavedRef = useRef(new Set<string>());

  const triggerSave = useCallback(
    async (item: DownloadItem, askForLocation = false) => {
      setSavingId(item.id);
      try {
        if (askForLocation) {
          const handle = await requestDownloadSaveHandle(item.title, item.filePath);
          if ((window as Window & {showSaveFilePicker?: unknown}).showSaveFilePicker && !handle) return;
          attachDownloadSaveHandle(item.id, handle);
        }
        await saveDownloadToDevice(item.id, item.title);
        showToast({body: `Dosya cihaza kaydedildi: ${item.title}`, uniqueID: `saved-${item.id}`});
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = errorText(err);
        setError(msg);
        showToast({body: `Cihaza kaydedilemedi: ${msg}`, type: 'error'});
      } finally {
        setSavingId(curr => (curr === item.id ? null : curr));
      }
    },
    [showToast],
  );

  const refresh = useCallback(async () => {
    try {
      const list = await listDownloads();
      setItems(list);
      setError(null);
    } catch (err) {
      setError(errorText(err));
      setItems(prev => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hasActive = useMemo(
    () => Boolean(items?.some(i => i.status === 'queued' || i.status === 'downloading' || i.status === 'converting')),
    [items],
  );

  useEffect(() => {
    if (!hasActive) return undefined;
    const timer = window.setInterval(() => void refresh(), 500);
    return () => window.clearInterval(timer);
  }, [hasActive, refresh]);

  useEffect(() => {
    if (!items || autoSaveIds.length === 0) return;
    for (const item of items) {
      if (item.status === 'completed' && autoSaveIds.includes(item.id) && !autoSavedRef.current.has(item.id)) {
        autoSavedRef.current.add(item.id);
        if (item.savedPath) {
          showToast({body: `Dosya kaydedildi: ${item.savedPath}`, uniqueID: `saved-${item.id}`});
          continue;
        }
        void triggerSave(item);
      }
    }
  }, [items, autoSaveIds, triggerSave, showToast]);

  const totalBytes = useMemo(
    () => (items ?? []).reduce((sum, i) => sum + (Number.isFinite(i.bytesDownloaded) ? i.bytesDownloaded : 0), 0),
    [items],
  );

  const handleAction = async (item: DownloadItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      if (item.status === 'queued' || item.status === 'downloading' || item.status === 'paused') {
        await cancelDownload(item.id);
      } else {
        await deleteDownload(item.id);
      }
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const handlePauseResume = async (item: DownloadItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      if (item.status === 'paused' || item.status === 'failed') {
        await resumeDownload(item.id);
      } else {
        await pauseDownload(item.id);
      }
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleManualDownload = async () => {
    const cleanUrl = manualUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setError('Geçerli bir http:// veya https:// video bağlantısı girin (.mp4, .m3u8, .mkv vb.).');
      return;
    }
    setManualBusy(true);
    setError(null);
    try {
      const derivedTitle =
        manualTitle.trim() ||
        (() => {
          try {
            const p = new URL(cleanUrl).pathname.split('/').filter(Boolean).pop() || 'Video';
            return decodeURIComponent(p).replace(/\.[a-z0-9]{2,5}$/i, '') || 'Video';
          } catch {
            return 'Video';
          }
        })();
      await startFastDownload({
        title: derivedTitle,
        url: cleanUrl,
        connections: settings.defaultConnections,
        saveToDevice: settings.autoSaveToFolder,
      });
      setManualUrl('');
      setManualTitle('');
      setActiveTab('list');
      showToast({body: `İndirme başlatıldı: ${derivedTitle}`, uniqueID: 'manual-idm-dl'});
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setManualBusy(false);
    }
  };

  const activeCount = useMemo(
    () => (items ?? []).filter(i => i.status === 'queued' || i.status === 'downloading' || i.status === 'converting').length,
    [items],
  );

  return (
    <Dialog isOpen width={640} maxHeight="88dvh" onOpenChange={open => !open && onClose()}>
      <Layout
        header={
          <DialogHeader
            title="İndirilenler"
            subtitle={
              items && items.length > 0
                ? `${items.length} video · ${formatBytes(totalBytes)}${activeCount > 0 ? ` · ${activeCount} indiriliyor` : ''}`
                : 'Videolarını indir ve internetsiz izle'
            }
            onOpenChange={open => !open && onClose()}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={3}>
              {/* 3 sade sekme: İndirilenler / Link ile İndir / Ayarlar */}
              <div className={modern.dlTabs} role="tablist" aria-label="İndirme sekmeleri">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'list'}
                  className={`${modern.dlTabBtn} ${activeTab === 'list' ? modern.dlTabBtnActive : ''}`}
                  onClick={() => setActiveTab('list')}>
                  <Icon icon={DownloadSimple} size="sm" />
                  <span>İndirilenler{items && items.length > 0 ? ` (${items.length})` : ''}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'link'}
                  className={`${modern.dlTabBtn} ${activeTab === 'link' ? modern.dlTabBtnActive : ''}`}
                  onClick={() => setActiveTab('link')}>
                  <Icon icon={LinkSimple} size="sm" />
                  <span>Link ile İndir</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'settings'}
                  className={`${modern.dlTabBtn} ${activeTab === 'settings' ? modern.dlTabBtnActive : ''}`}
                  onClick={() => setActiveTab('settings')}>
                  <Icon icon={GearSix} size="sm" />
                  <span>Ayarlar</span>
                </button>
              </div>

              {error && <Banner status="error" title="İşlem yapılamadı" description={error} collapsible={false} />}

              {/* SEKME 1: İNDİRİLENLER (anında görünür, tertemiz kartlar) */}
              {activeTab === 'list' && (
                <VStack gap={3}>
                  {/* Tek satır kalıcı klasör çubuğu */}
                  <div className={modern.dlFolderBar}>
                    <div className={modern.dlFolderInfo}>
                      <div className={modern.dlFolderIcon} aria-hidden="true">
                        <Icon icon={FolderOpen} size="sm" />
                      </div>
                      <div className={modern.dlFolderText}>
                        <span className={modern.dlFolderLabel}>Kayıt klasörü (kalıcı)</span>
                        <span className={modern.dlFolderPath}>{folder.label}</span>
                      </div>
                    </div>
                    {folderPickerAvailable && (
                      <Button
                        label={folder.isCustom ? 'Değiştir' : 'Klasör Seç'}
                        variant="secondary"
                        size="sm"
                        onClick={() => void pickDownloadFolder().catch(() => undefined)}
                      />
                    )}
                  </div>

                  {items === null ? (
                    <Center padding={6}>
                      <Spinner size="md" label="İndirilenler yükleniyor" />
                    </Center>
                  ) : items.length === 0 ? (
                    <EmptyState
                      isCompact
                      title="Henüz indirdiğin video yok"
                      description="İstediğin bir film veya diziyi açıp “Hızlı İndir” butonuna basman yeterli. İndirilenler burada görünür ve seçtiğin klasöre otomatik kaydedilir."
                    />
                  ) : (
                    <VStack gap={2}>
                      {items.map(item => {
                        const active = item.status === 'queued' || item.status === 'downloading' || item.status === 'converting';
                        const paused = item.status === 'paused';
                        const inProgress = active || paused;
                        const pct = percentOf(item);
                        const speedText = active && item.speedBps && item.speedBps > 0 ? `${formatBytes(item.speedBps)}/sn` : '';
                        const etaText = active && item.etaSec ? formatEta(item.etaSec) : '';
                        const sizeText =
                          item.totalBytes && item.totalBytes > 0
                            ? inProgress
                              ? `${formatBytes(item.bytesDownloaded)} / ${formatBytes(item.totalBytes)}`
                              : formatBytes(item.totalBytes)
                            : item.bytesDownloaded > 0
                              ? formatBytes(item.bytesDownloaded)
                              : '';

                        return (
                          <div key={item.id} className={modern.dlCard}>
                            <div className={modern.dlCardTop}>
                              <div style={{minWidth: 0, flex: 1}}>
                                <div className={modern.dlCardTitle}>{item.title}</div>
                                <div className={modern.dlCardMeta}>
                                  {paused
                                    ? [sizeText, `%${pct} · Duraklatıldı`].filter(Boolean).join(' · ')
                                    : active
                                      ? [sizeText, speedText, etaText].filter(Boolean).join(' · ') || 'Bağlanıyor…'
                                      : item.status === 'completed'
                                        ? [
                                            item.quality,
                                            sizeText,
                                            (item.subtitles?.length ?? 0) > 0 ? 'Altyazılı' : null,
                                            item.savedPath ? `Klasör: ${item.savedPath}` : null,
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')
                                        : item.status === 'failed'
                                          ? item.error || 'İndirme başarısız oldu'
                                          : 'İptal edildi'}
                                </div>
                              </div>
                              <span
                                className={`${modern.dlStatusPill} ${
                                  item.status === 'completed'
                                    ? modern.dlStatusOk
                                    : paused
                                      ? modern.dlStatusPaused
                                      : active
                                        ? modern.dlStatusActive
                                        : modern.dlStatusErr
                                }`}>
                                {item.status === 'completed'
                                  ? 'İndirildi'
                                  : paused
                                    ? 'Duraklatıldı'
                                    : item.status === 'queued'
                                      ? 'Sırada'
                                      : active
                                        ? `%${pct}`
                                        : item.status === 'cancelled'
                                          ? 'İptal'
                                          : 'Hata'}
                              </span>
                            </div>

                            {inProgress && <ProgressBar label={item.title} isLabelHidden value={pct} max={100} />}

                            <div className={modern.dlActionsRow}>
                              {(item.status === 'downloading' || item.status === 'queued' || paused || item.status === 'failed') && (
                                <Button
                                  label={paused || item.status === 'failed' ? 'Devam Et' : 'Duraklat'}
                                  variant={paused || item.status === 'failed' ? 'primary' : 'secondary'}
                                  size="sm"
                                  icon={<Icon icon={paused || item.status === 'failed' ? Play : Pause} size="sm" />}
                                  isLoading={busyId === item.id}
                                  onClick={() => void handlePauseResume(item)}
                                />
                              )}
                              {item.status === 'completed' && onPlay && (
                                <Button
                                  label="İzle"
                                  variant="primary"
                                  size="sm"
                                  icon={<Icon icon={Play} size="sm" />}
                                  onClick={() => onPlay(item)}
                                />
                              )}
                              {item.status === 'completed' && !item.savedPath && (
                                <Button
                                  label="Klasöre Kaydet"
                                  variant="secondary"
                                  size="sm"
                                  isLoading={savingId === item.id}
                                  icon={<Icon icon={DownloadSimple} size="sm" />}
                                  onClick={() => void triggerSave(item, true)}
                                />
                              )}
                              <Button
                                label={inProgress ? 'İptal Et' : 'Sil'}
                                variant="ghost"
                                size="sm"
                                icon={!inProgress ? <Icon icon={Trash} size="sm" /> : undefined}
                                isLoading={busyId === item.id}
                                onClick={() => void handleAction(item)}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </VStack>
                  )}
                </VStack>
              )}

              {/* SEKME 2: LİNK İLE İNDİR */}
              {activeTab === 'link' && (
                <div className={modern.dlCard}>
                  <VStack gap={3}>
                    <div>
                      <div className={modern.dlCardTitle}>Video bağlantısı yapıştır</div>
                      <div className={modern.dlCardMeta}>
                        Herhangi bir MP4 veya yayın (m3u8) bağlantısını yapıştır; seçili klasöre yüksek hızla insin.
                      </div>
                    </div>
                    <TextInput
                      label="Video adresi"
                      placeholder="https://..."
                      value={manualUrl}
                      onChange={setManualUrl}
                      onEnter={() => void handleManualDownload()}
                      width="100%"
                    />
                    <TextInput
                      label="Dosya adı (isteğe bağlı)"
                      placeholder="Örn. Film Adı"
                      value={manualTitle}
                      onChange={setManualTitle}
                      onEnter={() => void handleManualDownload()}
                      width="100%"
                    />
                    <HStack gap={2} hAlign="end">
                      <Button
                        label={manualBusy ? 'Başlatılıyor…' : 'İndirmeyi Başlat'}
                        variant="primary"
                        icon={<Icon icon={DownloadSimple} />}
                        isDisabled={manualBusy || !manualUrl.trim()}
                        onClick={() => void handleManualDownload()}
                      />
                    </HStack>
                  </VStack>
                </div>
              )}

              {/* SEKME 3: AYARLAR */}
              {activeTab === 'settings' && (
                <VStack gap={3}>
                  <div className={modern.dlCard}>
                    <VStack gap={2}>
                      <div className={modern.dlCardTitle}>Varsayılan İndirme Klasörü</div>
                      <div className={modern.dlCardMeta}>{folder.label}</div>
                      <div className={modern.dlCardMeta}>
                        Bir kez seçtiğinde kalıcı olur; değiştirmek istemediğin sürece tüm indirmeler hep bu yola kaydedilir.
                      </div>
                      {folderPickerAvailable && (
                        <HStack gap={2} wrap="wrap">
                          <Button
                            label={folder.isCustom ? 'Klasörü Değiştir' : 'Klasör Seç'}
                            variant="primary"
                            size="sm"
                            icon={<Icon icon={FolderOpen} size="sm" />}
                            onClick={() => void pickDownloadFolder().catch(() => undefined)}
                          />
                          {folder.isCustom && (
                            <Button
                              label="Varsayılana Dön"
                              variant="ghost"
                              size="sm"
                              onClick={() => resetDownloadFolder()}
                            />
                          )}
                        </HStack>
                      )}
                    </VStack>
                  </div>

                  <div className={modern.dlCard}>
                    <VStack gap={2}>
                      <div className={modern.dlCardTitle}>İndirme Hızı</div>
                      <div className={modern.dlSpeedGrid}>
                        {[
                          {v: 4, title: 'Normal', sub: '4x bağlantı'},
                          {v: 8, title: 'Hızlı', sub: '8x (Önerilen)'},
                          {v: 12, title: 'En Hızlı', sub: '12x bağlantı'},
                        ].map(opt => (
                          <button
                            key={opt.v}
                            type="button"
                            className={`${modern.dlSpeedBtn} ${settings.defaultConnections === opt.v ? modern.dlSpeedBtnActive : ''}`}
                            onClick={() => updateDownloadSettings({defaultConnections: opt.v})}>
                            <strong style={{fontSize: 13}}>{opt.title}</strong>
                            <span style={{fontSize: 11, opacity: 0.78}}>{opt.sub}</span>
                          </button>
                        ))}
                      </div>
                    </VStack>
                  </div>

                  <div className={modern.dlCard}>
                    <VStack gap={3}>
                      <Selector
                        label="Depolama sınırı"
                        options={STORAGE_LIMIT_OPTIONS}
                        value={String(settings.maxMb)}
                        onChange={v => updateDownloadSettings({maxMb: Number(v ?? '4096') || 0})}
                      />
                      <Switch
                        label="İzlendikten sonra otomatik sil"
                        value={settings.deleteAfterWatch}
                        onChange={v => updateDownloadSettings({deleteAfterWatch: v})}
                      />
                    </VStack>
                  </div>
                </VStack>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end">
              <Button label="Kapat" variant="secondary" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/* ──────────── Telefon Kumandası ──────────── */

/** Aynı Wi-Fi ağındaki telefondan uzaktan kumanda sunucusu. */
export function RemoteControlDialog({onClose}: {onClose: () => void}) {
  const [info, setInfo] = useState<RemoteInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = true;

  useEffect(() => {
    let cancelled = false;
    void remoteStatus()
      .then(status => {
        if (!cancelled) setInfo(status);
      })
      .catch(err => {
        if (!cancelled) setError(errorText(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleStart = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const started = await remoteStart();
      setInfo(started);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      await remoteStop();
      setInfo({running: false, url: '', address: '', pin: '', port: 0});
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const copyUrl = async () => {
    if (!info?.url) return;
    try {
      await navigator.clipboard.writeText(info.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog isOpen width={560} maxHeight="88dvh" onOpenChange={open => !open && onClose()}>
      <Layout
        header={<DialogHeader title="Telefon Kumandası" onOpenChange={open => !open && onClose()} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Text color="secondary">
                Aynı Wi-Fi ağındaki telefonundan oynatıcıyı yönet, ses ve arama gönder.
              </Text>
              {error && <Banner status="error" title="Bağlantı hatası" description={error} collapsible={false} />}
              {!supported ? (
                <EmptyState
                  isCompact
                  title="Masaüstü uygulaması gerekli"
                  description="Yerel ağ kumanda sunucusu yalnızca masaüstü / uygulama sürümünde başlatılabilir."
                />
              ) : info === null ? (
                <Center padding={6}>
                  <Spinner size="md" label="Sunucu durumu kontrol ediliyor" />
                </Center>
              ) : info.running ? (
                <VStack gap={3}>
                  <Banner
                    status="success"
                    title="LAN sunucusu aktif"
                    description="Telefonunun tarayıcısında aşağıdaki adresi açıp 4 haneli PIN kodunu gir."
                    collapsible={false}
                  />
                  <VStack gap={2}>
                    <Text type="supporting" color="secondary">
                      Adres
                    </Text>
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Token label={info.url} />
                      <Button label={copied ? 'Kopyalandı' : 'Adresi kopyala'} variant="secondary" size="sm" onClick={() => void copyUrl()} />
                    </HStack>
                  </VStack>
                  <VStack gap={2}>
                    <Text type="supporting" color="secondary">
                      PIN Kodu
                    </Text>
                    <HStack gap={2} vAlign="center">
                      <Heading level={2}>{info.pin}</Heading>
                      {info.port > 0 && <Token label={`Port ${info.port}`} size="sm" />}
                    </HStack>
                  </VStack>
                  <HStack gap={2}>
                    <Button label="Sunucuyu durdur" variant="secondary" isLoading={busy} onClick={() => void handleStop()} />
                  </HStack>
                </VStack>
              ) : (
                <HStack gap={2}>
                  <Button label="Sunucuyu başlat" variant="primary" isLoading={busy} onClick={() => void handleStart()} />
                </HStack>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end">
              <Button label="Kapat" variant="secondary" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
