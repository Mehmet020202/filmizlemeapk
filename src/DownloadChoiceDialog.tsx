import {useEffect, useMemo, useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {Token} from '@astryxdesign/core/Token';
import {Button} from '@astryxdesign/core/Button';
import {Banner} from '@astryxdesign/core/Banner';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Center} from '@astryxdesign/core/Center';
import {RadioList, RadioListItem} from '@astryxdesign/core/RadioList';
import {CheckboxList, CheckboxListItem} from '@astryxdesign/core/CheckboxList';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {Card} from '@astryxdesign/core/Card';
import {Icon} from '@astryxdesign/core/Icon';
import {DownloadSimple, FolderOpen} from '@phosphor-icons/react';

import type {StreamVariant, SubtitleTrack} from './api';
import {errorText, looksLikeHls} from './api';
import {
  canPickDownloadFolder,
  formatBytes,
  getDownloadOptions,
  pickDownloadFolder,
  resetDownloadFolder,
  useDownloadFolder,
} from './downloads';
import type {DownloadChoice, DownloadOptions} from './downloads';
import {sourceDisplayName, visibleSite} from './sourceLabel';

const CONNECTION_OPTIONS = [
  {value: '4', label: '4 Bağlantı (Dengeli)'},
  {value: '8', label: '8 Bağlantı (Önerilen • IDM Hızlı)'},
  {value: '16', label: '16 Bağlantı (Maksimum Hız)'},
];

