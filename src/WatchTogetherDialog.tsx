import {useEffect, useRef, useState} from 'react';
import Hls from 'hls.js';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent} from '@astryxdesign/core/Layout';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Selector} from '@astryxdesign/core/Selector';
import {Card} from '@astryxdesign/core/Card';
import {Banner} from '@astryxdesign/core/Banner';
import {Icon} from '@astryxdesign/core/Icon';
import {Copy, PaperPlaneTilt, Play, SignIn, UsersThree} from '@phosphor-icons/react';
import type {MediaItem} from './api';
import {api} from './api';
import {useActiveProfile} from './profiles';

interface RoomMessage {
  id: string;
  sender: string;
  text: string;
  at: number;
}

interface WatchRoomState {
  code: string;
  title: string;
  mediaUrl: string;
  streamUrl: string;
  poster: string;
  playing: boolean;
  position: number;
  updatedAt: number;
  host: string;
  participantCount: number;
  messages: RoomMessage[];
}

export function WatchTogetherDialog({
  initialTitle,
  catalog,
  onClose,
}: {
  initialTitle?: string | null;
  catalog: MediaItem[];
  onClose: () => void;
}) {
  const profile = useActiveProfile();
  const displayName = profile?.name || 'İzleyici';
  const [selectedUrl, setSelectedUrl] = useState<string>(() => {
    if (initialTitle) {
      const match = catalog.find(c => c.title.toLowerCase() === initialTitle.toLowerCase());
      if (match) return match.url;
    }
    return catalog.find(c => c.mediaType === 'movie')?.url ?? catalog[0]?.url ?? '';
  });
  const [joinCode, setJoinCode] = useState('');
  const [room, setRoom] = useState<WatchRoomState | null>(null);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const suppressSyncRef = useRef(false);

  const movieOptions = catalog.slice(0, 30).map(c => ({
    value: c.url,
    label: `${c.title}${c.year ? ` (${c.year})` : ''}`,
  }));

  const createRoom = async () => {
    setBusy(true);
    setError(null);
    try {
      const chosen = catalog.find(c => c.url === selectedUrl);
      let streamUrl = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
      if (chosen) {
        const res = await api.movieStream(chosen).catch(() => null);
        if (res?.streamUrl) streamUrl = res.streamUrl;
      }
      const resp = await fetch('/api/ozgur/rooms', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          title: chosen?.title || initialTitle || 'Birlikte İzle Odası',
          mediaUrl: chosen?.url || '',
          streamUrl,
          poster: chosen?.poster || '',
          host: displayName,
        }),
      });
      if (!resp.ok) throw new Error(await resp.text());
      const created = (await resp.json()) as WatchRoomState;
      setRoom(created);
      setMessages(created.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Oda oluşturulamadı');
    } finally {
      setBusy(false);
    }
  };

  const joinRoom = async () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      const resp = await fetch(`/api/ozgur/rooms/${encodeURIComponent(code)}`);
      if (!resp.ok) throw new Error(await resp.text());
      const joined = (await resp.json()) as WatchRoomState;
      setRoom(joined);
      setMessages(joined.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Oda bulunamadı');
    } finally {
      setBusy(false);
    }
  };

  // Subscribe to SSE room updates
  useEffect(() => {
    if (!room?.code) return undefined;
    const es = new EventSource(`/api/ozgur/rooms/${encodeURIComponent(room.code)}/events`);
    es.addEventListener('state', ev => {
      const state = JSON.parse((ev as MessageEvent).data) as WatchRoomState;
      setRoom(state);
      setMessages(state.messages);
    });
    es.addEventListener('presence', ev => {
      const data = JSON.parse((ev as MessageEvent).data) as {participantCount: number};
      setRoom(prev => (prev ? {...prev, participantCount: data.participantCount} : prev));
    });
    es.addEventListener('sync', ev => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        playing: boolean;
        position: number;
        sender: string;
      };
      if (data.sender === displayName) return;
      const video = videoRef.current;
      if (!video) return;
      suppressSyncRef.current = true;
      if (Math.abs(video.currentTime - data.position) > 1.5) {
        video.currentTime = data.position;
      }
      if (data.playing && video.paused) void video.play().catch(() => {});
      else if (!data.playing && !video.paused) video.pause();
      window.setTimeout(() => {
        suppressSyncRef.current = false;
      }, 350);
    });
    es.addEventListener('chat', ev => {
      const msg = JSON.parse((ev as MessageEvent).data) as RoomMessage;
      setMessages(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
    });
    return () => es.close();
  }, [room?.code, displayName]);

  // Attach HLS / MP4 video
  useEffect(() => {
    const video = videoRef.current;
    const url = room?.streamUrl;
    if (!video || !url) return undefined;
    if (url.toLowerCase().includes('.m3u8') && Hls.isSupported()) {
      const hls = new Hls();
      hls.loadSource(url);
      hls.attachMedia(video);
      return () => hls.destroy();
    }
    video.src = url;
    return () => {
      video.removeAttribute('src');
    };
  }, [room?.streamUrl]);

  const sendSync = async (playing: boolean, position: number) => {
    if (!room?.code || suppressSyncRef.current) return;
    await fetch(`/api/ozgur/rooms/${encodeURIComponent(room.code)}/sync`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({playing, position, sender: displayName}),
    }).catch(() => {});
  };

  const sendChat = async () => {
    const text = chatDraft.trim();
    if (!text || !room?.code) return;
    setChatDraft('');
    await fetch(`/api/ozgur/rooms/${encodeURIComponent(room.code)}/chat`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text, sender: displayName}),
    }).catch(() => {});
  };

  const copyCode = async () => {
    if (!room?.code) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog isOpen width={920} maxHeight="92dvh" onOpenChange={open => !open && onClose()}>
      <Layout
        header={
          <DialogHeader
            title={room ? `Birlikte İzle · ${room.title}` : 'Canlı Birlikte İzle Odası'}
            onOpenChange={open => !open && onClose()}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              {error && <Banner status="error" title="Oda hatası" description={error} collapsible={false} />}

              {!room ? (
                <HStack gap={4} wrap="wrap" vAlign="stretch">
                  <StackItem size="fill" style={{minWidth: 280}}>
                    <Card padding={4}>
                      <VStack gap={3}>
                        <HStack gap={2} vAlign="center">
                          <Icon icon={UsersThree} />
                          <Heading level={4}>Yeni Oda Oluştur</Heading>
                        </HStack>
                        <Text type="supporting" color="secondary">
                          Arkadaşlarınla aynı anda eşzamanlı izle ve canlı sohbet et.
                        </Text>
                        {movieOptions.length > 0 && (
                          <Selector
                            label="İçerik seç"
                            options={movieOptions}
                            value={selectedUrl}
                            onChange={v => setSelectedUrl(v ?? '')}
                          />
                        )}
                        <Button
                          label="Oda Başlat"
                          variant="primary"
                          icon={<Icon icon={Play} />}
                          isLoading={busy}
                          onClick={() => void createRoom()}
                        />
                      </VStack>
                    </Card>
                  </StackItem>

                  <StackItem size="fill" style={{minWidth: 260}}>
                    <Card padding={4}>
                      <VStack gap={3}>
                        <HStack gap={2} vAlign="center">
                          <Icon icon={SignIn} />
                          <Heading level={4}>Odaya Katıl</Heading>
                        </HStack>
                        <Text type="supporting" color="secondary">
                          Arkadaşının paylaştığı 6 haneli oda kodunu gir.
                        </Text>
                        <TextInput
                          label="Oda Kodu"
                          placeholder="Örn. A4F92C"
                          value={joinCode}
                          onChange={setJoinCode}
                          onKeyDown={e => {
                            if (e.key === 'Enter') void joinRoom();
                          }}
                        />
                        <Button
                          label="Katıl"
                          variant="secondary"
                          isLoading={busy}
                          isDisabled={!joinCode.trim()}
                          onClick={() => void joinRoom()}
                        />
                      </VStack>
                    </Card>
                  </StackItem>
                </HStack>
              ) : (
                <VStack gap={4}>
                  <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
                    <HStack gap={3} vAlign="center">
                      <Text weight="semibold">Oda Kodu: {room.code}</Text>
                      <Button
                        label={copied ? 'Kopyalandı' : 'Kodu Kopyala'}
                        size="sm"
                        variant="secondary"
                        icon={<Icon icon={Copy} />}
                        onClick={() => void copyCode()}
                      />
                    </HStack>
                    <Text type="supporting" color="secondary">
                      {room.participantCount} izleyici çevrimiçi · Eşzamanlı oynatma aktif
                    </Text>
                  </HStack>

                  <HStack gap={4} wrap="wrap" vAlign="stretch">
                    <StackItem size="fill" style={{minWidth: 360}}>
                      <video
                        ref={videoRef}
                        controls
                        playsInline
                        onPlay={e => void sendSync(true, e.currentTarget.currentTime)}
                        onPause={e => void sendSync(false, e.currentTarget.currentTime)}
                        onSeeked={e => void sendSync(!e.currentTarget.paused, e.currentTarget.currentTime)}
                        style={{
                          width: '100%',
                          aspectRatio: '16 / 9',
                          borderRadius: 12,
                          background: '#000',
                        }}
                      />
                    </StackItem>

                    <StackItem size="fill" style={{minWidth: 260, maxWidth: 340}}>
                      <Card padding={3}>
                        <VStack gap={3} height="100%">
                          <Heading level={4}>Oda Sohbeti</Heading>
                          <div
                            style={{
                              flex: 1,
                              minHeight: 200,
                              maxHeight: 280,
                              overflowY: 'auto',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 8,
                            }}>
                            {messages.map(m => (
                              <VStack key={m.id} gap={0}>
                                <Text type="supporting" weight="semibold">
                                  {m.sender}
                                </Text>
                                <Text type="supporting" color="secondary">
                                  {m.text}
                                </Text>
                              </VStack>
                            ))}
                          </div>
                          <HStack gap={2}>
                            <TextInput
                              label="Mesaj"
                              isLabelHidden
                              placeholder="Mesaj yaz…"
                              value={chatDraft}
                              onChange={setChatDraft}
                              onKeyDown={e => {
                                if (e.key === 'Enter') void sendChat();
                              }}
                            />
                            <Button
                              label="Gönder"
                              variant="primary"
                              icon={<Icon icon={PaperPlaneTilt} />}
                              onClick={() => void sendChat()}
                            />
                          </HStack>
                        </VStack>
                      </Card>
                    </StackItem>
                  </HStack>
                </VStack>
              )}
            </VStack>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}
