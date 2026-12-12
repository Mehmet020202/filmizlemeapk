import {useCallback, useEffect, useRef, useState} from 'react';
import {ChatComposer, ChatLayout, ChatMessage, ChatMessageBubble, ChatMessageList} from '@astryxdesign/core/Chat';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Grid} from '@astryxdesign/core/Grid';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Token} from '@astryxdesign/core/Token';
import {Icon} from '@astryxdesign/core/Icon';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Robot, Sparkle} from '@phosphor-icons/react';

import type {MediaItem} from './api';
import {api} from './api';
import {MediaCard} from './MediaGrid';
import {metaOf} from './meta';
import {ROBOT_SUGGESTIONS, askRobot} from './robot';

interface Message {
  id: number;
  sender: 'user' | 'assistant';
  text: string;
  items: MediaItem[];
  moodTag?: string;
  followUpPrompts?: string[];
}

interface ContentRobotProps {
  catalog: MediaItem[];
  busyUrl: string | null;
  onOpen: (item: MediaItem) => void;
}

const GREETING: Message = {
  id: 0,
  sender: 'assistant',
  text: 'Merhaba, ben yapay zeka destekli içerik robotuyum. Ruh halini, sevdiğin türleri ya da aklındaki sahneyi yaz; sana katalogdan ve açık arşivden film/dizi seçeyim.',
  items: [],
};

interface AiRecommendResponse {
  reply: string;
  matchedTitles: string[];
  searchQueries: string[];
  moodTag: string;
  followUpPrompts: string[];
}

export function ContentRobot({catalog, busyUrl, onOpen}: ContentRobotProps) {
  const [messages, setMessages] = useState<Message[]>([GREETING]);
  const [draft, setDraft] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [aiReady, setAiReady] = useState(false);
  const nextId = useRef(1);

  useEffect(() => {
    fetch('/api/ozgur/ai/status')
      .then(r => (r.ok ? r.json() : {configured: false}))
      .then((d: {configured?: boolean}) => setAiReady(Boolean(d.configured)))
      .catch(() => setAiReady(false));
  }, []);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || isThinking) return;
      setDraft('');
      setMessages(list => [...list, {id: nextId.current++, sender: 'user', text, items: []}]);
      setIsThinking(true);
      try {
        if (aiReady) {
          const catalogSummary = catalog.slice(0, 40).map(item => ({
            title: item.title,
            year: item.year,
            mediaType: item.mediaType,
            genres: metaOf(item)?.genres ?? [],
            description: item.description,
          }));
          const aiRes = await fetch('/api/ozgur/ai/recommend', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({prompt: text, catalogSummary}),
          });
          if (aiRes.ok) {
            const data = (await aiRes.json()) as AiRecommendResponse;
            const wanted = new Set(data.matchedTitles.map(t => t.toLocaleLowerCase('tr-TR')));
            const matched: MediaItem[] = catalog.filter(
              c =>
                wanted.has(c.title.toLocaleLowerCase('tr-TR')) ||
                (c.originalTitle && wanted.has(c.originalTitle.toLocaleLowerCase('tr-TR'))),
            );
            if (matched.length < 3 && data.searchQueries.length > 0) {
              const extra = await api.search(data.searchQueries[0]).catch(() => []);
              const seen = new Set(matched.map(m => m.url));
              for (const item of extra) {
                if (!seen.has(item.url)) {
                  seen.add(item.url);
                  matched.push(item);
                }
                if (matched.length >= 6) break;
              }
            }
            setMessages(list => [
              ...list,
              {
                id: nextId.current++,
                sender: 'assistant',
                text: data.reply,
                items: matched.slice(0, 6),
                moodTag: data.moodTag,
                followUpPrompts: data.followUpPrompts,
              },
            ]);
            return;
          }
        }
        const reply = await askRobot(text, catalog, api.search);
        setMessages(list => [...list, {id: nextId.current++, sender: 'assistant', ...reply}]);
      } catch {
        const reply = await askRobot(text, catalog, api.search).catch(() => ({
          text: 'Şu an sağlayıcılara ulaşamadım, birazdan tekrar dene.',
          items: [] as MediaItem[],
        }));
        setMessages(list => [...list, {id: nextId.current++, sender: 'assistant', ...reply}]);
      } finally {
        setIsThinking(false);
      }
    },
    [aiReady, catalog, isThinking],
  );

  const robotAvatar = <Icon icon={aiReady ? Sparkle : Robot} color="secondary" />;

  return (
    <VStack height="100%">
      <ChatLayout
        density="compact"
        composer={
          <ChatComposer
            density="compact"
            value={draft}
            onChange={setDraft}
            onSubmit={value => void send(value)}
            placeholder="Ruh halini yaz veya içerik iste…"
            isDisabled={isThinking}
            drawer={
              <HStack gap={2} wrap="wrap" paddingBlockEnd={1}>
                {ROBOT_SUGGESTIONS.map(s => (
                  <Token key={s.label} label={s.label} size="sm" onClick={() => void send(s.prompt)} />
                ))}
              </HStack>
            }
          />
        }>
        <ChatMessageList density="compact" gap={3} isStreaming={isThinking}>
          <VStack gap={1} paddingBlockStart={2} paddingBlockEnd={3}>
            <HStack gap={2} vAlign="center">
              {robotAvatar}
              <Heading level={3}>İçerik Robotu</Heading>
            </HStack>
            <Text type="supporting" color="secondary">
              {catalog.length > 0
                ? `${catalog.length} içerik ve açık arşiv arasından ${aiReady ? 'akıllı öneri' : 'seçim'} yapıyor`
                : 'Katalog yükleniyor…'}
            </Text>
          </VStack>
          {messages.map(m => (
            <ChatMessage key={m.id} sender={m.sender} avatar={m.sender === 'assistant' ? robotAvatar : undefined}>
              <VStack gap={2}>
                <ChatMessageBubble variant={m.sender === 'assistant' ? 'ghost' : 'filled'}>
                  <VStack gap={1}>
                    {m.moodTag && (
                      <Text type="supporting" color="accent" weight="semibold">
                        {m.moodTag}
                      </Text>
                    )}
                    <Text>{m.text}</Text>
                  </VStack>
                </ChatMessageBubble>
                {m.items.length > 0 && (
                  <Grid columns={{minWidth: 120, max: 3}} gap={3}>
                    {m.items.map(item => (
                      <MediaCard key={item.url} item={item} isBusy={busyUrl === item.url} onOpen={onOpen} />
                    ))}
                  </Grid>
                )}
                {m.followUpPrompts && m.followUpPrompts.length > 0 && (
                  <HStack gap={2} wrap="wrap">
                    {m.followUpPrompts.map(q => (
                      <Token key={q} label={q} size="sm" onClick={() => void send(q)} />
                    ))}
                  </HStack>
                )}
              </VStack>
            </ChatMessage>
          ))}
          {isThinking && (
            <ChatMessage sender="assistant" avatar={robotAvatar}>
              <HStack gap={2} vAlign="center">
                <Spinner size="sm" />
                <Text type="supporting" color="secondary">
                  Düşünüyorum…
                </Text>
              </HStack>
            </ChatMessage>
          )}
        </ChatMessageList>
      </ChatLayout>
    </VStack>
  );
}
