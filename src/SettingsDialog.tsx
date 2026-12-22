import {useEffect, useState} from 'react';
import type {ReactNode} from 'react';
import styles from './settings.module.css';
import type {Icon as PhosphorIcon} from '@phosphor-icons/react';
import {Bell, GearSix, GlobeSimple, Info, LinkSimple, Palette, PlayCircle, UsersThree, Wrench, X} from '@phosphor-icons/react';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Dialog} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent, LayoutHeader, LayoutPanel} from '@astryxdesign/core/Layout';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Link} from '@astryxdesign/core/Link';
import {Banner} from '@astryxdesign/core/Banner';
import {useMediaQuery} from '@astryxdesign/core/hooks';

import type {MediaItem, ProviderInfo} from './api';
import {
  api,
  canUseNativeProviderVerification,
  clearNativeProviderSession,
  errorText,
  openNativeProviderVerification,
} from './api';
import {invoke} from '@tauri-apps/api/core';
import {useT} from './i18n';
import type {TranslationKey} from './i18n';
import {isTauriRuntime} from './webApi';
import {alwaysAskProfile, setAlwaysAskProfile} from './profiles';
import {PartyIntro} from './party/PartyIntro';
import {updateSettings, useSettings} from './settings';
import {BRAND_LOOKS, BRAND_LOOK_NAMES, DEFAULT_BRAND_LOOK} from './brandLooks';
import {clearErrorLog, errorLogCount, saveErrorLog} from './errorLog';
import type {AudioChoice, Density, Language, Look, ThemeChoice} from './settings';
import {
  disconnectTrakt,
  importTraktLibrary,
  pollDeviceToken,
  requestDeviceCode,
  setTraktClientId,
  setTraktClientSecret,
  useTraktState,
} from './trakt';
import type {TraktDeviceCode} from './trakt';
import {providerDisplayName} from './sourceNames';
import {canPickDownloadFolder, pickDownloadFolder, resetDownloadFolder, useDownloadFolder} from './downloads';

const LANGUAGES: {value: Language; label: string}[] = [
  {value: 'tr', label: 'Türkçe'},
  {value: 'en', label: 'English'},
];

/** Genel ayarlar: görünüm, oynatma, bildirimler, profiller, Trakt ve gösterilecek siteler. */
export interface SettingsTool {
  id: string;
  label: string;
  icon?: ReactNode;
  endContent?: string;
  onClick: () => void;
}

interface ProviderHealth {
  id: string;
  score: number;
  tries: number;
  restingSecs: number;
}