/**
 * IDM tarzı indirme seçenekleri penceresi:
 * - Kaynak / Site / Format seçimi (`sources` varsa)
 * - Dosya boyutu & HTTP Range çoklu bağlantı doğrulaması
 * - HLS kalite seçenekleri, ses / altyazı seçimi
 * - Paralel bağlantı sayısı (4 / 8 / 16) ve cihaza otomatik kaydetme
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
  /** Biliniyorsa boyut tahmini için (sn). */
  durationSec?: number;
  sidecarSubtitles: SubtitleTrack[];
  onConfirm: (choice: DownloadChoice) => void;
  onClose: () => void;
}) {
  const hasMultipleSources = Boolean(sources && sources.length > 0);
  const clampedInitial = sources && sources.length > 0 ? Math.min(Math.max(initialSourceIndex, 0), sources.length - 1) : 0;
  const [selectedSourceIdx, setSelectedSourceIdx] = useState(clampedInitial);

  const activeSource = sources && sources.length > 0 ? sources[selectedSourceIdx] ?? sources[0] : null;
  const activeUrl = activeSource?.streamUrl || streamUrl;
  const activeReferer = activeSource ? activeSource.referer || undefined : referer;
  const activeSidecarSubs = useMemo(
    () => (activeSource?.subtitles && activeSource.subtitles.length > 0 ? activeSource.subtitles : sidecarSubtitles),
    [activeSource, sidecarSubtitles],
  );

  const [options, setOptions] = useState<DownloadOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [variant, setVariant] = useState('');
  const [connections, setConnections] = useState('8');
  const [saveToDevice, setSaveToDevice] = useState(true);
  const [audio, setAudio] = useState<string[]>([]);
  const [subs, setSubs] = useState<string[]>([]);
  const folder = useDownloadFolder();
  const folderPickerAvailable = canPickDownloadFolder();

  useEffect(() => {
    let cancelled = false;
    setOptions(null);
    setError(null);
    getDownloadOptions(activeUrl, activeReferer).then(
      opts => {
        if (cancelled) return;
        setOptions(opts);
        setVariant(opts.variants[0]?.url ?? activeUrl);
        setAudio(opts.audio.map(a => a.url));
        const all = [
          ...opts.subtitles.map(s => ({url: s.url, lang: s.language, name: s.name})),
          ...activeSidecarSubs.map(s => ({url: s.file, lang: s.language, name: s.label})),
        ];
        setSubs(all.filter(s => /^tr|türk/i.test(`${s.lang} ${s.name}`)).map(s => s.url));
      },
      err => !cancelled && setError(errorText(err)),
    );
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

  const estimate = (bandwidth: number) =>
    durationSec && bandwidth > 0 ? `≈ ${formatBytes((bandwidth / 8) * durationSec)}` : undefined;

  const confirm = () => {
    const chosenVariant = options?.variants.find(x => x.url === variant) ?? options?.variants[0];
    const targetUrl = options?.kind === 'hls' ? variant || activeUrl : activeUrl;
    const qualityLabel =
      options?.kind === 'hls'
        ? chosenVariant?.label || activeSource?.quality || 'HLS'
        : activeSource?.quality || chosenVariant?.label || 'MP4';
    onConfirm({
      variantUrl: targetUrl,
      referer: activeReferer,
      quality: qualityLabel,
      connections: Number(connections) || 8,
      saveToDevice,
      audio: options ? options.audio.filter(a => audio.includes(a.url)).map(a => ({url: a.url, name: a.name, language: a.language})) : [],
      subtitles: subtitleChoices.filter(s => subs.includes(s.url)),
    });
  };

  return (
    <Dialog isOpen width={560} maxHeight="90dvh" onOpenChange={open => !open && onClose()}>
      <Layout
        header={<DialogHeader title="IDM Hızlı İndirme Seçenekleri" subtitle={title} onOpenChange={open => !open && onClose()} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {hasMultipleSources && sources && (
                <RadioList
                  label={`Video kaynağı ve kalite seç (${sources.length} kaynak)`}
                  description="İndirmek istediğin video barındırıcıyı, kaliteyi ve formatı seç. Farklı bir sunucu seçebilirsin."
                  value={String(selectedSourceIdx)}
                  onChange={v => v && setSelectedSourceIdx(Number(v))}>
                  {sources.map((s, i) => {
                    const site = visibleSite(s.label);
                    const kind = looksLikeHls(s) ? 'HLS' : 'MP4';
                    const details = [s.quality || 'HD', kind, site, s.subtitles.length > 0 ? `${s.subtitles.length} altyazı` : null]
                      .filter(Boolean)
                      .join(' • ');
                    return (
                      <RadioListItem
                        key={`${s.streamUrl}-${i}`}
                        value={String(i)}
                        label={sourceDisplayName(s.label, i)}
                        description={details}
                      />
                    );
                  })}
                </RadioList>
              )}

              {error ? (
                <Banner status="warning" title="Ön bilgi alınamadı, yine de indirilebilir" description={`${error} — Seçili kaynakla doğrudan IDM indirmesi başlatabilirsin.`} collapsible={false} />
              ) : !options ? (
                <Center padding={6}>
                  <Spinner size="md" label="Sunucu, dosya boyutu ve kalite özellikleri kontrol ediliyor…" />
                </Center>
              ) : (
                <VStack gap={4}>
                  <HStack gap={2} wrap="wrap" vAlign="center">
                    <Token
                      label={options.kind === 'hls' ? 'HLS Çoklu Parça' : 'Doğrudan Video'}
                      color="blue"
                      size="sm"
                    />
                    {options.sizeBytes && options.sizeBytes > 0 ? (
                      <Token label={`Dosya boyutu: ${formatBytes(options.sizeBytes)}`} color="green" size="sm" />
                    ) : (
                      <Token label="Boyut: Akış sırasında hesaplanır" size="sm" />
                    )}
                    <Token
                      label={
                        options.kind === 'file' && options.acceptRanges
                          ? 'Range destekli • Çoklu parça hızlandırma'
                          : options.kind === 'hls'
                            ? 'Paralel HLS segment motoru'
                            : 'Yüksek hızlı akış'
                      }
                      color="purple"
                      size="sm"
                    />
                  </HStack>

                  {options.kind === 'hls' && options.variants.length > 1 && (
                    <RadioList label="Çözünürlük / Kalite" value={variant} onChange={setVariant}>
                      {options.variants.map(v => (
                        <RadioListItem key={v.url} value={v.url} label={v.label} description={estimate(v.bandwidth)} />
                      ))}
                    </RadioList>
                  )}

                  <Selector
                    label="IDM paralel bağlantı sayısı"
                    description="Dosyayı aynı anda kaç parçaya bölerek indireceğini belirler."
                    options={CONNECTION_OPTIONS}
                    value={connections}
                    onChange={v => setConnections(v ?? '8')}
                  />

                  {options.audio.length > 0 && (
                    <CheckboxList
                      label="Ses kanalları"
                      description="Seçilen ses parçaları videoya eklenir."
                      value={audio}
                      onChange={setAudio}>
                      {options.audio.map(a => (
                        <CheckboxListItem
                          key={a.url}
                          value={a.url}
                          label={a.name}
                          description={a.isDefault ? 'Varsayılan' : undefined}
                        />
                      ))}
                    </CheckboxList>
                  )}

                  {subtitleChoices.length > 0 && (
                    <CheckboxList label="Altyazılar" description="Video ile birlikte indirilir." value={subs} onChange={setSubs}>
                      {subtitleChoices.map(s => (
                        <CheckboxListItem key={s.url} value={s.url} label={s.name} description={s.language || undefined} />
                      ))}
                    </CheckboxList>
                  )}

                  <Switch
                    label="İndirme bitince cihaza otomatik kaydet"
                    description="İndirme tamamlandığında dosya aşağıda seçilen varsayılan klasöre otomatik kaydedilir."
                    value={saveToDevice}
                    onChange={setSaveToDevice}
                  />
                </VStack>
              )}

              <Card padding={3}>
                <VStack gap={2}>
                  <HStack gap={2} vAlign="center">
                    <Icon icon={FolderOpen} />
                    <Text weight="semibold">Kaydedilecek Varsayılan Klasör</Text>
                  </HStack>
                  <Text type="supporting" color="secondary">
                    {folder.label}
                  </Text>
                  {folderPickerAvailable && (
                    <HStack gap={2} wrap="wrap">
                      <Button
                        label="Varsayılan Klasör Seç"
                        variant="secondary"
                        size="sm"
                        icon={<Icon icon={FolderOpen} />}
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
              </Card>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Vazgeç" variant="ghost" onClick={onClose} />
              <Button
                label="İndirmeyi Başlat"
                variant="primary"
                icon={<Icon icon={DownloadSimple} />}
                isDisabled={!options && !error}
                onClick={confirm}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
