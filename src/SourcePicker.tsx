import {useMemo, useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Section} from '@astryxdesign/core/Section';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Center} from '@astryxdesign/core/Center';
import {Text} from '@astryxdesign/core/Text';
import {Token} from '@astryxdesign/core/Token';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {List, ListItem} from '@astryxdesign/core/List';
import {Icon} from '@astryxdesign/core/Icon';
import {Spinner} from '@astryxdesign/core/Spinner';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {useToast} from '@astryxdesign/core/Toast';
import {DownloadSimple, Lightning, PlayCircle, Screencast} from '@phosphor-icons/react';

import {errorText, looksLikeHls, playableSources} from './api';
import type {MediaItem, StreamResult, StreamVariant} from './api';
import {DownloadChoiceDialog} from './DownloadChoiceDialog';
import type {DownloadChoice} from './downloads';
import {attachDownloadSaveHandle, openDownloadsManager, requestDownloadSaveHandle, startFastDownload} from './downloads';
import {AddToListButton} from './ListMenu';
import {MetaInfo} from './MetaInfo';
import {CastDialog} from './CastDialog';
import {sourceDisplayName, splitSourceLabel, visibleSite} from './sourceLabel';

interface SourcePickerProps {
  title: string;
  /** `null` while the sources are being resolved. */
  stream: StreamResult | null;
  isLoading: boolean;
  /** The movie or series; shows the "Listeye ekle" button. */
  item?: MediaItem | null;
  /** Where to start when sent to a TV (the saved position). */
  castStartAt?: number;
  onChoose: (index: number) => void;
  onClose: () => void;
}

function kindOf(v: StreamVariant): string {
  return v.isHls || v.streamUrl.toLowerCase().includes('.m3u8') ? 'HLS' : 'MP4';
}

function audioOf(name: string): string | null {
  if (/dublaj|dub|dual/i.test(name)) return 'Dublaj';
  if (/altyaz|sub/i.test(name)) return 'Altyazılı';
  return null;
}

/**
 * Shown before playback: every working source with its provider, audio
 * (dub / subtitles) and format. The first one is the verified, recommended
 * pick; choosing nothing special is a single click on it.
 */
