import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import type {Request, Response} from 'express';
import {isSafePublicHttpUrl} from './catalog.ts';

export function unwrapDownloadTarget(rawUrl: string, rawReferer?: string): {url: string; referer?: string} {
  let url = rawUrl.trim();
  let referer = rawReferer?.trim() || undefined;
  const proxyIdx = url.indexOf('/api/ozgur/hls-proxy?');
  if (proxyIdx >= 0) {
    try {
      const qs = new URLSearchParams(url.slice(proxyIdx + '/api/ozgur/hls-proxy?'.length));
      const innerUrl = qs.get('url')?.trim();
      const innerRef = qs.get('ref')?.trim();
      if (innerUrl) url = innerUrl;
      if (!referer && innerRef) referer = innerRef;
    } catch {
      // keep raw
    }
  }
  return {url, referer};
}

const DOWNLOAD_DIR = process.env.OZGUR_DOWNLOAD_DIR || path.join(tmpdir(), 'ozgur-downloads');
const DEFAULT_CONNECTIONS = 8;

fs.mkdirSync(DOWNLOAD_DIR, {recursive: true});

export interface DownloadJob {
  id: string;
  title: string;
  kind: 'offline' | 'recording';
  status: 'queued' | 'downloading' | 'converting' | 'completed' | 'cancelled' | 'failed';
  filePath: string;
  subtitlePath?: string | null;
  bytesDownloaded: number;
  totalBytes?: number | null;
  totalSegments: number;
  completedSegments: number;
  connections: number;
  chunkProgress?: number[];
  progress: number;
  deleteAfterWatch: boolean;
  error?: string | null;
  createdAt: number;
  quality?: string | null;
  note?: string | null;
  speedBps?: number;
  etaSec?: number | null;
}

interface InternalJob {
  job: DownloadJob;
  abortController: AbortController;
  lastSampleAt: number;
  lastSampleBytes: number;
}

const jobs = new Map<string, InternalJob>();

function sanitizeFilename(name: string, ext: string): string {
  const clean = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  const base = clean || 'ozgurceizle-video';
  return `${base}.${ext}`;
}

function buildHeaders(referer?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: '*/*',
  };
  if (referer && /^https?:\/\//i.test(referer)) {
    headers.Referer = referer;
    try {
      headers.Origin = new URL(referer).origin;
    } catch {
      // ignore invalid origin
    }
  }
  return headers;
}

function resolvePlaylistUrl(baseUrl: string, ref: string): string {
  try {
    return new URL(ref, baseUrl).toString();
  } catch {
    return ref;
  }
}

interface ParsedM3u8 {
  variants: Array<{url: string; label: string; height: number | null; bandwidth: number}>;
  segments: string[];
  audio: Array<{url: string; name: string; language: string; isDefault: boolean}>;
  subtitles: Array<{url: string; name: string; language: string; isDefault: boolean}>;
}

function parseAttributes(line: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    attrs[m[1]] = m[3] ?? m[2] ?? '';
  }
  return attrs;
}

async function fetchText(url: string, referer?: string, signal?: AbortSignal): Promise<string> {
  const resp = await fetch(url, {headers: buildHeaders(referer), signal: signal ?? AbortSignal.timeout(10_000)});
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.text();
}

async function inspectM3u8(url: string, referer?: string, signal?: AbortSignal): Promise<ParsedM3u8> {
  const raw = await fetchText(url, referer, signal);
  const lines = raw
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const variants: ParsedM3u8['variants'] = [];
  const segments: string[] = [];
  const audio: ParsedM3u8['audio'] = [];
  const subtitles: ParsedM3u8['subtitles'] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
      if (!attrs.URI) continue;
      const track = {
        url: resolvePlaylistUrl(url, attrs.URI),
        name: attrs.NAME || attrs.LANGUAGE || 'Parça',
        language: attrs.LANGUAGE || 'und',
        isDefault: attrs.DEFAULT === 'YES',
      };
      if (attrs.TYPE === 'AUDIO') audio.push(track);
      if (attrs.TYPE === 'SUBTITLES') subtitles.push(track);
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
      const nextLine = lines[i + 1];
      if (nextLine && !nextLine.startsWith('#')) {
        const bw = Number(attrs.BANDWIDTH || 0);
        const res = attrs.RESOLUTION || '';
        const hMatch = /x(\d+)/i.exec(res);
        const height = hMatch ? Number(hMatch[1]) : null;
        variants.push({
          url: resolvePlaylistUrl(url, nextLine),
          label: height ? `${height}p HLS` : bw ? `${Math.round(bw / 1000)} kbps` : 'HLS Akışı',
          height,
          bandwidth: bw,
        });
        i += 1;
      }
    } else if (!line.startsWith('#')) {
      segments.push(resolvePlaylistUrl(url, line));
    }
  }

  variants.sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || b.bandwidth - a.bandwidth);
  return {variants, segments, audio, subtitles};
}

