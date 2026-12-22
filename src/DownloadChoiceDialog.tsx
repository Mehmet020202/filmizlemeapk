import {useEffect, useMemo, useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxList, CheckboxListItem} from '@astryxdesign/core/CheckboxList';
import {Switch} from '@astryxdesign/core/Switch';
import {Icon} from '@astryxdesign/core/Icon';
import {CaretDown, CaretUp, CheckCircle, DownloadSimple, FolderOpen} from '@phosphor-icons/react';

import type {StreamVariant, SubtitleTrack} from './api';
import {looksLikeHls} from './api';
import {
  canPickDownloadFolder,
  formatBytes,
  getDownloadOptions,
  pickDownloadFolder,
  updateDownloadSettings,
  useDownloadFolder,
  useDownloadSettings,
} from './downloads';
import type {DownloadChoice, DownloadOptions} from './downloads';
import {sourceDisplayName} from './sourceLabel';
import modern from './modern.module.css';

const SPEED_PRESETS = [
  {value: '4', title: 'Normal', sub: '4x bağlantı'},
  {value: '8', title: 'Hızlı', sub: '8x (Önerilen)'},
  {value: '12', title: 'En Hızlı', sub: '12x bağlantı'},
];

/**
 * Sade, tek tıkla anlaşılır indirme penceresi:
 * 1. Kaynak / Kalite seçimi (varsa)
 * 2. Kaydedilecek kalıcı klasör (1 satır, değiştirilebilir)
 * 3. İsteğe bağlı "Gelişmiş" (altyazı / ses / hız)
 * 4. "Hemen İndir" düğmesi (bekletmeden her zaman aktif)
 */
