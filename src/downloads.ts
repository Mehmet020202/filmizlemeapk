/**
 * IDM tarzı çoklu bağlantılı çevrimdışı indirmeler ve cihaza kaydetme köprüsü.
 */
import {useSyncExternalStore} from 'react';
import {invoke} from '@tauri-apps/api/core';

const SETTINGS_KEY = 'ozgurceizle.downloads.settings.v1';

interface DownloadFileHandle {
  createWritable(): Promise<{write(data: Blob): Promise<void>; close(): Promise<void>}>;
}

interface DownloadDirectoryHandle {
  name: string;
  getFileHandle(name: string, options?: {create?: boolean}): Promise<DownloadFileHandle>;
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options: {suggestedName: string}) => Promise<DownloadFileHandle>;
  showDirectoryPicker?: (options?: {mode?: 'read' | 'readwrite'}) => Promise<DownloadDirectoryHandle>;
  OzgurceizleApp?: {
    getDownloadFolder?: () => string;
    pickDownloadFolder?: () => boolean;
    resetDownloadFolder?: () => string;
    saveDownloadToDevice?: (downloadId: string, filename: string) => string;
  };
}

export interface DownloadFolderInfo {
  label: string;
  isCustom: boolean;
  uri?: string;
}

const DEFAULT_FOLDER_INFO: DownloadFolderInfo = {
  label: 'İndirilenler / OzgurceIzle (Varsayılan)',
  isCustom: false,
};

let webDirectoryHandle: DownloadDirectoryHandle | null = null;
const folderListeners = new Set<() => void>();

function readAndroidFolder(): DownloadFolderInfo | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as SavePickerWindow).OzgurceizleApp;
  if (!bridge?.getDownloadFolder) return null;
  try {
    const raw = bridge.getDownloadFolder();
    const parsed = JSON.parse(raw) as Partial<DownloadFolderInfo>;
    return {
      label: parsed.label || DEFAULT_FOLDER_INFO.label,
      isCustom: Boolean(parsed.isCustom),
      uri: parsed.uri || '',
    };
  } catch {
    return DEFAULT_FOLDER_INFO;
  }
}

let currentFolder: DownloadFolderInfo =
  readAndroidFolder() ?? {
    label: 'Tarayıcı İndirilenler Klasörü (Varsayılan)',
    isCustom: false,
  };

if (typeof window !== 'undefined') {
  window.addEventListener('ozgur:download-folder-changed', ev => {
    const detail = (ev as CustomEvent<Partial<DownloadFolderInfo>>).detail;
    if (detail && typeof detail.label === 'string') {
      currentFolder = {
        label: detail.label,
        isCustom: Boolean(detail.isCustom),
        uri: detail.uri || '',
      };
    } else {
      currentFolder = readAndroidFolder() ?? DEFAULT_FOLDER_INFO;
    }
    folderListeners.forEach(fn => fn());
  });
}

export function getDownloadFolder(): DownloadFolderInfo {
  const android = readAndroidFolder();
  if (android && (android.label !== currentFolder.label || android.isCustom !== currentFolder.isCustom)) {
    currentFolder = android;
  }
  return currentFolder;
}

export function canPickDownloadFolder(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as SavePickerWindow;
  return Boolean(w.OzgurceizleApp?.pickDownloadFolder || w.showDirectoryPicker);
}

export async function pickDownloadFolder(): Promise<DownloadFolderInfo> {
  const w = window as SavePickerWindow;
  if (w.OzgurceizleApp?.pickDownloadFolder) {
    w.OzgurceizleApp.pickDownloadFolder();
    return getDownloadFolder();
  }
  if (w.showDirectoryPicker) {
    const dir = await w.showDirectoryPicker({mode: 'readwrite'});
    webDirectoryHandle = dir;
    currentFolder = {label: dir.name || 'Seçili Klasör', isCustom: true};
    folderListeners.forEach(fn => fn());
    return currentFolder;
  }
  return currentFolder;
}

export function resetDownloadFolder(): DownloadFolderInfo {
  const w = window as SavePickerWindow;
  if (w.OzgurceizleApp?.resetDownloadFolder) {
    try {
      const parsed = JSON.parse(w.OzgurceizleApp.resetDownloadFolder()) as Partial<DownloadFolderInfo>;
      currentFolder = {
        label: parsed.label || DEFAULT_FOLDER_INFO.label,
        isCustom: Boolean(parsed.isCustom),
        uri: parsed.uri || '',
      };
    } catch {
      currentFolder = DEFAULT_FOLDER_INFO;
    }
  } else {
    webDirectoryHandle = null;
    currentFolder = {label: 'Tarayıcı İndirilenler Klasörü (Varsayılan)', isCustom: false};
  }
  folderListeners.forEach(fn => fn());
  return currentFolder;
}

export function useDownloadFolder(): DownloadFolderInfo {
  return useSyncExternalStore(
    fn => {
      folderListeners.add(fn);
      return () => {
        folderListeners.delete(fn);
      };
    },
    () => getDownloadFolder(),
  );
}