async function resolveHlsSegments(url: string, referer?: string, signal?: AbortSignal): Promise<string[]> {
  const first = await inspectM3u8(url, referer, signal);
  if (first.variants.length > 0) {
    const second = await inspectM3u8(first.variants[0].url, referer, signal);
    if (second.segments.length > 0) return second.segments;
  }
  if (first.segments.length > 0) return first.segments;
  return [];
}

async function probeRemoteFile(url: string, referer?: string): Promise<{
  sizeBytes: number | null;
  acceptRanges: boolean;
  contentType: string;
}> {
  let sizeBytes: number | null = null;
  let acceptRanges = false;
  let contentType = 'video/mp4';

  try {
    const resp = await fetch(url, {
      method: 'HEAD',
      headers: buildHeaders(referer),
      signal: AbortSignal.timeout(5500),
    });
    if (resp.ok) {
      const len = Number(resp.headers.get('content-length') || 0);
      acceptRanges = (resp.headers.get('accept-ranges') || '').toLowerCase().includes('bytes');
      contentType = resp.headers.get('content-type') || contentType;
      if (Number.isFinite(len) && len > 0) sizeBytes = len;
    }
  } catch {
    // Fallback to ranged GET below
  }

  if (!acceptRanges || !sizeBytes) {
    try {
      const rangeResp = await fetch(url, {
        method: 'GET',
        headers: {...buildHeaders(referer), Range: 'bytes=0-0'},
        signal: AbortSignal.timeout(5500),
      });
      await rangeResp.body?.cancel().catch(() => undefined);
      if (rangeResp.status === 206) {
        acceptRanges = true;
        const cr = rangeResp.headers.get('content-range') || '';
        const totalMatch = /\/(\d+)$/.exec(cr);
        if (totalMatch) {
          const total = Number(totalMatch[1]);
          if (Number.isFinite(total) && total > 0) sizeBytes = total;
        }
      } else if (rangeResp.ok && !sizeBytes) {
        const len = Number(rangeResp.headers.get('content-length') || 0);
        if (Number.isFinite(len) && len > 0) sizeBytes = len;
      }
      contentType = rangeResp.headers.get('content-type') || contentType;
    } catch {
      // Ignore probe error
    }
  }

  return {sizeBytes, acceptRanges, contentType};
}

function isHlsPlaylistUrl(url: string): boolean {
  return /\.m3u8(?:$|\?)/i.test(url) || /\/master\.txt(?:$|\?)/i.test(url) || /\/(?:mn|m3|hls)\//i.test(url);
}

export async function getDownloadOptions(rawUrl: string, rawReferer?: string) {
  const {url, referer} = unwrapDownloadTarget(rawUrl, rawReferer);
  if (!isSafePublicHttpUrl(url)) {
    throw new Error('Geçersiz veya güvenli olmayan indirme adresi');
  }
  if (!isHlsPlaylistUrl(url)) {
    const probe = await probeRemoteFile(url, referer);
    return {
      kind: 'file' as const,
      sizeBytes: probe.sizeBytes,
      acceptRanges: probe.acceptRanges,
      variants: [
        {
          url,
          label: probe.acceptRanges ? 'Doğrudan Video (MP4 · IDM Çoklu Parça Destekli)' : 'Doğrudan Yüksek Hızlı Video (MP4)',
          height: 1080,
          bandwidth: 0,
        },
      ],
      audio: [],
      subtitles: [],
    };
  }
  try {
    const parsed = await inspectM3u8(url, referer);
    return {
      kind: 'hls' as const,
      sizeBytes: null,
      acceptRanges: true,
      variants:
        parsed.variants.length > 0
          ? parsed.variants
          : [{url, label: 'Varsayılan HLS (IDM Paralel Parça)', height: 1080, bandwidth: 0}],
      audio: parsed.audio,
      subtitles: parsed.subtitles,
    };
  } catch {
    return {
      kind: 'hls' as const,
      sizeBytes: null,
      acceptRanges: true,
      variants: [{url, label: 'Varsayılan HLS (IDM Paralel Parça)', height: 1080, bandwidth: 0}],
      audio: [],
      subtitles: [],
    };
  }
}