export function DownloadChoiceDialog({
  title,
  streamUrl,
  referer,
  sources,
  initialSourceIndex = 0,
  durationSec,
  sidecarSubtitles,
  onConfirm,
  onClose,
}: {
  title: string;
  streamUrl: string;
  referer?: string;
  sources?: StreamVariant[];
  initialSourceIndex?: number;
  durationSec?: number;
  sidecarSubtitles: SubtitleTrack[];
  onConfirm: (choice: DownloadChoice) => void;
  onClose: () => void;
}) {
  const hasMultipleSources = Boolean(sources && sources.length > 1);
  const clampedInitial = sources && sources.length > 0 ? Math.min(Math.max(initialSourceIndex, 0), sources.length - 1) : 0;
  const [selectedSourceIdx, setSelectedSourceIdx] = useState(clampedInitial);

  const activeSource = sources && sources.length > 0 ? sources[selectedSourceIdx] ?? sources[0] : null;
  const activeUrl = activeSource?.streamUrl || streamUrl;
  const activeReferer = activeSource ? activeSource.referer || undefined : referer;
  const activeSidecarSubs = useMemo(
    () => (activeSource?.subtitles && activeSource.subtitles.length > 0 ? activeSource.subtitles : sidecarSubtitles),
    [activeSource, sidecarSubtitles],
  );

  const dlSettings = useDownloadSettings();
  const [options, setOptions] = useState<DownloadOptions | null>(null);
  const [checking, setChecking] = useState(true);
  const [variant, setVariant] = useState('');
  const [connections, setConnections] = useState(() =>
    String([4, 8, 12].includes(dlSettings.defaultConnections) ? dlSettings.defaultConnections : 8),
  );
  const [saveToDevice, setSaveToDevice] = useState(() => dlSettings.autoSaveToFolder);
  const [audio, setAudio] = useState<string[]>([]);
  const [subs, setSubs] = useState<string[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sourceSizes, setSourceSizes] = useState<Record<number, number | null>>({});

  const folder = useDownloadFolder();
  const folderPickerAvailable = canPickDownloadFolder();

  // Probe MB/GB sizes of available sources in parallel so user sees each source's size right away
  useEffect(() => {
    if (!sources || sources.length <= 1) return undefined;
    let cancelled = false;
    sources.slice(0, 6).forEach((s, idx) => {
      if (!s.streamUrl) return;
      getDownloadOptions(s.streamUrl, s.referer || undefined)
        .then(opts => {
          if (cancelled) return;
          const bytes =
            opts.sizeBytes && opts.sizeBytes > 0
              ? opts.sizeBytes
              : opts.variants[0]?.sizeBytes && opts.variants[0].sizeBytes > 0
                ? opts.variants[0].sizeBytes
                : null;
          setSourceSizes(prev => ({...prev, [idx]: bytes}));
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [sources]);

  useEffect(() => {
    let cancelled = false;
    setOptions(null);
    setChecking(true);
    setVariant('');
    // Pre-select Turkish sidecar subtitles immediately so even instant click includes them
    const initialTrSubs = activeSidecarSubs
      .filter(s => /^tr|türk/i.test(`${s.language} ${s.label}`))
      .map(s => s.file);
    setSubs(initialTrSubs);

    getDownloadOptions(activeUrl, activeReferer)
      .then(opts => {
        if (cancelled) return;
        setOptions(opts);
        setVariant(opts.variants[0]?.url ?? activeUrl);
        if (opts.audio.length > 0) {
          const trAud = opts.audio.find(a => /tr|türk|turk|dublaj/i.test(`${a.language} ${a.name}`));
          const defAud = opts.audio.find(a => a.isDefault);
          setAudio([(trAud ?? defAud ?? opts.audio[0]).url]);
        } else {
          setAudio([]);
        }
        const bytes =
          opts.sizeBytes && opts.sizeBytes > 0
            ? opts.sizeBytes
            : opts.variants[0]?.sizeBytes && opts.variants[0].sizeBytes > 0
              ? opts.variants[0].sizeBytes
              : null;
        if (bytes) setSourceSizes(prev => ({...prev, [selectedSourceIdx]: bytes}));
        const all = [
          ...opts.subtitles.map(s => ({url: s.url, lang: s.language, name: s.name})),
          ...activeSidecarSubs.map(s => ({url: s.file, lang: s.language, name: s.label})),
        ];
        setSubs(all.filter(s => /^tr|türk/i.test(`${s.lang} ${s.name}`)).map(s => s.url));
      })
      .catch(() => {
        // Ön kontrol başarısız olsa bile doğrudan indirme başlatılabilir
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeUrl, activeReferer, activeSidecarSubs]);

  const subtitleChoices = useMemo(() => {
    const fromHls = options?.subtitles.map(s => ({url: s.url, name: s.name, language: s.language})) ?? [];
    const fromStream = activeSidecarSubs
      .filter(s => !fromHls.some(h => h.url === s.file))
      .map(s => ({url: s.file, name: s.label || 'Altyazı', language: s.language}));
    return [...fromHls, ...fromStream];
  }, [options, activeSidecarSubs]);

  const effectiveDurationSec = durationSec || options?.durationSec || 0;
  const estimateVariantBytes = (v: {sizeBytes?: number | null; bandwidth: number}) => {
    if (v.sizeBytes && v.sizeBytes > 0) return v.sizeBytes;
    if (effectiveDurationSec > 0 && v.bandwidth > 0) return Math.round((v.bandwidth / 8) * effectiveDurationSec);
    return null;
  };
  const activeChosenVariant = options?.variants.find(x => x.url === variant) ?? options?.variants[0];
  const activeSizeBytes =
    (activeChosenVariant ? estimateVariantBytes(activeChosenVariant) : null) ??
    (options?.sizeBytes && options.sizeBytes > 0 ? options.sizeBytes : null) ??
    sourceSizes[selectedSourceIdx] ??
    null;

  const confirm = () => {
    const chosenVariant = options?.variants.find(x => x.url === variant) ?? options?.variants[0];
    const targetUrl = options?.kind === 'hls' ? variant || activeUrl : activeUrl;
    const qualityLabel =
      options?.kind === 'hls'
        ? chosenVariant?.label || activeSource?.quality || 'HD'
        : activeSource?.quality || chosenVariant?.label || 'HD';
    onConfirm({
      variantUrl: targetUrl,
      referer: activeReferer,
      quality: qualityLabel,
      connections: Number(connections) || 8,
      saveToDevice,
      audio: options
        ? options.audio.filter(a => audio.includes(a.url)).map(a => ({url: a.url, name: a.name, language: a.language}))
        : [],
      subtitles: subtitleChoices.filter(s => subs.includes(s.url)),
    });
  };

  const sizeLabel = activeSizeBytes
    ? `${options?.kind === 'hls' ? '≈ ' : ''}${formatBytes(activeSizeBytes)}`
    : checking
      ? 'Boyut hesaplanıyor…'
      : '';

  return (
    <Dialog isOpen width={500} maxHeight="88dvh" onOpenChange={open => !open && onClose()}>
      <Layout
        header={<DialogHeader title="Videoyu İndir" subtitle={title} onOpenChange={open => !open && onClose()} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              {/* 1. Kaydedilecek Klasör (tek satır, net ve kalıcı) */}
              <div className={modern.dlFolderBar}>
                <div className={modern.dlFolderInfo}>
                  <div className={modern.dlFolderIcon} aria-hidden="true">
                    <Icon icon={FolderOpen} size="sm" />
                  </div>
                  <div className={modern.dlFolderText}>
                    <span className={modern.dlFolderLabel}>Kaydedilecek klasör (kalıcı)</span>
                    <span className={modern.dlFolderPath}>{folder.label}</span>
                  </div>
                </div>
                {folderPickerAvailable && (
                  <Button
                    label="Değiştir"
                    variant="secondary"
                    size="sm"
                    onClick={() => void pickDownloadFolder().catch(() => undefined)}
                  />
                )}
              </div>

              {/* 2. Kaynak Seçimi (yalnızca birden fazla kaynak varsa göster) */}
              {hasMultipleSources && sources && (
                <VStack gap={2}>
                  <Text weight="semibold" type="supporting">
                    Kaynak seç ({sources.length})
                  </Text>
                  <div className={modern.dlSourceList}>
                    {sources.map((s, i) => {
                      const active = i === selectedSourceIdx;
                      const probedBytes = sourceSizes[i];
                      const sizeBadge = probedBytes && probedBytes > 0 ? `${looksLikeHls(s) ? '≈ ' : ''}${formatBytes(probedBytes)}` : null;
                      const info = [s.quality || 'HD', looksLikeHls(s) ? 'Hızlı Akış' : 'MP4', s.subtitles.length > 0 ? 'Altyazılı' : null]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <button
                          key={`${s.streamUrl}-${i}`}
                          type="button"
                          className={`${modern.dlSourceOption} ${active ? modern.dlSourceOptionActive : ''}`}
                          onClick={() => setSelectedSourceIdx(i)}>
                          <div style={{minWidth: 0, flex: 1}}>
                            <div className={modern.dlCardTitle}>{sourceDisplayName(s.label, i)}</div>
                            <div className={modern.dlCardMeta}>{info}</div>
                          </div>
                          <HStack gap={2} vAlign="center">
                            {sizeBadge && <span className={modern.dlSizePill}>{sizeBadge}</span>}
                            {active && <Icon icon={CheckCircle} size="sm" />}
                          </HStack>
                        </button>
                      );
                    })}
                  </div>
                </VStack>
              )}

              {/* 3. Kalite Seçimi (HLS birden fazla çözünürlük sunuyorsa) */}
              {options?.kind === 'hls' && options.variants.length > 1 && (
                <VStack gap={2}>
                  <Text weight="semibold" type="supporting">
                    Kalite seç
                  </Text>
                  <div className={modern.dlSourceList}>
                    {options.variants.map(v => {
                      const active = (variant || options.variants[0]?.url) === v.url;
                      const estBytes = estimateVariantBytes(v);
                      const est = estBytes ? `≈ ${formatBytes(estBytes)}` : '';
                      return (
                        <button
                          key={v.url}
                          type="button"
                          className={`${modern.dlSourceOption} ${active ? modern.dlSourceOptionActive : ''}`}
                          onClick={() => setVariant(v.url)}>
                          <div>
                            <div className={modern.dlCardTitle}>{v.label}</div>
                          </div>
                          <HStack gap={2} vAlign="center">
                            {est && <span className={modern.dlSizePill}>{est}</span>}
                            {active && <Icon icon={CheckCircle} size="sm" />}
                          </HStack>
                        </button>
                      );
                    })}
                  </div>
                </VStack>
              )}

              {/* 3b. Ses Dili Seçimi (ayrı ses kanalı varsa — örn. Türkçe Dublaj / Orijinal) */}
              {options && options.audio.length > 1 && (
                <VStack gap={2}>
                  <Text weight="semibold" type="supporting">
                    Ses dili seç
                  </Text>
                  <div className={modern.dlSourceList}>
                    {options.audio.map(a => {
                      const active = audio.includes(a.url);
                      return (
                        <button
                          key={a.url}
                          type="button"
                          className={`${modern.dlSourceOption} ${active ? modern.dlSourceOptionActive : ''}`}
                          onClick={() => setAudio([a.url])}>
                          <div>
                            <div className={modern.dlCardTitle}>{a.name}</div>
                            {a.language && <div className={modern.dlCardMeta}>{a.language.toUpperCase()}</div>}
                          </div>
                          {active && <Icon icon={CheckCircle} size="sm" />}
                        </button>
                      );
                    })}
                  </div>
                </VStack>
              )}

              {(sizeLabel || subs.length > 0) && (
                <HStack gap={2} wrap="wrap" vAlign="center">
                  {sizeLabel && <span className={modern.dlSizePill}>Boyut: {sizeLabel}</span>}
                  {subs.length > 0 && (
                    <Text type="supporting" color="secondary">
                      + {subs.length} altyazı (.srt) otomatik indirilecek
                    </Text>
                  )}
                </HStack>
              )}

              {/* 4. İsteğe bağlı Gelişmiş Ayarlar (varsayılan kapalı — kafa karıştırmaz) */}
              <div>
                <button
                  type="button"
                  className={modern.dlAdvancedToggle}
                  onClick={() => setShowAdvanced(v => !v)}>
                  <Icon icon={showAdvanced ? CaretUp : CaretDown} size="sm" />
                  <span>
                    Gelişmiş ayarlar (Hız: {connections}x
                    {subtitleChoices.length > 0 ? ` · ${subs.length} altyazı` : ''})
                  </span>
                </button>
              </div>

              {showAdvanced && (
                <div className={modern.dlCard}>
                  <VStack gap={3}>
                    <VStack gap={1}>
                      <Text weight="semibold" type="supporting">
                        İndirme hızı
                      </Text>
                      <div className={modern.dlSpeedGrid}>
                        {SPEED_PRESETS.map(p => (
                          <button
                            key={p.value}
                            type="button"
                            className={`${modern.dlSpeedBtn} ${connections === p.value ? modern.dlSpeedBtnActive : ''}`}
                            onClick={() => {
                              setConnections(p.value);
                              updateDownloadSettings({defaultConnections: Number(p.value)});
                            }}>
                            <strong style={{fontSize: 13}}>{p.title}</strong>
                            <span style={{fontSize: 11, opacity: 0.78}}>{p.sub}</span>
                          </button>
                        ))}
                      </div>
                    </VStack>

                    {options && options.audio.length > 0 && (
                      <CheckboxList label="Ses kanalları" value={audio} onChange={setAudio}>
                        {options.audio.map(a => (
                          <CheckboxListItem key={a.url} value={a.url} label={a.name} />
                        ))}
                      </CheckboxList>
                    )}

                    {subtitleChoices.length > 0 && (
                      <CheckboxList label="Altyazılar" value={subs} onChange={setSubs}>
                        {subtitleChoices.map(s => (
                          <CheckboxListItem key={s.url} value={s.url} label={s.name} />
                        ))}
                      </CheckboxList>
                    )}

                    <Switch
                      label="Bitince klasöre otomatik kaydet"
                      value={saveToDevice}
                      onChange={v => {
                        setSaveToDevice(v);
                        updateDownloadSettings({autoSaveToFolder: v});
                      }}
                    />
                  </VStack>
                </div>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Vazgeç" variant="ghost" onClick={onClose} />
              <Button
                label="Hemen İndir"
                variant="primary"
                icon={<Icon icon={DownloadSimple} />}
                onClick={confirm}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