const selectedSaveHandles = new Map<string, DownloadFileHandle>();

export interface DownloadItem {
  id: string;
  title: string;
  kind: 'offline' | 'recording';
  status: 'queued' | 'downloading' | 'paused' | 'converting' | 'completed' | 'cancelled' | 'failed';
  filePath: string;
  subtitlePath?: string | null;
  bytesDownloaded: number;
  totalBytes?: number | null;
  totalSegments: number;
  completedSegments: number;
  connections?: number;
  chunkProgress?: number[];
  progress: number;
  deleteAfterWatch: boolean;
  error?: string | null;
  createdAt: number;
  subtitles?: Array<{path: string; label: string; language: string}>;
  audioLabels?: string[];
  quality?: string | null;
  note?: string | null;
  savedPath?: string | null;
  /** İndirme hızı (bayt/sn), indirilirken. */
  speedBps?: number;
  /** Tahmini kalan süre (sn), indirilirken. */
  etaSec?: number | null;
}

export function formatEta(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return `${Math.round(sec)} sn kaldı`;
  const m = Math.round(sec / 60);
  return m < 60 ? `~${m} dk kaldı` : `~${Math.floor(m / 60)} sa ${m % 60} dk kaldı`;
}

export interface DownloadVariant {
  url: string;
  label: string;
  height?: number | null;
  bandwidth: number;
  sizeBytes?: number | null;
}

export interface DownloadTrack {
  url: string;
  name: string;
  language: string;
  isDefault: boolean;
}

export interface DownloadOptions {
  /** "hls": kalite / ses / altyazı seçilebilir; "file": doğrudan video. */
  kind: 'hls' | 'file';
  sizeBytes?: number | null;
  durationSec?: number | null;
  acceptRanges?: boolean;
  variants: DownloadVariant[];
  audio: DownloadTrack[];
  subtitles: DownloadTrack[];
}

export interface DownloadChoice {
  variantUrl?: string;
  referer?: string;
  quality?: string;
  connections?: number;
  saveToDevice?: boolean;
  audio: Array<{url: string; name: string; language: string}>;
  subtitles: Array<{url: string; name: string; language: string}>;
}

export async function getDownloadOptions(url: string, referer?: string): Promise<DownloadOptions> {
  return invoke<DownloadOptions>('download_options', {url, referer: referer || undefined});
}

export interface OfflinePlayback {
  videoUrl: string;
  subtitles: Array<{url: string; label: string; language: string}>;
}

/** İndirilmiş dosyayı yerel vekil üzerinden (Range destekli) oynatmak için adresler. */
export async function playDownload(id: string): Promise<OfflinePlayback> {
  return invoke<OfflinePlayback>('download_play', {id});
}

export interface DownloadSettings {
  maxMb: number;
  deleteAfterWatch: boolean;
  defaultConnections: number;
  autoSaveToFolder: boolean;
}

const DEFAULTS: DownloadSettings = {
  maxMb: 4096,
  deleteAfterWatch: false,
  defaultConnections: 8,
  autoSaveToFolder: true,
};

function readSettings(): DownloadSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<DownloadSettings>;
    const maxMb =
      typeof parsed.maxMb === 'number' && Number.isFinite(parsed.maxMb) && parsed.maxMb >= 0
        ? Math.round(parsed.maxMb)
        : DEFAULTS.maxMb;
    const deleteAfterWatch =
      typeof parsed.deleteAfterWatch === 'boolean' ? parsed.deleteAfterWatch : DEFAULTS.deleteAfterWatch;
    const defaultConnections =
      typeof parsed.defaultConnections === 'number' && [4, 8, 12, 16].includes(parsed.defaultConnections)
        ? parsed.defaultConnections
        : DEFAULTS.defaultConnections;
    const autoSaveToFolder =
      typeof parsed.autoSaveToFolder === 'boolean' ? parsed.autoSaveToFolder : DEFAULTS.autoSaveToFolder;
    return {maxMb, deleteAfterWatch, defaultConnections, autoSaveToFolder};
  } catch {
    return DEFAULTS;
  }
}

let currentSettings: DownloadSettings = typeof window !== 'undefined' ? readSettings() : DEFAULTS;
const listeners = new Set<() => void>();

export function getDownloadSettings(): DownloadSettings {
  return currentSettings;
}

export function updateDownloadSettings(patch: Partial<DownloadSettings>) {
  const next: DownloadSettings = {
    maxMb:
      patch.maxMb !== undefined && Number.isFinite(patch.maxMb) && patch.maxMb >= 0
        ? Math.round(patch.maxMb)
        : currentSettings.maxMb,
    deleteAfterWatch: patch.deleteAfterWatch ?? currentSettings.deleteAfterWatch,
    defaultConnections:
      patch.defaultConnections !== undefined && Number.isFinite(patch.defaultConnections)
        ? Math.max(2, Math.min(16, Math.round(patch.defaultConnections)))
        : currentSettings.defaultConnections,
    autoSaveToFolder: patch.autoSaveToFolder ?? currentSettings.autoSaveToFolder,
  };
  currentSettings = next;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Depolama kapalı.
  }
  listeners.forEach(fn => fn());
}