function stripFakeImagePrefixIfTs(buf: Buffer): Buffer {
  if (buf.length < 376) return buf;
  const hasSyncAt = (pos: number): boolean => {
    if (pos + 188 >= buf.length) return false;
    if (buf[pos] !== 0x47 || buf[pos + 188] !== 0x47) return false;
    return pos + 376 < buf.length ? buf[pos + 376] === 0x47 : true;
  };
  if (hasSyncAt(0)) return buf;
  const scanLimit = Math.min(buf.length - 189, 16384);
  for (let i = 1; i <= scanLimit; i += 1) {
    if (hasSyncAt(i)) {
      return buf.subarray(i);
    }
  }
  return buf;
}

async function downloadSegmentsParallel(
  segments: string[],
  connections: number,
  referer: string | undefined,
  signal: AbortSignal,
  onChunkInOrder: (buf: Buffer, index: number, total: number) => Promise<void>,
): Promise<void> {
  const headers = buildHeaders(referer);
  const total = segments.length;
  const batchSize = Math.min(16, Math.max(2, connections));
  for (let start = 0; start < total; start += batchSize) {
    if (signal.aborted) throw new Error('İndirme iptal edildi');
    const batch = segments.slice(start, start + batchSize);
    const buffers = await Promise.all(
      batch.map(async segUrl => {
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            const resp = await fetch(segUrl, {headers, signal});
            if (!resp.ok) throw new Error(`Parça HTTP ${resp.status}`);
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html') || ct.includes('application/xhtml')) {
              throw new Error('Parça yerine HTML sayfası döndü');
            }
            const expectedLen = !resp.headers.get('content-encoding')
              ? Number(resp.headers.get('content-length') || 0)
              : 0;
            const raw = Buffer.from(await resp.arrayBuffer());
            if (raw.length === 0) throw new Error('Boş parça yanıtı');
            if (expectedLen > 0 && raw.length < expectedLen) {
              throw new Error(`Eksik parça (${raw.length}/${expectedLen} bayt)`);
            }
            if (raw.length >= 15) {
              const head = raw.subarray(0, Math.min(raw.length, 64)).toString('utf8').trimStart().toLowerCase();
              if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
                throw new Error('Parça yerine HTML hata yanıtı döndü');
              }
            }
            return stripFakeImagePrefixIfTs(raw);
          } catch (err) {
            if (signal.aborted) throw err;
            lastErr = err;
            if (attempt < 3) {
              await new Promise(r => setTimeout(r, (attempt + 1) * 400));
            }
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('Parça indirilemedi');
      }),
    );
    for (let i = 0; i < buffers.length; i += 1) {
      if (signal.aborted) throw new Error('İndirme iptal edildi');
      await onChunkInOrder(buffers[i], start + i, total);
    }
  }
}

/**
 * Instant multi-connection download stream.
 * GET /api/ozgur/download?url=...&title=...&referer=...
 */
