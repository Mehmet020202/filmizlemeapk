import {useEffect, useRef, useState} from 'react';
import {Layout, LayoutContent, LayoutHeader} from '@astryxdesign/core/Layout';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Card} from '@astryxdesign/core/Card';
import {Banner} from '@astryxdesign/core/Banner';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Backspace,
  House,
  MagnifyingGlass,
  PlayPause,
  SpeakerHigh,
  SpeakerLow,
  SpeakerX,
  Rewind,
  FastForward,
  Check,
  CornersOut,
} from '@phosphor-icons/react';
import {hideSplash} from './splash';

export function MobileRemotePage() {
  const initialPin = new URLSearchParams(window.location.search).get('pin') ?? '';
  const [pin, setPin] = useState(initialPin);
  const [activePin, setActivePin] = useState(initialPin);
  const [textInput, setTextInput] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastTouch = useRef<{x: number; y: number} | null>(null);

  useEffect(() => {
    hideSplash();
  }, []);

  const sendCommand = async (payload: {action: string; query: string; x?: number; y?: number}) => {
    if (!activePin.trim()) {
      setError('Lütfen ekranda görünen 4 haneli PIN kodunu girin.');
      return;
    }
    setError(null);
    try {
      const res = await fetch('/api/ozgur/remote/send', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({pin: activePin.trim(), ...payload}),
      });
      if (!res.ok) {
        throw new Error(await res.text());
      }
      setStatus('Komut iletildi');
      window.setTimeout(() => setStatus(null), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kumanda bağlantısı kurulamadı');
    }
  };

  const sendText = async () => {
    const q = textInput.trim();
    if (!q) return;
    await sendCommand({action: 'search', query: q});
    setTextInput('');
  };

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader>
          <HStack gap={3} vAlign="center" hAlign="between" width="100%">
            <VStack gap={0}>
              <Heading level={3}>Özgürce İzle Kumanda</Heading>
              <Text type="supporting" color="secondary">
                {activePin ? `Bağlı PIN: ${activePin}` : 'PIN ile bağlan'}
              </Text>
            </VStack>
            {status && (
              <Text type="supporting" color="secondary">
                {status}
              </Text>
            )}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent>
          <VStack gap={4} maxWidth={480} paddingBlockEnd={6} style={{marginInline: 'auto'}}>
            {!activePin && (
              <Card padding={4}>
                <VStack gap={3}>
                  <Heading level={4}>Ekrandaki PIN kodunu gir</Heading>
                  <HStack gap={2}>
                    <TextInput
                      label="Kumanda PIN"
                      isLabelHidden
                      placeholder="4 haneli PIN"
                      value={pin}
                      onChange={setPin}
                    />
                    <Button label="Bağlan" variant="primary" onClick={() => setActivePin(pin.trim())} />
                  </HStack>
                </VStack>
              </Card>
            )}

            {error && <Banner status="error" title="Bağlantı sorunu" description={error} collapsible={false} />}

            <Card padding={4}>
              <VStack gap={3} hAlign="center">
                <IconButton
                  label="Yukarı"
                  size="lg"
                  variant="secondary"
                  icon={<Icon icon={ArrowUp} />}
                  onClick={() => void sendCommand({action: 'key', query: 'up'})}
                />
                <HStack gap={3} vAlign="center">
                  <IconButton
                    label="Sol"
                    size="lg"
                    variant="secondary"
                    icon={<Icon icon={ArrowLeft} />}
                    onClick={() => void sendCommand({action: 'key', query: 'left'})}
                  />
                  <Button
                    label="OK"
                    size="lg"
                    variant="primary"
                    icon={<Icon icon={Check} />}
                    onClick={() => void sendCommand({action: 'key', query: 'ok'})}
                  />
                  <IconButton
                    label="Sağ"
                    size="lg"
                    variant="secondary"
                    icon={<Icon icon={ArrowRight} />}
                    onClick={() => void sendCommand({action: 'key', query: 'right'})}
                  />
                </HStack>
                <IconButton
                  label="Aşağı"
                  size="lg"
                  variant="secondary"
                  icon={<Icon icon={ArrowDown} />}
                  onClick={() => void sendCommand({action: 'key', query: 'down'})}
                />
                <HStack gap={3} paddingBlockStart={2}>
                  <Button
                    label="Geri"
                    variant="secondary"
                    icon={<Icon icon={ArrowLeft} />}
                    onClick={() => void sendCommand({action: 'key', query: 'back'})}
                  />
                  <Button
                    label="Ana Sayfa"
                    variant="secondary"
                    icon={<Icon icon={House} />}
                    onClick={() => void sendCommand({action: 'key', query: 'home'})}
                  />
                </HStack>
              </VStack>
            </Card>

            <Card padding={4}>
              <VStack gap={3}>
                <Text type="supporting" color="secondary">
                  Oynatma ve Ses
                </Text>
                <HStack gap={2} hAlign="center" wrap="wrap">
                  <IconButton
                    label="10s Geri"
                    variant="secondary"
                    icon={<Icon icon={Rewind} />}
                    onClick={() => void sendCommand({action: 'key', query: 'rewind'})}
                  />
                  <Button
                    label="Oynat / Duraklat"
                    variant="primary"
                    icon={<Icon icon={PlayPause} />}
                    onClick={() => void sendCommand({action: 'key', query: 'playpause'})}
                  />
                  <IconButton
                    label="10s İleri"
                    variant="secondary"
                    icon={<Icon icon={FastForward} />}
                    onClick={() => void sendCommand({action: 'key', query: 'forward'})}
                  />
                </HStack>
                <HStack gap={2} hAlign="center" wrap="wrap">
                  <IconButton
                    label="Sesi Azalt"
                    variant="secondary"
                    icon={<Icon icon={SpeakerLow} />}
                    onClick={() => void sendCommand({action: 'key', query: 'voldown'})}
                  />
                  <IconButton
                    label="Sessize Al"
                    variant="secondary"
                    icon={<Icon icon={SpeakerX} />}
                    onClick={() => void sendCommand({action: 'key', query: 'mute'})}
                  />
                  <IconButton
                    label="Sesi Artır"
                    variant="secondary"
                    icon={<Icon icon={SpeakerHigh} />}
                    onClick={() => void sendCommand({action: 'key', query: 'volup'})}
                  />
                  <IconButton
                    label="Tam Ekran"
                    variant="secondary"
                    icon={<Icon icon={CornersOut} />}
                    onClick={() => void sendCommand({action: 'key', query: 'fullscreen'})}
                  />
                </HStack>
              </VStack>
            </Card>

            <Card padding={4}>
              <VStack gap={3}>
                <Text type="supporting" color="secondary">
                  Arama ve Metin Gönder
                </Text>
                <HStack gap={2}>
                  <TextInput
                    label="Metin"
                    isLabelHidden
                    placeholder="Film veya dizi adı yaz…"
                    value={textInput}
                    onChange={setTextInput}
                    onKeyDown={e => {
                      if (e.key === 'Enter') void sendText();
                    }}
                  />
                  <IconButton
                    label="Sil"
                    variant="secondary"
                    icon={<Icon icon={Backspace} />}
                    onClick={() => void sendCommand({action: 'key', query: 'backspace'})}
                  />
                  <Button
                    label="Ara"
                    variant="primary"
                    icon={<Icon icon={MagnifyingGlass} />}
                    onClick={() => void sendText()}
                  />
                </HStack>
              </VStack>
            </Card>

            <Card padding={4}>
              <VStack gap={2}>
                <Text type="supporting" color="secondary">
                  Dokunmatik Yüzey (İmleci hareket ettir, dokunarak tıkla)
                </Text>
                <div
                  role="application"
                  aria-label="Dokunmatik yüzey"
                  onTouchStart={e => {
                    const t = e.touches[0];
                    if (t) lastTouch.current = {x: t.clientX, y: t.clientY};
                  }}
                  onTouchMove={e => {
                    const t = e.touches[0];
                    if (!t || !lastTouch.current) return;
                    const dx = Math.round((t.clientX - lastTouch.current.x) * 1.6);
                    const dy = Math.round((t.clientY - lastTouch.current.y) * 1.6);
                    lastTouch.current = {x: t.clientX, y: t.clientY};
                    if (dx || dy) void sendCommand({action: 'mouse', query: 'move', x: dx, y: dy});
                  }}
                  onClick={() => void sendCommand({action: 'mouse', query: 'click'})}
                  style={{
                    height: 140,
                    borderRadius: 12,
                    border: '1px dashed currentColor',
                    display: 'grid',
                    placeItems: 'center',
                    touchAction: 'none',
                    opacity: 0.75,
                    cursor: 'pointer',
                  }}>
                  <Text type="supporting" color="secondary">
                    Parmağınla sürükle · Tıklamak için dokun
                  </Text>
                </div>
              </VStack>
            </Card>
          </VStack>
        </LayoutContent>
      }
    />
  );
}