export function useDownloadSettings(): DownloadSettings {
  return useSyncExternalStore(
    fn => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => currentSettings,
  );
}

export async function startFastDownload(params: {
  title: string;
  url: string;
  referer?: string;
  quality?: string;
  connections?: number;
  saveToDevice?: boolean;
  subtitles?: Array<{url: string; name: string; language: string}>;
  audio?: Array<{url: string; name: string; language: string}>;
}): Promise<DownloadItem> {
  const {maxMb, deleteAfterWatch, defaultConnections, autoSaveToFolder} = getDownloadSettings();
  const id = `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const saveToDevice = params.saveToDevice ?? autoSaveToFolder;
  const connections = params.connections ?? defaultConnections;
  return invoke<DownloadItem>('download_start', {
    id,
    title: params.title,
    url: params.url,
    referer: params.referer || undefined,
    maxMb,
    deleteAfterWatch,
    saveToDevice,
    connections,
    choice: {
      variantUrl: params.url,
      referer: params.referer || undefined,
      quality: params.quality,
      connections,
      saveToDevice,
      subtitles: params.subtitles ?? [],
      audio: params.audio ?? [],
    },
  });
}

export async function listDownloads(): Promise<DownloadItem[]> {
  return invoke<DownloadItem[]>('download_list');
}

export async function cancelDownload(id: string): Promise<boolean> {
  return invoke<boolean>('download_cancel', {id});
}

export async function pauseDownload(id: string): Promise<boolean> {
  return invoke<boolean>('download_pause', {id});
}

export async function resumeDownload(id: string): Promise<boolean> {
  return invoke<boolean>('download_resume', {id});
}

export async function deleteDownload(id: string): Promise<boolean> {
  return invoke<boolean>('download_delete', {id});
}

export function openDownloadsManager(autoSaveId?: string) {
  window.dispatchEvent(new CustomEvent('ozgur:downloads-open', {detail: {autoSaveId}}));
}

/** Save a destination chosen from the download confirmation click, before async work begins. */
export async function requestDownloadSaveHandle(title: string, url: string): Promise<DownloadFileHandle | null> {
  const w = window as SavePickerWindow;
  // On Android APK, native LocalServer saves directly to the configured SAF/Downloads folder.
  if (w.OzgurceizleApp?.saveDownloadToDevice) return null;
  // If user already chose a default directory handle on desktop web, skip per-file save picker.
  if (webDirectoryHandle) return null;
  const picker = w.showSaveFilePicker;
  if (!picker) return null;

  let sourceUrl = url;
  try {
    const parsed = new URL(url, window.location.href);
    sourceUrl = parsed.searchParams.get('url') || url;
  } catch {
    // Use the original stream address when it is not an absolute URL.
  }
  const extension = /\.m3u8(?:$|[?#])/i.test(sourceUrl)
    ? 'ts'
    : /\.([a-z0-9]{2,5})(?:$|[?#])/i.exec(sourceUrl)?.[1]?.toLowerCase() || 'mp4';
  const safeTitle = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim() || 'video';
  return picker.call(window, {suggestedName: `${safeTitle}.${extension}`});
}

export function attachDownloadSaveHandle(id: string, handle: DownloadFileHandle | null): void {
  if (handle) selectedSaveHandles.set(id, handle);
}

export async function saveDownloadToDevice(id: string, title: string, extFallback = 'mp4'): Promise<void> {
  const androidBridge = (
    window as unknown as {OzgurceizleApp?: {saveDownloadToDevice?: (downloadId: string, filename: string) => string}}
  ).OzgurceizleApp;
  if (androidBridge?.saveDownloadToDevice) {
    const safeTitle = title.replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim() || 'ozgurceizle';
    const savedPath = androidBridge.saveDownloadToDevice(id, `${safeTitle}.${extFallback}`);
    if (savedPath) return;
  }
  const endpoint = `/api/ozgur/downloads/file/${encodeURIComponent(id)}?attachment=1`;
  const resp = await fetch(endpoint);
  if (!resp.ok) throw new Error(`Dosya alınamadı (HTTP ${resp.status})`);
  const disp = resp.headers.get('content-disposition') || '';
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(disp);
  let filename = match ? decodeURIComponent(match[1] || match[2] || '') : '';
  if (!filename) {
    const safeTitle = title.replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim() || 'ozgurceizle';
    const ct = resp.headers.get('content-type') || '';
    const ext = ct.includes('mp2t') ? 'ts' : ct.includes('m4v') ? 'm4v' : extFallback;
    filename = `${safeTitle}.${ext}`;
  }
  const blob = await resp.blob();
  const handle = selectedSaveHandles.get(id);
  if (handle) {
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
      selectedSaveHandles.delete(id);
      return;
    } catch (error) {
      selectedSaveHandles.delete(id);
      throw error;
    }
  }
  if (webDirectoryHandle) {
    const fileHandle = await webDirectoryHandle.getFileHandle(filename, {create: true});
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return;
  }
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 15_000);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