export async function streamFastDownload(req: Request, res: Response) {
  const unwrapped = unwrapDownloadTarget(
    String(req.query.url ?? ''),
    String(req.query.referer ?? '') || undefined,
  );
  const targetUrl = unwrapped.url;
  const title = String(req.query.title ?? 'ozgurceizle-video').trim();
  const referer = unwrapped.referer;
  if (!isSafePublicHttpUrl(targetUrl)) {
    res.status(400).send('Geçersiz indirme bağlantısı');
    return;
  }

  const ac = new AbortController();
  req.on('close', () => ac.abort());

  try {
    const isHls = isHlsPlaylistUrl(targetUrl);
    if (!isHls) {
      const resp = await fetch(targetUrl, {headers: buildHeaders(referer), signal: ac.signal});
      if (!resp.ok || !resp.body) {
        res.status(resp.status || 502).send('Kaynak dosya açılamadı');
        return;
      }
      const extMatch = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(targetUrl);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
      const filename = sanitizeFilename(title, ext);
      res.setHeader('Content-Type', resp.headers.get('content-type') || 'video/mp4');
      const len = resp.headers.get('content-length');
      if (len) res.setHeader('Content-Length', len);
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      const readable = Readable.fromWeb(resp.body as unknown as import('node:stream/web').ReadableStream);
      readable.on('error', () => res.end());
      readable.pipe(res);
      return;
    }

    const segments = await resolveHlsSegments(targetUrl, referer, ac.signal);
    if (segments.length === 0) {
      res.status(404).send('HLS akışında video parçası bulunamadı');
      return;
    }
    const filename = sanitizeFilename(title, 'ts');
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.flushHeaders();

    await downloadSegmentsParallel(segments, DEFAULT_CONNECTIONS, referer, ac.signal, async buf => {
      if (ac.signal.aborted || res.writableEnded) return;
      if (!res.write(buf)) {
        await new Promise<void>(resolve => res.once('drain', resolve));
      }
    });
    if (!res.writableEnded) res.end();
  } catch (err) {
    if (!ac.signal.aborted && !res.headersSent) {
      res.status(502).send(err instanceof Error ? err.message : 'Hızlı indirme başarısız');
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

function updateSpeed(entry: InternalJob) {
  const now = Date.now();
  const dt = (now - entry.lastSampleAt) / 1000;
  if (dt >= 0.4) {
    const deltaBytes = entry.job.bytesDownloaded - entry.lastSampleBytes;
    const speed = Math.max(0, deltaBytes / dt);
    entry.job.speedBps = speed;
    entry.lastSampleAt = now;
    entry.lastSampleBytes = entry.job.bytesDownloaded;
    const totalBytes = entry.job.totalBytes ?? 0;
    if (totalBytes > 0 && speed > 0) {
      entry.job.etaSec = Math.max(0, Math.round((totalBytes - entry.job.bytesDownloaded) / speed));
    } else if (entry.job.totalSegments > 0 && entry.job.completedSegments > 0 && speed > 0) {
      const remainingSegs = entry.job.totalSegments - entry.job.completedSegments;
      const avgBytesPerSeg = entry.job.bytesDownloaded / entry.job.completedSegments;
      entry.job.etaSec = Math.round((remainingSegs * avgBytesPerSeg) / speed);
    }
  }
}

async function runIdmRangeDownload(
  entry: InternalJob,
  url: string,
  filePath: string,
  totalBytes: number,
  connections: number,
  referer: string | undefined,
  signal: AbortSignal,
) {
  const job = entry.job;
  const n = Math.min(16, Math.max(2, connections));
  job.connections = n;
  job.totalBytes = totalBytes;
  job.totalSegments = n;
  job.chunkProgress = new Array<number>(n).fill(0);
  job.note = `IDM Motoru • ${n} paralel bağlantı`;

  const fh = await fs.promises.open(filePath, 'w');
  try {
    await fh.truncate(totalBytes);
    const chunkSize = Math.ceil(totalBytes / n);

    await Promise.all(
      Array.from({length: n}, async (_, idx) => {
        const start = idx * chunkSize;
        const end = Math.min(totalBytes - 1, (idx + 1) * chunkSize - 1);
        if (start > end) {
          if (job.chunkProgress) job.chunkProgress[idx] = 1;
          return;
        }
        const expected = end - start + 1;
        let writtenForChunk = 0;
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          if (signal.aborted) throw new Error('İndirme iptal edildi');
          if (writtenForChunk >= expected) break;
          const curStart = start + writtenForChunk;
          try {
            const headers = {
              ...buildHeaders(referer),
              Range: `bytes=${curStart}-${end}`,
            };
            const resp = await fetch(url, {headers, signal});
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html') || ct.includes('application/xhtml')) {
              throw new Error(`Parça ${idx + 1} için video yerine HTML döndü`);
            }
            if (resp.status === 206) {
              const cr = resp.headers.get('content-range') || '';
              if (cr && !cr.toLowerCase().startsWith(`bytes ${curStart}-`)) {
                throw new Error(`Parça ${idx + 1} yanlış bayt aralığı (${cr})`);
              }
            } else if (!(resp.ok && curStart === 0)) {
              throw new Error(`Parça ${idx + 1} HTTP ${resp.status}`);
            }
            if (!resp.body) {
              throw new Error(`Parça ${idx + 1} boş yanıt`);
            }
            const reader = resp.body.getReader();
            while (writtenForChunk < expected) {
              const {done, value} = await reader.read();
              if (done) break;
              if (!value || value.byteLength === 0) continue;
              const remaining = expected - writtenForChunk;
              const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
              const buf = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength);
              const offset = start + writtenForChunk;
              await fh.write(buf, 0, buf.byteLength, offset);
              writtenForChunk += buf.byteLength;
              job.bytesDownloaded += buf.byteLength;
              if (job.chunkProgress) {
                job.chunkProgress[idx] = Math.min(1, writtenForChunk / expected);
              }
              job.progress = Math.min(0.995, job.bytesDownloaded / totalBytes);
              updateSpeed(entry);
            }
            if (writtenForChunk >= expected) {
              await reader.cancel().catch(() => undefined);
              break;
            }
            lastErr = new Error(`Parça ${idx + 1} erken kesildi (${writtenForChunk}/${expected} bayt)`);
          } catch (err) {
            if (signal.aborted) throw err;
            lastErr = err;
          }
          if (attempt < 4) {
            await new Promise(r => setTimeout(r, (attempt + 1) * 500));
          }
        }
        if (writtenForChunk < expected) {
          throw lastErr instanceof Error ? lastErr : new Error(`Parça ${idx + 1} eksik indirildi`);
        }
        if (job.chunkProgress) job.chunkProgress[idx] = 1;
        job.completedSegments += 1;
      }),
    );
  } finally {
    await fh.close();
  }
}

