/**
 * Browser + Express backend bridge replacing native Tauri APIs.
 * Routes all backend commands to `/api/ozgur/*` and provides browser-native
 * event bus, SSE remote control, notifications, and file backup downloads.
 */

const eventTarget = new EventTarget();

export interface TauriEvent<T = unknown> {
  event: string;
  payload: T;
  id: number;
}

let nextEventId = 1;

interface AndroidAppBridge {
  exitApp?: () => void;
  saveFile?: (filename: string, contents: string) => string;
  saveDownloadToDevice?: (id: string, filename: string) => string;
  getVersion?: () => string;
}

function androidAppBridge(): AndroidAppBridge | null {
  return (window as unknown as {OzgurceizleApp?: AndroidAppBridge}).OzgurceizleApp ?? null;
}

const backButtonListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  (window as unknown as {__ozOnBackPress?: () => boolean}).__ozOnBackPress = () => {
    if (backButtonListeners.size === 0) return false;
    for (const cb of backButtonListeners) {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    }
    return true;
  };
}

export function isTauri(): boolean {
  return false;
}

export async function getVersion(): Promise<string> {
  const nativeVersion = androidAppBridge()?.getVersion?.();
  if (nativeVersion) return nativeVersion;
  return '2.3.0-web';
}

export async function exit(_code?: number): Promise<void> {
  androidAppBridge()?.exitApp?.();
}

export async function onBackButtonPress(cb?: () => void): Promise<{unregister: () => Promise<void>}> {
  if (cb) backButtonListeners.add(cb);
  return {
    unregister: async () => {
      if (cb) backButtonListeners.delete(cb);
    },
  };
}

export async function listen<T>(
  event: string,
  handler: (event: TauriEvent<T>) => void,
): Promise<() => void> {
  const listener = (ev: Event) => {
    const custom = ev as CustomEvent<T>;
    handler({event, payload: custom.detail, id: nextEventId++});
  };
  eventTarget.addEventListener(event, listener);
  return () => eventTarget.removeEventListener(event, listener);
}

export async function emit<T>(event: string, payload?: T): Promise<void> {
  eventTarget.dispatchEvent(new CustomEvent(event, {detail: payload}));
}

export class LogicalSize {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
}

export class PhysicalSize {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
}

export class PhysicalPosition {
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
}

export async function currentMonitor() {
  return {
    name: 'Web Viewport',
    size: new PhysicalSize(window.screen.width, window.screen.height),
    position: new PhysicalPosition(0, 0),
    scaleFactor: window.devicePixelRatio || 1,
  };
}

export function getCurrentWindow() {
  return {
    async isFullscreen() {
      return Boolean(document.fullscreenElement);
    },
    async isMaximized() {
      return false;
    },
    async isAlwaysOnTop() {
      return false;
    },
    async setFullscreen(fullscreen: boolean) {
      try {
        if (fullscreen && !document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        } else if (!fullscreen && document.fullscreenElement) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore browser fullscreen permission errors
      }
    },
    async unmaximize() {},
    async maximize() {},
    async setAlwaysOnTop(_alwaysOnTop: boolean) {},
    async setSize(_size: unknown) {},
    async setMinSize(_size: unknown) {},
    async setPosition(_pos: unknown) {},
    async onMoved(_cb: () => void) {
      return () => {};
    },
    async onResized(_cb: () => void) {
      return () => {};
    },
    async innerSize() {
      return new PhysicalSize(window.innerWidth, window.innerHeight);
    },
    async outerPosition() {
      return new PhysicalPosition(window.screenX, window.screenY);
    },
    async scaleFactor() {
      return window.devicePixelRatio || 1;
    },
  };
}

export async function isPermissionGranted(): Promise<boolean> {
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

export async function requestPermission(): Promise<'granted' | 'denied' | 'default'> {
  if (typeof Notification === 'undefined') return 'denied';
  return Notification.requestPermission();
}

export function sendNotification(options: {title: string; body?: string}): void {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(options.title, {body: options.body});
    } catch {
      // Ignore notification errors in restricted iframes
    }
  }
}

export type DownloadEvent =
  | {event: 'Started'; data: {contentLength?: number}}
  | {event: 'Progress'; data: {chunkLength: number}}
  | {event: 'Finished'};

export interface Update {
  version: string;
  body?: string;
  download: (onEvent?: (event: DownloadEvent) => void) => Promise<void>;
  install: () => Promise<void>;
  downloadAndInstall: () => Promise<void>;
}

export async function check(): Promise<Update | null> {
  return null;
}

export async function relaunch(): Promise<void> {
  window.location.reload();
}

async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

let remoteEventSource: EventSource | null = null;
let activeRemoteInfo: {running: boolean; url: string; address: string; pin: string; port: number} = {
  running: false,
  url: '',
  address: '',
  pin: '',
  port: 0,
};

function attachRemoteSse(pin: string) {
  if (remoteEventSource) {
    remoteEventSource.close();
    remoteEventSource = null;
  }
  const es = new EventSource(`/api/ozgur/remote/events?pin=${encodeURIComponent(pin)}`);
  es.onmessage = ev => {
    try {
      const payload = JSON.parse(ev.data);
      void emit('remote-command', payload);
    } catch {
      // ignore malformed payload
    }
  };
  remoteEventSource = es;
}