export function SourcePicker({title, stream, isLoading, item, castStartAt = 0, onChoose, onClose}: SourcePickerProps) {
  const showToast = useToast();
  const [isCastOpen, setIsCastOpen] = useState(false);
  const [isQueueBusy, setIsQueueBusy] = useState(false);
  const [downloadIndex, setDownloadIndex] = useState<number | null>(null);
  const sources = useMemo(() => playableSources(stream), [stream]);

  const subtitle = isLoading
    ? 'Kaynaklar aranıyor ve test ediliyor…'
    : sources.length > 0
      ? `${sources.length} çalışan kaynak • izlemek veya hızlı indirmek istediğini seç`
      : 'Çalışan kaynak bulunamadı';

  const handleConfirmDownload = async (choice: DownloadChoice) => {
    const fallbackVariant = sources[downloadIndex ?? 0] ?? sources[0];
    if (!fallbackVariant || isQueueBusy) return;
    setDownloadIndex(null);
    setIsQueueBusy(true);
    try {
      const targetUrl = choice.variantUrl || fallbackVariant.streamUrl;
      const saveHandle = choice.saveToDevice ? await requestDownloadSaveHandle(title, targetUrl) : null;
      const job = await startFastDownload({
        title,
        url: targetUrl,
        referer: choice.referer ?? fallbackVariant.referer,
        quality: choice.quality || fallbackVariant.quality,
        connections: choice.connections ?? 8,
        saveToDevice: choice.saveToDevice ?? true,
        subtitles: choice.subtitles,
        audio: choice.audio,
      });
      attachDownloadSaveHandle(job.id, saveHandle);
      showToast({
        body: `IDM Hızlı İndirme başlatıldı (${choice.connections ?? 8}x bağlantı): ${title}`,
        uniqueID: 'fast-download-queue',
      });
      openDownloadsManager(choice.saveToDevice ? job.id : undefined);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      showToast({body: `İndirme başlatılamadı: ${errorText(err)}`, type: 'error'});
    } finally {
      setIsQueueBusy(false);
    }
  };

  const selectedDownloadVariant = downloadIndex !== null ? (sources[downloadIndex] ?? sources[0]) : null;

  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} width={640} maxHeight="88dvh">
      <DialogHeader title={title} subtitle={subtitle} onOpenChange={open => !open && onClose()} />
      <Section variant="transparent" paddingInline={6} paddingBlockStart={4} paddingBlockEnd={6}>
        <VStack gap={4}>
        {/* Shown while sources resolve too: something to read during the wait. */}
        {item && item.mediaType === 'movie' && <MetaInfo item={item} />}
        {isLoading ? (
          <Center padding={8}>
            <VStack gap={3} hAlign="center">
              <Spinner size="lg" label="Kaynaklar hazırlanıyor" />
              <Text type="supporting" color="secondary">
                Siteler taranıyor, bozuk yayınlar eleniyor…
              </Text>
            </VStack>
          </Center>
        ) : sources.length === 0 ? (
          <EmptyState
            isCompact
            title="Oynatılabilir kaynak yok"
            description="Bu içerik için şu an çalışan bir yayın bulunamadı. Biraz sonra yeniden deneyebilirsin."
          />
        ) : (
          <VStack gap={4}>
            <HStack gap={2} wrap="wrap">
              <Button
                label="Önerilen kaynakla hemen izle"
                variant="primary"
                size="lg"
                icon={<Icon icon={Lightning} />}
                onClick={() => onChoose(0)}
              />
              <Button
                label="Hızlı İndir (IDM)"
                variant="secondary"
                size="lg"
                isLoading={isQueueBusy}
                icon={<Icon icon={DownloadSimple} />}
                onClick={() => setDownloadIndex(0)}
              />
              <Button
                label="Televizyonda aç"
                variant="secondary"
                size="lg"
                icon={<Icon icon={Screencast} />}
                onClick={() => setIsCastOpen(true)}
              />
              {item && <AddToListButton item={item} />}
            </HStack>
            <List hasDividers density="compact">
              {sources.map((s, i) => {
                const audio = audioOf(splitSourceLabel(s.label).name);
                const provider = visibleSite(s.label);
                const subs = s.subtitles.length;
                return (
                  <ListItem
                    key={s.streamUrl}
                    label={sourceDisplayName(s.label, i)}
                    description={[
                      s.quality || 'HD',
                      (s.quality || '').toUpperCase().includes(kindOf(s)) ? null : kindOf(s),
                      subs > 0 ? `${subs} altyazı` : null,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                    startContent={<Icon icon={PlayCircle} color={i === 0 ? 'accent' : 'secondary'} />}
                    endContent={
                      <HStack gap={1} vAlign="center">
                        {i === 0 && <Token label="Önerilen" size="sm" color="green" />}
                        {audio && <Token label={audio} size="sm" color={audio === 'Dublaj' ? 'purple' : 'blue'} />}
                        {provider && <Token label={provider} size="sm" />}
                        <IconButton
                          label="Bu kaynaktan hızlı indir"
                          tooltip="Bu kaynaktan hızlı indir"
                          variant="ghost"
                          size="sm"
                          icon={<Icon icon={DownloadSimple} />}
                          onClick={e => {
                            e.stopPropagation();
                            setDownloadIndex(i);
                          }}
                        />
                      </HStack>
                    }
                    onClick={() => onChoose(i)}
                  />
                );
              })}
            </List>
          </VStack>
        )}
        </VStack>
      </Section>
      {isCastOpen && sources[0] && (
        <CastDialog
          request={{
            url: sources[0].streamUrl,
            title,
            poster: item?.poster ?? '',
            isHls: looksLikeHls(sources[0]),
            startAt: castStartAt,
          }}
          onStarted={onClose}
          onClose={() => setIsCastOpen(false)}
        />
      )}
      {downloadIndex !== null && selectedDownloadVariant && (
        <DownloadChoiceDialog
          title={title}
          streamUrl={selectedDownloadVariant.streamUrl}
          referer={selectedDownloadVariant.referer || undefined}
          sources={sources}
          initialSourceIndex={downloadIndex}
          sidecarSubtitles={selectedDownloadVariant.subtitles}
          onConfirm={choice => void handleConfirmDownload(choice)}
          onClose={() => setDownloadIndex(null)}
        />
      )}
    </Dialog>
  );
}