export function startDownloadJob(params: {
  id: string;
  title: string;
  url: string;
  referer?: string;
  deleteAfterWatch?: boolean;
  quality?: string;
  connections?: number;
}): DownloadJob {
  const unwrapped = unwrapDownloadTarget(params.url, params.referer);
  const targetUrl = unwrapped.url;
  const effectiveReferer = unwrapped.referer;
  if (!isSafePublicHttpUrl(targetUrl)) {
    throw new Error('Geçersiz indirme bağlantısı');
  }
  const id = params.id || `dl-${Date.now()}`;
  const isHls = isHlsPlaylistUrl(targetUrl);
  const extMatch = !isHls ? /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(targetUrl) : null;
  const ext = isHls ? 'ts' : extMatch ? extMatch[1].toLowerCase() : 'mp4';
  const filePath = path.join(DOWNLOAD_DIR, `${id}.${ext}`);
  const ac = new AbortController();
  const connections = Math.min(16, Math.max(2, Number(params.connections) || DEFAULT_CONNECTIONS));

  const job: DownloadJob = {
    id,
    title: params.title || 'Video',
    kind: 'offline',
    status: 'downloading',
    filePath,
    subtitlePath: null,
    bytesDownloaded: 0,
    totalBytes: null,
    totalSegments: connections,
    completedSegments: 0,
    connections,
    chunkProgress: new Array<number>(connections).fill(0),
    progress: 0,
    deleteAfterWatch: Boolean(params.deleteAfterWatch),
    error: null,
    createdAt: Date.now(),
    quality: params.quality || null,
    note: isHls ? `IDM Motoru • ${connections}x paralel HLS` : `IDM Motoru • ${connections}x bağlantı hazırlanıyor…`,
    speedBps: 0,
    etaSec: null,
  };

  const entry: InternalJob = {
    job,
    abortController: ac,
    lastSampleAt: Date.now(),
    lastSampleBytes: 0,
  };
  jobs.set(id, entry);

  void (async () => {
    try {
      if (!isHls) {
        const probe = await probeRemoteFile(targetUrl, effectiveReferer);
        if (probe.acceptRanges && probe.sizeBytes && probe.sizeBytes >= 512 * 1024) {
          await runIdmRangeDownload(
            entry,
            targetUrl,
            filePath,
            probe.sizeBytes,
            connections,
            effectiveReferer,
            ac.signal,
          );
        } else {
          job.connections = 1;
          job.totalSegments = 1;
          job.chunkProgress = [0];
          job.totalBytes = probe.sizeBytes;
          job.note = 'Doğrudan yüksek hızlı akış';
          let writtenTotal = 0;
          let knownTotal = probe.sizeBytes && probe.sizeBytes > 0 ? probe.sizeBytes : 0;
          let lastErr: unknown = null;
          for (let resumeAttempt = 0; resumeAttempt < 8; resumeAttempt += 1) {
            if (ac.signal.aborted) throw new Error('İndirme iptal edildi');
            const reqHeaders = buildHeaders(effectiveReferer);
            if (writtenTotal > 0) reqHeaders.Range = `bytes=${writtenTotal}-`;
            try {
              const resp = await fetch(targetUrl, {headers: reqHeaders, signal: ac.signal});
              const ct = (resp.headers.get('content-type') || '').toLowerCase();
              if (ct.includes('text/html') || ct.includes('application/xhtml')) {
                throw new Error('Sunucu video yerine web sayfası döndürdü');
              }
              if (writtenTotal > 0) {
                if (resp.status === 206) {
                  const cr = resp.headers.get('content-range') || '';
                  if (cr && !cr.toLowerCase().startsWith(`bytes ${writtenTotal}-`)) {
                    throw new Error(`Sunucu devam etme aralığını reddetti (${cr})`);
                  }
                } else if (resp.ok) {
                  writtenTotal = 0;
                  job.bytesDownloaded = 0;
                } else {
                  throw new Error(`HTTP ${resp.status}`);
                }
              } else if (!resp.ok) {
                throw new Error(`HTTP ${resp.status}`);
              }
              if (!resp.body) throw new Error('Boş yanıt');

              if (!knownTotal) {
                const crMatch = /\/(\d+)$/.exec(resp.headers.get('content-range') || '');
                const cl = Number(resp.headers.get('content-length') || 0);
                knownTotal = crMatch ? Number(crMatch[1]) : writtenTotal === 0 ? cl : 0;
                if (knownTotal > 0) job.totalBytes = knownTotal;
              }

              const ws = fs.createWriteStream(filePath, {flags: writtenTotal > 0 ? 'a' : 'w'});
              try {
                const reader = resp.body.getReader();
                while (true) {
                  const {done, value} = await reader.read();
                  if (done) break;
                  if (value && value.byteLength > 0) {
                    const buf = Buffer.from(value);
                    if (!ws.write(buf)) await new Promise<void>(r => ws.once('drain', r));
                    writtenTotal += buf.byteLength;
                    job.bytesDownloaded = writtenTotal;
                    const pct = knownTotal > 0 ? Math.min(0.995, writtenTotal / knownTotal) : 0.5;
                    job.progress = pct;
                    if (job.chunkProgress) job.chunkProgress[0] = pct;
                    updateSpeed(entry);
                  }
                }
                await new Promise<void>((resolve, reject) => {
                  ws.end(() => resolve());
                  ws.on('error', reject);
                });
              } catch (e) {
                ws.destroy();
                throw e;
              }

              if (knownTotal <= 0 || writtenTotal >= knownTotal) {
                lastErr = null;
                break;
              }
              lastErr = new Error(
                `Bağlantı erken kesildi (${Math.round(writtenTotal / 1048576)} / ${Math.round(knownTotal / 1048576)} MB)`,
              );
            } catch (e) {
              if (ac.signal.aborted) throw e;
              lastErr = e;
            }
            if (resumeAttempt < 7) {
              await new Promise(r => setTimeout(r, (resumeAttempt + 1) * 600));
            }
          }
          if (knownTotal > 0 && writtenTotal < knownTotal) {
            try {
              if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            } catch {
              // ignore cleanup
            }
            throw lastErr instanceof Error ? lastErr : new Error('İndirme eksik tamamlandı');
          }
          if (lastErr && writtenTotal === 0) {
            throw lastErr instanceof Error ? lastErr : new Error('Doğrudan video indirilemedi');
          }
          job.completedSegments = 1;
          if (job.chunkProgress) job.chunkProgress[0] = 1;
        }
      } else {
        const segments = await resolveHlsSegments(targetUrl, effectiveReferer, ac.signal);
        if (segments.length === 0) throw new Error('HLS parçası bulunamadı');
        job.totalSegments = segments.length;
        job.connections = connections;
        job.chunkProgress = new Array<number>(connections).fill(0);
        const ws = fs.createWriteStream(filePath);
        try {
          await downloadSegmentsParallel(segments, connections, effectiveReferer, ac.signal, async (buf, idx, total) => {
            if (!ws.write(buf)) await new Promise<void>(r => ws.once('drain', r));
            job.bytesDownloaded += buf.byteLength;
            job.completedSegments = idx + 1;
            job.progress = (idx + 1) / total;
            if (job.chunkProgress) {
              const slot = idx % connections;
              job.chunkProgress[slot] = Math.min(1, Math.ceil((idx + 1) / connections) / Math.ceil(total / connections));
            }
            updateSpeed(entry);
          });
          await new Promise<void>((resolve, reject) => {
            ws.end(() => resolve());
            ws.on('error', reject);
          });
        } catch (e) {
          ws.destroy();
          throw e;
        }
      }

      if (!ac.signal.aborted) {
        job.status = 'completed';
        job.progress = 1;
        if (job.chunkProgress) job.chunkProgress = job.chunkProgress.map(() => 1);
        job.speedBps = 0;
        job.etaSec = 0;
      }
    } catch (err) {
      if (ac.signal.aborted) {
        job.status = 'cancelled';
      } else {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : String(err);
      }
    }
  })();

  return job;
}