/** Sitelerin sağlık durumu (arka uçtaki health.rs); tarayıcı sürümünde boş. */
function useProviderHealth(): Record<string, ProviderHealth> {
  const [map, setMap] = useState<Record<string, ProviderHealth>>({});
  useEffect(() => {
    let cancelled = false;
    void invoke<ProviderHealth[]>('provider_health')
      .then(list => {
        if (!cancelled) setMap(Object.fromEntries(list.map(h => [h.id, h])));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return map;
}

function healthText(h: ProviderHealth | undefined, t: (key: TranslationKey) => string): string | undefined {
  if (!h || h.tries === 0) return undefined;
  if (h.restingSecs > 0) return t('settings.siteResting').replace('{min}', String(Math.ceil(h.restingSecs / 60)));
  return t('settings.siteScore').replace('{score}', String(Math.round(h.score * 100))).replace('{tries}', String(h.tries));
}

export function SettingsDialog({
  providers,
  catalog = [],
  tools = [],
  onOpenParty,
  onClose,
}: {
  providers: ProviderInfo[];
  catalog?: MediaItem[];
  /** Eskiden dişli menüsündeki araçlar: ayarlar sayfasında "Araçlar" kategorisi. */
  tools?: SettingsTool[];
  /** Birlikte İzle tanıtımındaki "başla" düğmesi: ayarları kapatıp odayı açar. */
  onOpenParty?: () => void;
  onClose: () => void;
}) {
  const [activeId, setActiveId] = useState('appearance');
  const isCompact = useMediaQuery('(max-width: 720px)', false);
  const settings = useSettings();
  const downloadFolder = useDownloadFolder();
  const canPickFolder = canPickDownloadFolder();
  const t = useT();
  const [askProfile, setAskProfile] = useState(alwaysAskProfile);
  const health = useProviderHealth();
  const [logNote, setLogNote] = useState<string | null>(null);
  const trakt = useTraktState();
  const [traktBusy, setTraktBusy] = useState(false);
  const [traktImporting, setTraktImporting] = useState(false);
  const [deviceCode, setDeviceCode] = useState<TraktDeviceCode | null>(null);
  const [traktNote, setTraktNote] = useState<string | null>(null);
  const [traktError, setTraktError] = useState<string | null>(null);
  const [anizmCookie, setAnizmCookie] = useState('');
  const [anizmStatusMsg, setAnizmStatusMsg] = useState<string | null>(null);
  const [anizmBusy, setAnizmBusy] = useState(false);
  const [hdfCookie, setHdfCookie] = useState('');
  const [hdfStatusMsg, setHdfStatusMsg] = useState<string | null>(null);
  const [hdfBusy, setHdfBusy] = useState(false);
  const [hdfLiveStatus, setHdfLiveStatus] = useState<{
    hasCookie: boolean;
    cfBlocked: boolean;
    activeOrigin?: string;
    seyirTurkVip?: boolean;
  } | null>(null);
  const [seyirUser, setSeyirUser] = useState('');
  const [seyirPass, setSeyirPass] = useState('');
  const [seyirBusy, setSeyirBusy] = useState(false);
  const [seyirMsg, setSeyirMsg] = useState<string | null>(null);
  const [seyirStatus, setSeyirStatus] = useState<{
    loggedIn: boolean;
    username: string;
    email: string;
    userId: string;
    vipActive: boolean;
    probeCount?: number;
    lastError: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadHdfStatus = () => {
      void api.providerStatus('hdfilmcehennemi').then(st => {
        if (!cancelled) setHdfLiveStatus(st);
      });
      void api.seyirTurkStatus().then(st => {
        if (!cancelled) setSeyirStatus(st);
      });
    };
    loadHdfStatus();
    window.addEventListener('ozgur:provider-session-updated', loadHdfStatus);
    return () => {
      cancelled = true;
      window.removeEventListener('ozgur:provider-session-updated', loadHdfStatus);
    };
  }, []);

  useEffect(() => {
    if (!deviceCode) return undefined;
    let cancelled = false;
    let delayMs = deviceCode.interval * 1000;
    let timer: number | undefined;

    const tick = async () => {
      if (cancelled) return;
      try {
        const res = await pollDeviceToken(deviceCode.deviceCode);
        if (cancelled) return;
        if (res.status === 'authorized') {
          setDeviceCode(null);
          setTraktError(null);
          setTraktNote('Trakt hesabı başarıyla bağlandı.');
          return;
        }
        if (res.status === 'expired') {
          setDeviceCode(null);
          setTraktError('Doğrulama kodunun süresi doldu. Tekrar dene.');
          return;
        }
        if (res.status === 'denied') {
          setDeviceCode(null);
          setTraktError('Trakt bağlantısı reddedildi.');
          return;
        }
        if (res.status === 'error') {
          setDeviceCode(null);
          setTraktError(res.message);
          return;
        }
        if (res.status === 'slow_down') delayMs += 2000;
      } catch (err) {
        if (cancelled) return;
        setDeviceCode(null);
        setTraktError(errorText(err));
        return;
      }
      timer = window.setTimeout(() => void tick(), delayMs);
    };

    timer = window.setTimeout(() => void tick(), delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [deviceCode]);

  const startTraktConnect = async () => {
    setTraktError(null);
    setTraktNote(null);
    setTraktBusy(true);
    try {
      const code = await requestDeviceCode(trakt.clientId);
      setDeviceCode(code);
    } catch (err) {
      setTraktError(errorText(err));
    } finally {
      setTraktBusy(false);
    }
  };

  const runTraktImport = async () => {
    setTraktError(null);
    setTraktNote(null);
    setTraktImporting(true);
    try {
      const res = await importTraktLibrary(catalog);
      setTraktNote(
        `İçe aktarıldı: ${res.watchedMatched}/${res.watchedTotal} izlenen, ${res.watchlistMatched}/${res.watchlistTotal} izleme listesi öğesi eşleşti.`,
      );
    } catch (err) {
      setTraktError(errorText(err));
    } finally {
      setTraktImporting(false);
    }
  };

  const themes: {value: ThemeChoice; label: string}[] = [
    {value: 'dark', label: t('settings.themeDark')},
    {value: 'light', label: t('settings.themeLight')},
    {value: 'system', label: t('settings.themeSystem')},
  ];

  const looks: {value: Look; label: string}[] = [
    ...BRAND_LOOKS.map(look => ({value: look, label: BRAND_LOOK_NAMES[look][settings.language]})),
    {value: 'neutral', label: t('settings.lookNeutral')},
    {value: 'butter', label: t('settings.lookButter')},
    {value: 'stone', label: t('settings.lookStone')},
    {value: 'gothic', label: t('settings.lookGothic')},
    {value: 'y2k', label: t('settings.lookY2k')},
    {value: 'matcha', label: t('settings.lookMatcha')},
  ];

  const audioOptions: {value: AudioChoice; label: string}[] = [
    {value: 'any', label: t('settings.audioAny')},
    {value: 'dub', label: t('settings.audioDub')},
    {value: 'sub', label: t('settings.audioSub')},
  ];

  const toggleProvider = (id: string, visible: boolean) => {
    const hidden = new Set(settings.hiddenProviders);
    if (visible) hidden.delete(id);
    else hidden.add(id);
    updateSettings({hiddenProviders: [...hidden]});
  };

  const section_appearance = (
        <VStack gap={3}>
          <Heading level={3}>{t('settings.appearance')}</Heading>
          <Switch
            label={t('settings.advancedMode')}
            description={t('settings.advancedModeDesc')}
            value={settings.advancedMode}
            onChange={v => updateSettings({advancedMode: v})}
          />
          <Selector
            label={t('settings.language')}
            description={t('settings.languageDesc')}
            options={LANGUAGES}
            value={settings.language}
            onChange={v => updateSettings({language: (v as Language | null) ?? 'tr'})}
          />
          <Selector
            label={t('settings.theme')}
            options={themes}
            value={settings.theme}
            onChange={v => updateSettings({theme: (v as ThemeChoice | null) ?? 'dark'})}
          />
          {settings.advancedMode && (
          <>
          <Selector
            label={t('settings.look')}
            description={t('settings.lookDesc')}
            options={looks}
            value={settings.look}
            onChange={v => updateSettings({look: (v as Look | null) ?? DEFAULT_BRAND_LOOK, lookPicked: true})}
          />
          <Selector
            label={t('settings.density')}
            description={t('settings.densityDesc')}
            options={[
              {value: 'compact', label: t('settings.densityCompact')},
              {value: 'normal', label: t('settings.densityNormal')},
              {value: 'roomy', label: t('settings.densityRoomy')},
            ]}
            value={settings.density}
            onChange={v => updateSettings({density: (v as Density | null) ?? 'normal'})}
          />
          <Switch
            label={t('settings.tvLayout')}
            description={t('settings.tvLayoutDesc')}
            value={settings.tvLayout}
            onChange={v => updateSettings({tvLayout: v})}
          />
          </>
          )}
        </VStack>
  );
  const section_playback = (
        <VStack gap={3}>
          <Heading level={3}>{t('settings.playback')}</Heading>
          <Selector
            label={t('settings.audio')}
            description={t('settings.audioDesc')}
            options={audioOptions}
            value={settings.audio}
            onChange={v => updateSettings({audio: (v as AudioChoice | null) ?? 'any'})}
          />
          {settings.advancedMode && (
          <Switch
            label={t('settings.normalizeVolume')}
            description={t('settings.normalizeVolumeDesc')}
            value={settings.normalizeVolume}
            onChange={v => updateSettings({normalizeVolume: v})}
          />
          )}
          <Heading level={4}>Varsayılan İndirme Klasörü (IDM)</Heading>
          <Text type="supporting" color="secondary">
            {downloadFolder.label}
          </Text>
          <Text type="supporting" color="secondary">
            Belirlediğin klasör kalıcı olarak kaydedilir; değiştirmek istemediğin sürece tüm video kaynaklarından yapılan indirmeler hep bu yola iner.
          </Text>
          {canPickFolder && (
            <HStack gap={2} wrap="wrap">
              <Button
                label={downloadFolder.isCustom ? 'Varsayılan Klasörü Değiştir' : 'Varsayılan Klasör Seç'}
                variant="secondary"
                size="sm"
                onClick={() => void pickDownloadFolder().catch(() => undefined)}
              />
              {downloadFolder.isCustom && (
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
  );
  const section_notify = (
        <VStack gap={3}>
          <Heading level={3}>{t('settings.notificationsProfiles')}</Heading>
          <Switch
            label={t('settings.notifyNewEpisodes')}
            description={t('settings.notifyNewEpisodesDesc')}
            value={settings.notifyNewEpisodes}
            onChange={v => updateSettings({notifyNewEpisodes: v})}
          />
          <Switch
            label={t('settings.discordPresence')}
            description={t('settings.discordPresenceDesc')}
            value={settings.discordPresence}
            onChange={v => updateSettings({discordPresence: v})}
          />
          {settings.discordPresence && (
            <TextInput
              label={t('settings.discordClientId')}
              placeholder="Örn. 1234567890123456789"
              value={settings.discordClientId}
              onChange={v => updateSettings({discordClientId: v.replace(/[^0-9]/g, '')})}
            />
          )}
          <Switch
            label={t('settings.askProfile')}
            description={t('settings.askProfileDesc')}
            value={askProfile}
            onChange={v => {
              setAlwaysAskProfile(v);
              setAskProfile(v);
            }}
          />
        </VStack>
  );
  const section_trakt = (
        <VStack gap={3}>
          <Heading level={3}>Trakt</Heading>
          <Text type="supporting" color="secondary">
            Trakt hesabını bağlayarak izlediklerini ve izleme listeni içe aktarabilirsin.
          </Text>
          <TextInput
            label="Trakt Client ID"
            placeholder="Trakt uygulamanızın Client ID değeri"
            value={trakt.clientId}
            onChange={setTraktClientId}
          />
          <TextInput
            label="Trakt Client Secret (isteğe bağlı)"
            placeholder="Uygulama gerektiriyorsa Client Secret"
            type="password"
            value={trakt.clientSecret}
            onChange={setTraktClientSecret}
          />
          {deviceCode && (
            <Banner
              status="info"
              title={`Doğrulama kodu: ${deviceCode.userCode}`}
              description={`Aşağıdaki bağlantıyı açıp bu kodu gir. Onayladığında bağlantı otomatik tamamlanır.`}
              collapsible={false}
            />
          )}
          {deviceCode && (
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Link href={deviceCode.verificationUrl} target="_blank" isExternalLink>
                {deviceCode.verificationUrl}
              </Link>
              <Button label="İptal" variant="ghost" size="sm" onClick={() => setDeviceCode(null)} />
            </HStack>
          )}
          {traktError && <Banner status="error" title="Trakt hatası" description={traktError} collapsible={false} />}
          {traktNote && <Banner status="success" title="Trakt" description={traktNote} collapsible={false} />}
          {trakt.connected ? (
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Button
                label="Geçmişi içe aktar"
                variant="primary"
                size="sm"
                isLoading={traktImporting}
                onClick={() => void runTraktImport()}
              />
              <Button
                label="Bağlantıyı kes"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDeviceCode(null);
                  setTraktError(null);
                  setTraktNote('Trakt bağlantısı kesildi.');
                  disconnectTrakt();
                }}
              />
            </HStack>
          ) : (
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Button
                label="Trakt ile bağlan"
                variant="secondary"
                size="sm"
                isLoading={traktBusy}
                isDisabled={!trakt.clientId.trim() || Boolean(deviceCode)}
                onClick={() => void startTraktConnect()}
              />
            </HStack>
          )}
        </VStack>
  );
  const section_sites = (
        <VStack gap={3}>
          <Heading level={3}>{t('settings.sites')}</Heading>
          <Text type="supporting" color="secondary">
            {t('settings.sitesDesc')}
          </Text>
          <Switch
            label={t('settings.showSiteNames')}
            description={t('settings.showSiteNamesDesc')}
            value={settings.showSiteNames}
            onChange={v => updateSettings({showSiteNames: v})}
          />
          {providers.map(p => (
            <Switch
              key={p.id}
              label={providerDisplayName(p, settings.showSiteNames)}
              description={healthText(health[p.id], t)}
              value={!settings.hiddenProviders.includes(p.id)}
              onChange={v => toggleProvider(p.id, v)}
            />
          ))}
          <VStack gap={2} paddingBlockStart={2}>
            <Heading level={4}>seyirTURK VIP Hesabı (Hdfilmcehennemi-2 / hdfilmcehennemi.nl)</Heading>
            <Text type="supporting" color="secondary">
              {seyirStatus?.loggedIn
                ? seyirStatus.vipActive
                  ? `Bağlı hesap: ${seyirStatus.username} (${seyirStatus.email || `ID #${seyirStatus.userId}`}) · VIP aktif — Hdfilmcehennemi-2 (hdfilmcehennemi.nl${seyirStatus.probeCount ? ` · ${seyirStatus.probeCount}+ içerik doğrulandı` : ''}) doğrudan kullanılıyor.`
                  : `Bağlı hesap: ${seyirStatus.username} · ${seyirStatus.lastError || 'VIP yetkisi aktif değil; yedek kaynak kullanılıyor.'}`
                : 'Kendi seyirTURK VIP kullanıcı adı ve şifrenle giriş yap; Hdfilmcehennemi-2 (hdfilmcehennemi.nl) filmleri, dizileri ve yayınları doğrudan uygulamaya gelsin. Bilgiler yalnızca cihazında saklanır.'}
            </Text>
            {seyirStatus?.loggedIn ? (
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Button
                  label="seyirTURK Çıkış Yap"
                  variant="secondary"
                  size="sm"
                  isLoading={seyirBusy}
                  onClick={() => {
                    setSeyirBusy(true);
                    void api
                      .seyirTurkLogout()
                      .then(() => {
                        setSeyirStatus({
                          loggedIn: false,
                          username: '',
                          email: '',
                          userId: '',
                          vipActive: false,
                          lastError: null,
                        });
                        setSeyirMsg('seyirTURK oturumu kapatıldı.');
                      })
                      .catch(err => setSeyirMsg(errorText(err)))
                      .finally(() => setSeyirBusy(false));
                  }}
                />
                {seyirMsg && <Text type="supporting" color="secondary">{seyirMsg}</Text>}
              </HStack>
            ) : (
              <VStack gap={2}>
                <TextInput
                  label="seyirTURK Kullanıcı Adı"
                  placeholder="Kullanıcı adın"
                  value={seyirUser}
                  onChange={setSeyirUser}
                />
                <TextInput
                  label="seyirTURK Şifre"
                  type="password"
                  placeholder="Şifren"
                  value={seyirPass}
                  onChange={setSeyirPass}
                />
                <HStack gap={2} vAlign="center" wrap="wrap">
                  <Button
                    label="seyirTURK ile Giriş Yap"
                    variant="primary"
                    size="sm"
                    isLoading={seyirBusy}
                    onClick={() => {
                      if (!seyirUser.trim() || !seyirPass.trim()) {
                        setSeyirMsg('Lütfen kullanıcı adı ve şifreni gir.');
                        return;
                      }
                      setSeyirBusy(true);
                      setSeyirMsg(null);
                      void api
                        .seyirTurkLogin(seyirUser, seyirPass)
                        .then(res => {
                          if (res.status) setSeyirStatus(res.status);
                          if (res.ok) {
                            setSeyirPass('');
                            setSeyirMsg(
                              res.status?.vipActive
                                ? 'Giriş başarılı! Hdfilmcehennemi-2 (hdfilmcehennemi.nl) verileri yenileniyor.'
                                : res.status?.lastError || 'Giriş yapıldı ancak VIP yetkisi görünmüyor.',
                            );
                          } else {
                            setSeyirMsg(res.error || 'Giriş başarısız.');
                          }
                        })
                        .catch(err => setSeyirMsg(errorText(err)))
                        .finally(() => setSeyirBusy(false));
                    }}
                  />
                  {seyirMsg && <Text type="supporting" color="secondary">{seyirMsg}</Text>}
                </HStack>
              </VStack>
            )}
          </VStack>
          <VStack gap={2} paddingBlockStart={2}>
            <Heading level={4}>HDFilmCehennemi.nl Doğrudan Erişim (VIP Olmadan)</Heading>
            <Text type="supporting" color="secondary">
              {hdfLiveStatus?.seyirTurkVip
                ? 'Aktif kaynak: seyirTURK VIP · Hdfilmcehennemi-2 (hdfilmcehennemi.nl).'
                : hdfLiveStatus?.hasCookie && !hdfLiveStatus.cfBlocked
                  ? `Aktif kaynak: ${hdfLiveStatus.activeOrigin?.includes('.nl') ? 'hdfilmcehennemi.nl (doğrudan bağlı)' : 'hdfilmcehennemi.nl oturumu hazır (ilk yenilemede aktifleşir)'}.`
                  : 'seyirTURK VIP hesabın yoksa hdfilmcehennemi.nl sitesini cihazından bir kez doğrulayabilirsin. Doğrulama yapılana kadar hdfilmcehennemi2.biz yedeği kesintisiz çalışır.'}
            </Text>
            {canUseNativeProviderVerification() && (
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Button
                  label="Uygulama İçinde HDFilmCehennemi.nl Doğrula"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    openNativeProviderVerification('hdfilmcehennemi', 'https://www.hdfilmcehennemi.nl/');
                    setHdfStatusMsg('Doğrulama penceresi açıldı. Site yüklenince oturum otomatik kaydedilir.');
                  }}
                />
                {hdfLiveStatus?.hasCookie && (
                  <Button
                    label="Oturumu Temizle"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      clearNativeProviderSession('hdfilmcehennemi');
                      void fetch('/api/ozgur/provider/cookie', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({providerId: 'hdfilmcehennemi', cookie: ''}),
                      });
                      setHdfCookie('');
                      setHdfStatusMsg('HDFilmCehennemi.nl oturumu temizlendi; yedek kaynak aktif.');
                    }}
                  />
                )}
              </HStack>
            )}
            <TextInput
              label="Manuel Cookie (İsteğe Bağlı: cf_clearance=...)"
              placeholder="cf_clearance=..."
              value={hdfCookie}
              onChange={setHdfCookie}
            />
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Button
                label="HDFilmCehennemi Çerezini Kaydet"
                variant="secondary"
                size="sm"
                isLoading={hdfBusy}
                onClick={() => {
                  setHdfBusy(true);
                  void fetch('/api/ozgur/provider/cookie', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({providerId: 'hdfilmcehennemi', cookie: hdfCookie}),
                  })
                    .then(r => r.json())
                    .then(st => {
                      setHdfLiveStatus(st);
                      setHdfStatusMsg(
                        hdfCookie.trim() ? 'HDFilmCehennemi.nl çerezi kaydedildi.' : 'HDFilmCehennemi.nl çerezi temizlendi.',
                      );
                    })
                    .catch(err => setHdfStatusMsg(errorText(err)))
                    .finally(() => setHdfBusy(false));
                }}
              />
              {hdfStatusMsg && <Text type="supporting" color="secondary">{hdfStatusMsg}</Text>}
            </HStack>
          </VStack>
          <VStack gap={2} paddingBlockStart={2}>
            <Heading level={4}>Anizm.net Doğrudan Erişim Çerezi (İsteğe Bağlı)</Heading>
            <Text type="supporting" color="secondary">
              Anizm.net Cloudflare koruması aktif olduğunda uygulama otomatik olarak canlı anime kataloğu ve açık akış köprüsünü kullanır. İstersen tarayıcıdan aldığın cf_clearance çerezini buraya ekleyebilirsin.
            </Text>
            <TextInput
              label="Anizm Cookie (cf_clearance=...)"
              placeholder="cf_clearance=..."
              value={anizmCookie}
              onChange={setAnizmCookie}
            />
            <HStack gap={2} vAlign="center">
              <Button
                label="Anizm Çerezini Kaydet"
                variant="secondary"
                size="sm"
                isLoading={anizmBusy}
                onClick={() => {
                  setAnizmBusy(true);
                  void fetch('/api/ozgur/anizm/cookie', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({cookie: anizmCookie}),
                  })
                    .then(r => r.json())
                    .then(() => setAnizmStatusMsg(anizmCookie.trim() ? 'Anizm çerezi güncellendi.' : 'Anizm çerezi temizlendi.'))
                    .catch(err => setAnizmStatusMsg(errorText(err)))
                    .finally(() => setAnizmBusy(false));
                }}
              />
              {anizmStatusMsg && <Text type="supporting" color="secondary">{anizmStatusMsg}</Text>}
            </HStack>
          </VStack>
        </VStack>
  );
  const section_about = (
        <VStack gap={3}>
          <Heading level={3}>{t('settings.about')}</Heading>
          <Text>
            {t('settings.aboutTagline')}
          </Text>
          <Text type="supporting" color="secondary">
            {t('settings.developer')} <Link href="https://zers.dev" target="_blank">Resul Hazar</Link>
          </Text>
          <Text type="supporting" color="secondary">
            {t('settings.discoverWatchTogether')}
          </Text>
          <Link href="https://birlikteizlee.com" target="_blank">
            birlikteizlee.com
          </Link>
          <Link href="https://github.com/ozgurceizle/ozgurceizle" target="_blank">
            {t('settings.githubRepo')}
          </Link>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Button
              label={t('settings.saveErrorLog')}
              variant="secondary"
              size="sm"
              onClick={() =>
                void saveErrorLog().then(
                  ({path}) => setLogNote(path ? `${t('settings.logSaved')} ${path}` : t('settings.logCopied')),
                  () => setLogNote(t('settings.logFailed')),
                )
              }
            />
            <Button
              label={t('settings.clearErrorLog')}
              variant="ghost"
              size="sm"
              onClick={() => {
                clearErrorLog();
                setLogNote(t('settings.logCleared'));
              }}
            />
            <Text type="supporting" color="secondary">
              {logNote ?? `${errorLogCount()} ${t('settings.logHint')}`}
            </Text>
          </HStack>
        </VStack>
  );

  const sections: Array<{id: string; label: string; icon: PhosphorIcon; description?: string; node: ReactNode}> = [
    {id: 'appearance', label: t('settings.appearance'), icon: Palette, node: section_appearance},
    {id: 'playback', label: t('settings.playback'), icon: PlayCircle, node: section_playback},
    ...(onOpenParty
      ? [
          {
            id: 'party',
            label: 'Birlikte İzle',
            icon: UsersThree,
            description: 'Uzaktaki arkadaşlarınla aynı anda izle: birlikteizlee.com üzerinden, ücretsiz.',
            node: <PartyIntro onStart={onOpenParty} />,
          },
        ]
      : []),
    {id: 'sites', label: t('settings.sites'), icon: GlobeSimple, node: section_sites},
    // Sade modda Görünüm, Oynatma, Siteler ve Hakkında; ötekiler Gelişmiş modda.
    ...(settings.advancedMode
      ? [
          {id: 'notify', label: t('settings.notificationsProfiles'), icon: Bell, node: section_notify},
          {id: 'trakt', label: 'Trakt', icon: LinkSimple, node: section_trakt},
        ]
      : []),
    ...(settings.advancedMode && tools.length
      ? [
          {
            id: 'tools',
            label: 'Araçlar',
            icon: Wrench,
            description: 'İndirilenler, kalite, panik tuşu, cihazlar arası taşıma ve diğerleri.',
            node: (
              <VStack gap={2}>
                {tools.map(tool => (
                  <Button
                    key={tool.id}
                    label={tool.label}
                    variant="secondary"
                    size="lg"
                    icon={tool.icon}
                    endContent={tool.endContent ? <Text type="supporting" color="secondary">{tool.endContent}</Text> : undefined}
                    onClick={tool.onClick}
                  />
                ))}
              </VStack>
            ),
          },
        ]
      : []),
    {id: 'about', label: t('settings.about'), icon: Info, node: section_about},
  ];
  const active = sections.find(section => section.id === activeId) ?? sections[0]!;

  // Masaüstünde solda kategoriler + sağda içerik; mobil/dar ekranda üstte yatay sekmeler + tam genişlik içerik.
  return (
    <Dialog isOpen variant="fullscreen" padding={0} aria-label={t('settings.title')} onOpenChange={open => !open && onClose()}>
      <div className={styles.page}>
      <Layout
        header={
          <LayoutHeader hasDivider padding={isCompact ? 3 : 4}>
            <HStack gap={3} vAlign="center" justify="between">
              <HStack gap={3} vAlign="center">
                <Icon icon={GearSix} size="lg" />
                <Heading level={isCompact ? 2 : 1}>{t('settings.title')}</Heading>
              </HStack>
              <IconButton label={t('action.close')} tooltip={`${t('action.close')} (Esc)`} variant="ghost" icon={<Icon icon={X} />} onClick={onClose} />
            </HStack>
            {isCompact && (
              <div className={styles.mobileTabs} role="tablist" aria-label="Ayar kategorileri">
                {sections.map(section => (
                  <Button
                    key={section.id}
                    label={section.label}
                    size="sm"
                    variant={section.id === active.id ? 'primary' : 'secondary'}
                    icon={<Icon icon={section.icon} />}
                    onClick={() => setActiveId(section.id)}
                  />
                ))}
              </div>
            )}
          </LayoutHeader>
        }
        start={
          isCompact ? undefined : (
            <LayoutPanel hasDivider width={260} padding={3} label="Ayar kategorileri">
              <VStack gap={1}>
                {sections.map(section => (
                  <Button
                    key={section.id}
                    label={section.label}
                    variant={section.id === active.id ? 'primary' : 'ghost'}
                    icon={<Icon icon={section.icon} />}
                    width="100%"
                    onClick={() => setActiveId(section.id)}
                  />
                ))}
              </VStack>
            </LayoutPanel>
          )
        }
        content={
          <LayoutContent padding={isCompact ? 4 : 8}>
            <VStack gap={5} maxWidth={720}>
              {active.description && (
                <Text color="secondary">{active.description}</Text>
              )}
              {active.node}
            </VStack>
          </LayoutContent>
        }
      />
      </div>
    </Dialog>
  );
}