function triggerFileDownload(filename: string, contents: string) {
  const blob = new Blob([contents], {type: 'application/json;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function invoke<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  switch (cmd) {
    case 'get_providers':
      return apiGet<T>('/api/ozgur/providers');
    case 'get_popular':
      return apiGet<T>(`/api/ozgur/popular${args.forceRefresh ? '?refresh=1' : ''}`);
    case 'search_media':
      return apiGet<T>(`/api/ozgur/search?q=${encodeURIComponent(String(args.query ?? ''))}`);
    case 'get_media_details':
      return apiPost<T>('/api/ozgur/details', args.item);
    case 'extract_movie_stream':
      return apiPost<T>('/api/ozgur/stream/movie', args);
    case 'extract_episode_stream':
      return apiPost<T>('/api/ozgur/stream/episode', args);
    case 'live_channels':
      return apiGet<T>(`/api/ozgur/live${args.forceRefresh ? '?refresh=1' : ''}`);
    case 'iptv_load':
      return apiPost<T>('/api/ozgur/iptv/load', args);
    case 'iptv_vod':
      return apiPost<T>('/api/ozgur/iptv/vod', args);
    case 'iptv_epg':
      return apiPost<T>('/api/ozgur/iptv/epg', args);
    case 'tmdb_request':
      return apiPost<T>('/api/ozgur/tmdb', args);
    case 'media_meta':
      return apiPost<T>('/api/ozgur/meta', args);
    case 'provider_health':
      return apiGet<T>('/api/ozgur/health');
    case 'subtitle_search':
      return apiPost<T>('/api/ozgur/subtitles/search', args);
    case 'subtitle_download':
      return apiPost<T>('/api/ozgur/subtitles/download', args);
    case 'remote_start': {
      const info = await apiPost<{running: boolean; url: string; address?: string; pin: string; port?: number}>('/api/ozgur/remote/start', {
        origin: window.location.origin,
      });
      let address = info.address ?? '';
      let port = info.port ?? 0;
      if (!address && info.url) {
        try {
          const parsed = new URL(info.url);
          address = parsed.hostname;
          port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80);
        } catch {
          // ignore
        }
      }
      activeRemoteInfo = {running: info.running, url: info.url, address, pin: info.pin, port};
      if (info.running && info.pin) attachRemoteSse(info.pin);
      return activeRemoteInfo as T;
    }
    case 'remote_status':
      return activeRemoteInfo as T;
    case 'remote_stop': {
      if (remoteEventSource) {
        remoteEventSource.close();
        remoteEventSource = null;
      }
      if (activeRemoteInfo.pin) {
        await apiPost('/api/ozgur/remote/stop', {pin: activeRemoteInfo.pin}).catch(() => {});
      }
      activeRemoteInfo = {running: false, url: '', address: '', pin: '', port: 0};
      return undefined as T;
    }
    case 'open_watch_together': {
      window.dispatchEvent(new CustomEvent('ozgur:watch-together-open', {detail: {title: args.title ?? null}}));
      return undefined as T;
    }
    case 'transfer_receive_start':
      return apiPost<T>('/api/ozgur/transfer/receive-start');
    case 'transfer_receive_poll':
      return apiGet<T>('/api/ozgur/transfer/receive-poll');
    case 'transfer_receive_stop':
      return apiPost<T>('/api/ozgur/transfer/receive-stop');
    case 'transfer_send':
      return apiPost<T>('/api/ozgur/transfer/send', args);
    case 'save_backup': {
      const name = String(args.name ?? 'ozgurceizle-yedek.json');
      const contents = String(args.contents ?? '{}');
      const nativeSaved = androidAppBridge()?.saveFile?.(name, contents);
      if (nativeSaved) return nativeSaved as T;
      triggerFileDownload(name, contents);
      return name as T;
    }
    case 'latest_release':
      return {
        version: '2.3.0',
        notes: 'Web, Mobil ve Android TV Web Sürümü · Yapay Zeka İçerik Robotu · Canlı Birlikte İzle · Akıllı Telefon Kumandası',
        assets: [],
      } as T;
    case 'download_options':
      return apiPost<T>('/api/ozgur/downloads/options', args);
    case 'download_start':
      return apiPost<T>('/api/ozgur/downloads/start', args);
    case 'download_list':
      return apiGet<T>('/api/ozgur/downloads');
    case 'download_cancel':
      return apiPost<T>('/api/ozgur/downloads/cancel', args);
    case 'download_pause':
      return apiPost<T>('/api/ozgur/downloads/pause', args);
    case 'download_resume':
      return apiPost<T>('/api/ozgur/downloads/resume', args);
    case 'download_delete':
      return apiPost<T>('/api/ozgur/downloads/delete', args);
    case 'download_play':
      return apiPost<T>('/api/ozgur/downloads/play', args);
    case 'panic_shortcut':
    case 'set_panic_shortcut':
      return null as T;
    case 'set_youtube_key':
      return apiPost<T>('/api/ozgur/youtube-key', args).catch(() => undefined as T);
    case 'set_debrid':
    case 'clear_discord_presence':
    case 'set_discord_presence':
    case 'iptv_record_stop':
      return undefined as T;
    case 'cast_discover':
    case 'tv_page_clients':
      return [] as T;
    case 'cast_status':
    case 'tv_page_session':
      return {active: false, state: 'idle', title: '', position: 0, duration: 0, volume: 1, muted: false} as T;
    default:
      throw new Error(`Desteklenmeyen komut: ${cmd}`);
  }
}