export function listDownloadJobs(): DownloadJob[] {
  return Array.from(jobs.values())
    .map(e => ({...e.job}))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function cancelDownloadJob(id: string): boolean {
  const entry = jobs.get(id);
  if (!entry) return false;
  entry.abortController.abort();
  entry.job.status = 'cancelled';
  return true;
}

export function deleteDownloadJob(id: string): boolean {
  const entry = jobs.get(id);
  if (!entry) return false;
  entry.abortController.abort();
  try {
    if (fs.existsSync(entry.job.filePath)) fs.unlinkSync(entry.job.filePath);
  } catch {
    // ignore cleanup error
  }
  jobs.delete(id);
  return true;
}

export function getDownloadPlayback(id: string) {
  const entry = jobs.get(id);
  if (!entry || entry.job.status !== 'completed') {
    throw new Error('İndirilen dosya hazır değil');
  }
  return {
    videoUrl: `/api/ozgur/downloads/file/${encodeURIComponent(id)}`,
    subtitles: [] as Array<{url: string; label: string; language: string}>,
  };
}

export function serveDownloadFile(req: Request, res: Response, id: string) {
  const entry = jobs.get(id);
  if (!entry || !fs.existsSync(entry.job.filePath)) {
    res.status(404).send('İndirilen dosya bulunamadı');
    return;
  }
  const stat = fs.statSync(entry.job.filePath);
  const ext = path.extname(entry.job.filePath).replace('.', '') || 'mp4';
  const contentType = ext === 'ts' ? 'video/mp2t' : ext === 'm4v' ? 'video/x-m4v' : 'video/mp4';
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
  if (req.query.attachment === '1') {
    const filename = sanitizeFilename(entry.job.title, ext);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  }

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
    if (!match || stat.size === 0 || (!match[1] && !match[2])) {
      res.setHeader('Content-Range', `bytes */${stat.size}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.status(416).end();
      return;
    }

    let start: number;
    let end: number;
    if (!match[1]) {
      const suffixLength = Number(match[2]);
      if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.status(416).end();
        return;
      }
      start = Math.max(0, stat.size - suffixLength);
      end = stat.size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Number(match[2]) : stat.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= stat.size || start > end) {
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.status(416).end();
        return;
      }
      end = Math.min(end, stat.size - 1);
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    fs.createReadStream(entry.job.filePath, {start, end}).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
    });
    fs.createReadStream(entry.job.filePath).pipe(res);
  }
}
