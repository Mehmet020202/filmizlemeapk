import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import './tv.css';

import {StrictMode, Suspense, lazy, useEffect, useState} from 'react';
import type {ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {Center} from '@astryxdesign/core/Center';
import {Spinner} from '@astryxdesign/core/Spinner';
import {DEFAULT_THEME, loadLook, loadedLook} from './looks';
import {UpdateNotice} from './UpdateNotice';
import {ProfileGate} from './ProfileGate';
import {installTvNavigation, isTvForced} from './tv';
import {getSettings, useSettings, useThemeMode} from './settings';
import {installErrorLog} from './errorLog';
import {installPhoneRemoteKeys} from './remoteControl';
import {installAndroidBackend} from './androidBackend';

installAndroidBackend();
installErrorLog();

// Uygulama modülleri (geçmiş, listeler…) yüklenirken localStorage'dan okur.
// Bu yüzden profil seçilmeden içe aktarılmazlar: önce "Kim izliyor?".
const App = lazy(() => import('./App').then(m => ({default: m.App})));
const TvApp = lazy(() => import('./TvApp').then(m => ({default: m.TvApp})));
const MobileRemotePage = lazy(() => import('./MobileRemotePage').then(m => ({default: m.MobileRemotePage})));

installTvNavigation();
// Telefon kumandasının yön tuşları, OK ve Geri'si (yerel ağ kumanda sunucusu açıkken).
installPhoneRemoteKeys();

// TVs get the remote-driven layout, phones and desktops the regular one;
// `?tv` previews the TV layout on desktop, and a setting turns it on anywhere.
if (isTvForced || getSettings().tvLayout) document.documentElement.dataset.tv = '';

// Seçili görünüm ilk çizimden önce hazır olsun; yoksa açılışta varsayılan tema bir an görünür.
await loadLook(getSettings().look);

/** Ayarlardaki görünümü ve temayı (açık / koyu / sistem) uygular. */
function ThemedRoot({children}: {children: ReactNode}) {
  const mode = useThemeMode();
  const {look, tvLayout} = useSettings();
  const [theme, setTheme] = useState(() => loadedLook(look) ?? DEFAULT_THEME);
  useEffect(() => {
    let isCurrent = true;
    void loadLook(look).then(next => {
      if (isCurrent) setTheme(next);
    });
    return () => {
      isCurrent = false;
    };
  }, [look]);
  const useTvLayout = isTvForced || tvLayout;
  useEffect(() => {
    if (useTvLayout) document.documentElement.dataset.tv = '';
    else delete document.documentElement.dataset.tv;
  }, [useTvLayout]);
  return (
    <Theme theme={theme} mode={mode}>
      {children}
    </Theme>
  );
}

/** TV düzeni ya da olağan düzen; ayar değişince anında geçer. */
function Screen() {
  const {tvLayout} = useSettings();
  return isTvForced || tvLayout ? <TvApp /> : <App />;
}

const isRemoteRoute =
  window.location.pathname === '/remote' || new URLSearchParams(window.location.search).has('remote');

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ThemedRoot>
        {isRemoteRoute ? (
          <Suspense
            fallback={
              <Center minHeight="100dvh">
                <Spinner size="xl" label="Kumanda yükleniyor…" />
              </Center>
            }>
            <MobileRemotePage />
          </Suspense>
        ) : (
          <>
            <ProfileGate>
              {() => (
                <Suspense
                  fallback={
                    <Center minHeight="100dvh">
                      <Spinner size="xl" label="Açılıyor…" />
                    </Center>
                  }>
                  <Screen />
                </Suspense>
              )}
            </ProfileGate>
            <UpdateNotice />
          </>
        )}
      </ThemedRoot>
    </StrictMode>,
  );
}
