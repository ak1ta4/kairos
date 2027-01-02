import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  accessSync,
  closeSync,
  constants as fsConstants,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from '../sqlite.js';
import { Readable } from 'node:stream';
import { Hono, type Context } from 'hono';
import { isPublicEntry, requireAdmin, requireAuth, type AppEnv } from '../auth.js';

export type FileDevice = 'pc-principal' | 'homelab';

export type FileKind =
  | 'folder'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'text'
  | 'archive'
  | 'other';

export interface FileRootConfig {
  id: string;
  device: FileDevice;
  label: string;
  basePath: string;
  readonly: boolean;
}

export interface FilesConfig {
  roots?: FileRootConfig[];
}

export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  mtime: string;
  mime: string;
  kind: FileKind;
}

const DEFAULT_FILES_ROOTS: FileRootConfig[] = [
  {
    id: 'pc-sync',
    device: 'pc-principal',
    label: 'PC · Syncthing',
    basePath: '/srv/datos/archivos/pc',
    readonly: true,
  },
  {
    id: 'pc-subidas',
    device: 'pc-principal',
    label: 'Subidas PC',
    basePath: '/srv/datos/archivos/subidas',
    readonly: false,
  },
  {
    id: 'cerebro',
    device: 'pc-principal',
    label: 'Cerebro',
    basePath: '/srv/datos/archivos/cerebro',
    readonly: false,
  },
  {
    id: 'datos',
    device: 'homelab',
    label: 'Datos (/srv/datos)',
    basePath: '/srv/datos',
    readonly: false,
  },
  {
    id: 'proyectos',
    device: 'homelab',
    label: 'Proyectos',
    basePath: '/home/orca/proyectos',
    readonly: false,
  },
];

const SEARCH_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'snapshots',
  '.stfolder',
  '.stversions',
]);
const SEARCH_MAX_DEPTH = 6;
const SEARCH_MAX_LIMIT = 60;
const TEXT_PREVIEW_MAX_BYTES = 256 * 1024;

const PRIVATE_PATH_ERROR = 'Access to private path is forbidden';
const ALWAYS_PROTECTED_PATHS = [
  '/srv/datos/kairos',
  '/srv/datos/copias',
  '/srv/datos/snapshots',
];
const PROTECTED_DIR_NAMES = new Set(['kairos', 'copias', 'snapshots']);

function isProtectedName(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.')) return true;
  if (lower === 'ssh_ed25519') return true;
  return PROTECTED_DIR_NAMES.has(lower);
}

function hasProtectedSegment(relPath: string): boolean {
  if (!relPath) return false;
  return relPath.split(/[\\/]+/).some((segment) => segment !== '' && isProtectedName(segment));
}

function getProtectedAbsolutePaths(): string[] {
  const paths = new Set<string>();
  for (const protectedPath of ALWAYS_PROTECTED_PATHS) {
    paths.add(path.resolve(protectedPath));
  }
  const rawDataDir = process.env.DATA_DIR?.trim();
  if (rawDataDir) {
    const resolved = path.resolve(rawDataDir);
    paths.add(resolved);
    try {
      paths.add(realpathSync(resolved));
    } catch {
      // DATA_DIR puede no existir todavía; basta con la ruta normalizada.
    }
  }
  return [...paths];
}

function isProtectedAbsolutePath(targetAbs: string): boolean {
  const target = path.resolve(targetAbs);
  for (const protectedPath of getProtectedAbsolutePaths()) {
    if (target === protectedPath || target.startsWith(protectedPath + path.sep)) {
      return true;
    }
  }
  return false;
}

function isProtectedBase(realBase: string): boolean {
  if (isProtectedAbsolutePath(realBase)) return true;
  return isProtectedName(path.basename(realBase));
}

function isProtectedTarget(realBase: string, targetAbs: string): boolean {
  const target = path.resolve(targetAbs);
  if (isProtectedAbsolutePath(target)) return true;
  const rel = path.relative(realBase, target);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return hasProtectedSegment(rel);
}

function containsProtectedPathAncestor(targetAbs: string): boolean {
  const target = path.resolve(targetAbs);
  for (const protectedPath of getProtectedAbsolutePaths()) {
    if (protectedPath !== target && protectedPath.startsWith(target + path.sep)) {
      return true;
    }
  }
  return false;
}

function containsProtectedEntry(dirAbs: string, realBase: string, seen = new Set<string>()): boolean {
  if (isProtectedAbsolutePath(dirAbs) || isProtectedTarget(realBase, dirAbs)) return true;
  let entries: string[];
  try {
    entries = readdirSync(dirAbs);
  } catch {
    return false;
  }
  for (const name of entries) {
    if (isProtectedName(name)) return true;
    const childAbs = path.join(dirAbs, name);
    if (isProtectedAbsolutePath(childAbs) || isProtectedTarget(realBase, childAbs)) return true;

    let lst: Stats;
    try {
      lst = lstatSync(childAbs);
    } catch {
      continue;
    }
    if (lst.isSymbolicLink()) {
      try {
        const realTarget = realpathSync(childAbs);
        if (isProtectedTarget(realBase, realTarget)) return true;
      } catch {
        // Enlace roto: no expone ningún destino.
      }
      continue;
    }
    if (lst.isDirectory()) {
      const realChild = path.resolve(childAbs);
      if (seen.has(realChild)) continue;
      seen.add(realChild);
      if (containsProtectedEntry(childAbs, realBase, seen)) return true;
    }
  }
  return false;
}

const EXT_INFO: Record<string, { mime: string; kind: FileKind }> = {
  // Images
  '.png': { mime: 'image/png', kind: 'image' },
  '.jpg': { mime: 'image/jpeg', kind: 'image' },
  '.jpeg': { mime: 'image/jpeg', kind: 'image' },
  '.gif': { mime: 'image/gif', kind: 'image' },
  '.webp': { mime: 'image/webp', kind: 'image' },
  '.svg': { mime: 'image/svg+xml', kind: 'image' },
  '.ico': { mime: 'image/x-icon', kind: 'image' },
  '.bmp': { mime: 'image/bmp', kind: 'image' },
  '.avif': { mime: 'image/avif', kind: 'image' },
  '.heic': { mime: 'image/heic', kind: 'image' },
  // Videos
  '.mp4': { mime: 'video/mp4', kind: 'video' },
  '.m4v': { mime: 'video/mp4', kind: 'video' },
  '.mov': { mime: 'video/quicktime', kind: 'video' },
  '.webm': { mime: 'video/webm', kind: 'video' },
  '.mkv': { mime: 'video/x-matroska', kind: 'video' },
  '.avi': { mime: 'video/x-msvideo', kind: 'video' },
  '.wmv': { mime: 'video/x-ms-wmv', kind: 'video' },
  '.flv': { mime: 'video/x-flv', kind: 'video' },
  '.mts': { mime: 'video/mp2t', kind: 'video' },
  '.m2ts': { mime: 'video/mp2t', kind: 'video' },
  '.mpg': { mime: 'video/mpeg', kind: 'video' },
  '.mpeg': { mime: 'video/mpeg', kind: 'video' },
  '.ogv': { mime: 'video/ogg', kind: 'video' },
  '.3gp': { mime: 'video/3gpp', kind: 'video' },
  // Audio
  '.mp3': { mime: 'audio/mpeg', kind: 'audio' },
  '.wav': { mime: 'audio/wav', kind: 'audio' },
  '.ogg': { mime: 'audio/ogg', kind: 'audio' },
  '.m4a': { mime: 'audio/mp4', kind: 'audio' },
  '.flac': { mime: 'audio/flac', kind: 'audio' },
  '.aac': { mime: 'audio/aac', kind: 'audio' },
  '.opus': { mime: 'audio/opus', kind: 'audio' },
  // PDF
  '.pdf': { mime: 'application/pdf', kind: 'pdf' },
  // Text / Code
  '.txt': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.md': { mime: 'text/markdown; charset=utf-8', kind: 'text' },
  '.markdown': { mime: 'text/markdown; charset=utf-8', kind: 'text' },
  '.json': { mime: 'application/json; charset=utf-8', kind: 'text' },
  '.yaml': { mime: 'text/yaml; charset=utf-8', kind: 'text' },
  '.yml': { mime: 'text/yaml; charset=utf-8', kind: 'text' },
  '.toml': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.xml': { mime: 'application/xml; charset=utf-8', kind: 'text' },
  '.html': { mime: 'text/html; charset=utf-8', kind: 'text' },
  '.htm': { mime: 'text/html; charset=utf-8', kind: 'text' },
  '.css': { mime: 'text/css; charset=utf-8', kind: 'text' },
  '.js': { mime: 'application/javascript; charset=utf-8', kind: 'text' },
  '.mjs': { mime: 'application/javascript; charset=utf-8', kind: 'text' },
  '.cjs': { mime: 'application/javascript; charset=utf-8', kind: 'text' },
  '.ts': { mime: 'text/typescript; charset=utf-8', kind: 'text' },
  '.tsx': { mime: 'text/typescript; charset=utf-8', kind: 'text' },
  '.jsx': { mime: 'text/javascript; charset=utf-8', kind: 'text' },
  '.py': { mime: 'text/x-python; charset=utf-8', kind: 'text' },
  '.sh': { mime: 'text/x-shellscript; charset=utf-8', kind: 'text' },
  '.bash': { mime: 'text/x-shellscript; charset=utf-8', kind: 'text' },
  '.zsh': { mime: 'text/x-shellscript; charset=utf-8', kind: 'text' },
  '.rs': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.go': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.java': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.c': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.cpp': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.h': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.sql': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.csv': { mime: 'text/csv; charset=utf-8', kind: 'text' },
  '.log': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.env': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.ini': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.conf': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  // Archives
  '.zip': { mime: 'application/zip', kind: 'archive' },
  '.tar': { mime: 'application/x-tar', kind: 'archive' },
  '.gz': { mime: 'application/gzip', kind: 'archive' },
  '.tgz': { mime: 'application/gzip', kind: 'archive' },
  '.bz2': { mime: 'application/x-bzip2', kind: 'archive' },
  '.xz': { mime: 'application/x-xz', kind: 'archive' },
  '.7z': { mime: 'application/x-7z-compressed', kind: 'archive' },
  '.rar': { mime: 'application/vnd.rar', kind: 'archive' },
};

function classifyFile(name: string, isDir: boolean): { mime: string; kind: FileKind } {
  if (isDir) {
    return { mime: 'inode/directory', kind: 'folder' };
  }
  const ext = path.extname(name).toLowerCase();
  return EXT_INFO[ext] ?? { mime: 'application/octet-stream', kind: 'other' };
}

function loadConfiguredRoots(config?: FilesConfig): FileRootConfig[] {
  if (config?.roots) {
    return config.roots;
  }
  const envRaw = process.env.FILES_ROOTS;
  if (envRaw && envRaw.trim()) {
    try {
      const parsed = JSON.parse(envRaw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is FileRootConfig =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            (item.device === 'pc-principal' || item.device === 'homelab') &&
            typeof item.label === 'string' &&
            typeof item.basePath === 'string' &&
            typeof item.readonly === 'boolean'
        );
      }
    } catch {
      // Fallback to defaults if FILES_ROOTS is malformed
    }
  }
  return DEFAULT_FILES_ROOTS;
}

class PathSecurityError extends Error {
  status: 400 | 403 | 404;
  constructor(message: string, status: 400 | 403 | 404 = 403) {
    super(message);
    this.status = status;
  }
}

function isInsideBase(realBase: string, candidate: string): boolean {
  return candidate === realBase || candidate.startsWith(realBase + path.sep);
}

function normalizeRelPath(raw: string | undefined): string {
  if (!raw) return '';
  if (raw.includes('\0')) {
    throw new PathSecurityError('Null byte in path is forbidden', 403);
  }
  // Reject Windows backslashes to avoid ambiguity
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  return normalized === '.' ? '' : normalized;
}

function resolveSafePath(
  root: FileRootConfig,
  rawRelPath: string | undefined,
  options: { mustExist?: boolean } = {}
): { absPath: string; realBase: string; relPath: string } {
  const cleanRel = normalizeRelPath(rawRelPath);
  if (hasProtectedSegment(cleanRel)) {
    throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
  }

  let realBase: string;
  try {
    realBase = realpathSync(root.basePath);
  } catch {
    throw new PathSecurityError('Root directory is not available', 404);
  }
  if (isProtectedBase(realBase)) {
    throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
  }

  const candidate = path.resolve(realBase, cleanRel);
  if (!isInsideBase(realBase, candidate)) {
    throw new PathSecurityError('Path traversal outside root is forbidden', 403);
  }
  if (isProtectedTarget(realBase, candidate)) {
    throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
  }

  if (existsSync(candidate)) {
    let realTarget: string;
    try {
      realTarget = realpathSync(candidate);
    } catch {
      throw new PathSecurityError('Cannot resolve target path', 403);
    }
    if (!isInsideBase(realBase, realTarget)) {
      throw new PathSecurityError('Symlink escape outside root is forbidden', 403);
    }
    if (isProtectedTarget(realBase, realTarget)) {
      throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
    }
    const rel = path.relative(realBase, realTarget).split(path.sep).join('/');
    if (hasProtectedSegment(rel)) {
      throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
    }
    return { absPath: realTarget, realBase, relPath: rel === '.' ? '' : rel };
  }

  if (options.mustExist) {
    throw new PathSecurityError('Path not found', 404);
  }

  // For new files/directories, verify the parent directory exists and is inside realBase
  const parentDir = path.dirname(candidate);
  let realParent: string;
  try {
    realParent = realpathSync(parentDir);
  } catch {
    throw new PathSecurityError('Parent directory not found', 404);
  }
  if (!isInsideBase(realBase, realParent)) {
    throw new PathSecurityError('Parent path escape outside root is forbidden', 403);
  }
  if (isProtectedTarget(realBase, realParent)) {
    throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
  }

  const finalAbs = path.join(realParent, path.basename(candidate));
  if (!isInsideBase(realBase, finalAbs)) {
    throw new PathSecurityError('Path traversal outside root is forbidden', 403);
  }
  if (isProtectedTarget(realBase, finalAbs)) {
    throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
  }
  const rel = path.relative(realBase, finalAbs).split(path.sep).join('/');
  if (hasProtectedSegment(rel)) {
    throw new PathSecurityError(PRIVATE_PATH_ERROR, 403);
  }
  return { absPath: finalAbs, realBase, relPath: rel === '.' ? '' : rel };
}

function validateSingleName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new PathSecurityError('Name must be a string', 400);
  }
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0')
  ) {
    throw new PathSecurityError('Invalid file or folder name', 400);
  }
  return trimmed;
}

function sanitizeUploadFilename(rawName: string): string {
  const base = path.basename(rawName.replace(/\\/g, '/')).replace(/\0/g, '').trim();
  if (!base || base === '.' || base === '..') {
    throw new PathSecurityError('Invalid upload filename', 400);
  }
  return base;
}

function toParentPath(relPath: string): string | null {
  if (!relPath) return null;
  const idx = relPath.lastIndexOf('/');
  return idx === -1 ? '' : relPath.slice(0, idx);
}

function buildFileEntry(name: string, relPath: string, stat: Stats): FileEntry {
  const isDir = stat.isDirectory();
  const { mime, kind } = classifyFile(name, isDir);
  return {
    name,
    path: relPath,
    is_dir: isDir,
    size: isDir ? 0 : stat.size,
    mtime: stat.mtime.toISOString(),
    mime,
    kind,
  };
}

function contentDisposition(filename: string, download: boolean): string {
  const safe = filename.replace(/[\r\n"]/g, '_');
  const encoded = encodeURIComponent(filename);
  const type = download ? 'attachment' : 'inline';
  return `${type}; filename="${safe}"; filename*=UTF-8''${encoded}`;
}

interface VideoProbeInfo {
  format: string;
  videoCodec: string;
  videoTag: string;
  pixFmt: string;
  audioCodec: string;
  hasAudio: boolean;
  duration: number | null;
}

interface HlsSession {
  ticketId: string;
  dir: string;
  proc: ChildProcess;
  startedAt: number;
  lastAccessAt: number;
  exited: boolean;
  exitCode: number | null;
  stderr: string;
}

interface StreamTicket {
  userId: number;
  rootId: string;
  relPath: string;
  mode: 'direct' | 'transcode';
  ext: string;
  probe: VideoProbeInfo | null;
  expiresAt: number;
}

const STREAM_TICKET_TTL_MS = 30 * 60 * 1000;
const STREAM_TICKET_MAX = 256;
const HLS_MAX_SESSIONS = 4;
const HLS_READY_TIMEOUT_MS = 8000;
const HLS_SEGMENT_RE = /^(index\.m3u8|init\.mp4|seg_\d{5}\.m4s)$/;
const PROBE_CACHE_TTL_MS = 60 * 1000;
const DIRECT_VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov']);
const DIRECT_VIDEO_CODECS = new Set(['h264', 'hevc']);
const DIRECT_AUDIO_CODECS = new Set(['aac', 'mp3', 'alac']);
const H264_DIRECT_PIX_FMTS = new Set(['yuv420p', 'nv12', 'yuvj420p']);

function probeVideoFile(absPath: string, st: Stats): Promise<VideoProbeInfo | null> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        absPath,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    let out = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve(null);
    }, 5000);
    proc.stdout.on('data', (chunk: Buffer) => {
      if (out.length < 128 * 1024) out += chunk.toString('utf8');
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !out) {
        resolve(null);
        return;
      }
      try {
        const parsed = JSON.parse(out) as {
          format?: { format_name?: string; duration?: string };
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            codec_tag_string?: string;
            pix_fmt?: string;
          }>;
        };
        const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
        const vStream = streams.find((s) => s.codec_type === 'video');
        const aStream = streams.find((s) => s.codec_type === 'audio');
        const durRaw = Number.parseFloat(parsed.format?.duration ?? '');
        resolve({
          format: String(parsed.format?.format_name ?? '').toLowerCase(),
          videoCodec: String(vStream?.codec_name ?? '').toLowerCase(),
          videoTag: String(vStream?.codec_tag_string ?? '').toLowerCase(),
          pixFmt: String(vStream?.pix_fmt ?? '').toLowerCase(),
          audioCodec: String(aStream?.codec_name ?? '').toLowerCase(),
          hasAudio: Boolean(aStream),
          duration: Number.isFinite(durRaw) && durRaw > 0 ? durRaw : null,
        });
      } catch {
        resolve(null);
      }
    });
    void st;
  });
}

function isDirectPlayable(ext: string, probe: VideoProbeInfo | null): boolean {
  if (!DIRECT_VIDEO_EXTS.has(ext) || !probe) return false;
  if (!DIRECT_VIDEO_CODECS.has(probe.videoCodec)) return false;
  if (probe.videoCodec === 'h264' && probe.pixFmt && !H264_DIRECT_PIX_FMTS.has(probe.pixFmt)) {
    return false;
  }
  if (probe.videoCodec === 'hevc' && probe.videoTag !== 'hvc1') return false;
  if (probe.hasAudio && !DIRECT_AUDIO_CODECS.has(probe.audioCodec)) return false;
  return true;
}

function canCopyVideoForHls(probe: VideoProbeInfo | null): boolean {
  if (!probe) return false;
  if (probe.videoCodec === 'h264') {
    return !probe.pixFmt || H264_DIRECT_PIX_FMTS.has(probe.pixFmt);
  }
  if (probe.videoCodec === 'hevc') {
    return probe.pixFmt === 'yuv420p' || probe.pixFmt === 'yuv420p10le' || !probe.pixFmt;
  }
  return false;
}

function serveFileWithRanges(
  c: Context<AppEnv>,
  absPath: string,
  download: boolean,
  headOnly: boolean
): Response {
  let st: Stats;
  try {
    st = statSync(absPath);
  } catch {
    return c.json({ error: 'File not found' }, 404);
  }
  if (!st.isFile()) {
    return c.json({ error: 'Path is not a file' }, 400);
  }

  const fileSize = st.size;
  const filename = path.basename(absPath);
  const { mime } = classifyFile(filename, false);

  const baseHeaders: Record<string, string> = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=300',
    'Content-Disposition': contentDisposition(filename, download),
  };

  if (headOnly) {
    return new Response(null, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(fileSize),
      },
    });
  }

  const rangeHeader = c.req.header('range');
  if (rangeHeader && fileSize > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${fileSize}` },
      });
    }

    const [, startStr, endStr] = match;
    let start: number;
    let end: number;

    if (startStr === '' && endStr !== '') {
      const suffix = Number.parseInt(endStr, 10);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${fileSize}` },
        });
      }
      start = Math.max(0, fileSize - suffix);
      end = fileSize - 1;
    } else {
      start = startStr ? Number.parseInt(startStr, 10) : 0;
      end = endStr ? Number.parseInt(endStr, 10) : fileSize - 1;
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= fileSize ||
      end < start
    ) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${fileSize}` },
      });
    }
    end = Math.min(end, fileSize - 1);

    const chunkSize = end - start + 1;
    const nodeStream = createReadStream(absPath, { start, end });
    nodeStream.on('error', () => {
      nodeStream.destroy();
    });
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;

    return new Response(webStream, {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Content-Length': String(chunkSize),
      },
    });
  }

  const nodeStream = createReadStream(absPath);
  nodeStream.on('error', () => {
    nodeStream.destroy();
  });
  const webStream = Readable.toWeb(nodeStream) as ReadableStream;
  return new Response(webStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(fileSize),
    },
  });
}

function destroyHlsSession(session: HlsSession) {
  if (!session.exited && !session.proc.killed) {
    try {
      session.proc.kill('SIGKILL');
    } catch {
      // process already stopped
    }
  }
  try {
    rmSync(session.dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
}

function startHlsSession(
  ticketId: string,
  absPath: string,
  probe: VideoProbeInfo | null,
  forceTranscode: boolean
): HlsSession {
  const dir = mkdtempSync(path.join(tmpdir(), 'avalon-hls-'));
  const canCopyVideo = !forceTranscode && canCopyVideoForHls(probe);
  const playlistPath = path.join(dir, 'index.m3u8');
  const segmentPattern = path.join(dir, 'seg_%05d.m4s');

  const args: string[] = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', absPath, '-map', '0:v:0'];
  if (probe?.hasAudio ?? true) {
    args.push('-map', '0:a:0?');
  }
  if (canCopyVideo) {
    args.push('-c:v', 'copy');
    if (probe?.videoCodec === 'hevc') {
      args.push('-tag:v', 'hvc1');
    }
  } else {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-profile:v',
      'high',
      '-level',
      '4.1',
      '-vf',
      "scale='trunc(min(1920,iw)/2)*2':-2",
      '-g',
      '96',
      '-keyint_min',
      '96',
      '-sc_threshold',
      '0'
    );
  }
  if (probe?.hasAudio ?? true) {
    args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000');
  } else {
    args.push('-an');
  }
  args.push(
    '-sn',
    '-dn',
    '-f',
    'hls',
    '-hls_time',
    '4',
    '-hls_list_size',
    '0',
    '-hls_playlist_type',
    'event',
    '-hls_segment_type',
    'fmp4',
    '-hls_fmp4_init_filename',
    'init.mp4',
    '-hls_flags',
    'independent_segments',
    '-hls_segment_filename',
    segmentPattern,
    playlistPath
  );

  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const now = Date.now();
  const session: HlsSession = {
    ticketId,
    dir,
    proc,
    startedAt: now,
    lastAccessAt: now,
    exited: false,
    exitCode: null,
    stderr: '',
  };
  proc.stderr.on('data', (chunk: Buffer) => {
    if (session.stderr.length < 4096) {
      session.stderr += chunk.toString('utf8');
    }
  });
  proc.on('error', (err) => {
    session.exited = true;
    session.exitCode = -1;
    if (!session.stderr) session.stderr = err.message;
  });
  proc.on('close', (code) => {
    session.exited = true;
    session.exitCode = code;
  });
  return session;
}

async function waitForHlsReady(
  session: HlsSession,
  timeoutMs = HLS_READY_TIMEOUT_MS
): Promise<boolean> {
  const playlistPath = path.join(session.dir, 'index.m3u8');
  const initPath = path.join(session.dir, 'init.mp4');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(playlistPath) && existsSync(initPath)) {
      try {
        const text = readFileSync(playlistPath, 'utf8');
        const segMatch = /seg_\d{5}\.m4s/.exec(text);
        if (segMatch) {
          const segStat = statSync(path.join(session.dir, segMatch[0]));
          if (segStat.size > 0) return true;
        }
      } catch {
        // retry shortly
      }
    }
    if (session.exited) {
      return existsSync(playlistPath);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return existsSync(playlistPath);
}

const activeHlsCleanups = new Set<() => void>();
let hlsExitRegistered = false;

function registerHlsCleanup(fn: () => void) {
  activeHlsCleanups.add(fn);
  if (!hlsExitRegistered) {
    hlsExitRegistered = true;
    process.once('exit', () => {
      for (const cleanup of activeHlsCleanups) {
        cleanup();
      }
      activeHlsCleanups.clear();
    });
  }
}

export function createFilesRoutes(db: DatabaseSync, config?: FilesConfig): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const roots = loadConfiguredRoots(config);
  const rootMap = new Map<string, FileRootConfig>(roots.map((r) => [r.id, r]));
  const streamTickets = new Map<string, StreamTicket>();
  const hlsSessions = new Map<string, HlsSession>();
  const probeCache = new Map<string, { info: VideoProbeInfo | null; expiresAt: number }>();

  const cleanupAllHls = () => {
    for (const session of hlsSessions.values()) {
      destroyHlsSession(session);
    }
    hlsSessions.clear();
  };
  registerHlsCleanup(cleanupAllHls);

  const pruneTickets = (now: number) => {
    for (const [key, ticket] of streamTickets) {
      if (ticket.expiresAt <= now) {
        streamTickets.delete(key);
        const hls = hlsSessions.get(key);
        if (hls) {
          hlsSessions.delete(key);
          destroyHlsSession(hls);
        }
      }
    }
    for (const [key, hls] of hlsSessions) {
      if (!streamTickets.has(key)) {
        hlsSessions.delete(key);
        destroyHlsSession(hls);
      }
    }
    while (streamTickets.size >= STREAM_TICKET_MAX) {
      const oldest = streamTickets.keys().next().value;
      if (!oldest) break;
      streamTickets.delete(oldest);
      const hls = hlsSessions.get(oldest);
      if (hls) {
        hlsSessions.delete(oldest);
        destroyHlsSession(hls);
      }
    }
    while (hlsSessions.size >= HLS_MAX_SESSIONS) {
      let oldestKey: string | null = null;
      let oldestAccess = Infinity;
      for (const [key, hls] of hlsSessions) {
        if (hls.lastAccessAt < oldestAccess) {
          oldestAccess = hls.lastAccessAt;
          oldestKey = key;
        }
      }
      if (!oldestKey) break;
      const hls = hlsSessions.get(oldestKey);
      hlsSessions.delete(oldestKey);
      streamTickets.delete(oldestKey);
      if (hls) destroyHlsSession(hls);
    }
  };

  const getRoot = (id: string | undefined): FileRootConfig | null => {
    if (!id) return null;
    return rootMap.get(id) ?? null;
  };

  // GET / HEAD /api/files/stream/:ticketFile (direct MP4/MOV/M4V playback)
  const handleTicketStream = (c: Context<AppEnv>, headOnly: boolean) => {
    if (isPublicEntry(c)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const rawParam = c.req.param('ticketFile') ?? '';
    const dot = rawParam.indexOf('.');
    const ticketId = dot >= 0 ? rawParam.slice(0, dot) : rawParam;
    const now = Date.now();
    const ticket = streamTickets.get(ticketId);
    if (!ticket || ticket.expiresAt <= now) {
      if (ticket) streamTickets.delete(ticketId);
      return c.json({ error: 'Stream ticket expired or not found' }, 404);
    }
    if (ticket.mode !== 'direct') {
      return c.json({ error: 'Use HLS playlist URL for this ticket' }, 404);
    }
    const root = getRoot(ticket.rootId);
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }
    let resolved: ReturnType<typeof resolveSafePath>;
    try {
      resolved = resolveSafePath(root, ticket.relPath, { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Failed to resolve path' }, 500);
    }
    if (classifyFile(path.basename(resolved.absPath), false).kind !== 'video') {
      return c.json({ error: 'File is not a video' }, 400);
    }
    return serveFileWithRanges(c, resolved.absPath, false, headOnly);
  };

  // GET / HEAD /api/files/stream/:ticketId/:segment (Apple-native fMP4 HLS)
  const handleHlsSegment = (c: Context<AppEnv>, headOnly: boolean) => {
    if (isPublicEntry(c)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const ticketId = c.req.param('ticketId') ?? '';
    const segment = c.req.param('segment') ?? '';
    if (!HLS_SEGMENT_RE.test(segment)) {
      return c.json({ error: 'Invalid segment' }, 400);
    }
    const now = Date.now();
    const ticket = streamTickets.get(ticketId);
    if (!ticket || ticket.expiresAt <= now || ticket.mode !== 'transcode') {
      if (ticket && ticket.expiresAt <= now) {
        streamTickets.delete(ticketId);
        const expired = hlsSessions.get(ticketId);
        if (expired) {
          hlsSessions.delete(ticketId);
          destroyHlsSession(expired);
        }
      }
      return c.json({ error: 'Stream ticket expired or not found' }, 404);
    }
    const session = hlsSessions.get(ticketId);
    if (!session) {
      return c.json({ error: 'HLS session not available' }, 404);
    }
    session.lastAccessAt = now;
    const targetPath = path.join(session.dir, segment);
    if (!existsSync(targetPath)) {
      return c.json({ error: 'Segment not found' }, 404);
    }
    if (segment === 'index.m3u8') {
      const playlist = readFileSync(targetPath);
      const headers: Record<string, string> = {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-store',
        'Content-Length': String(playlist.byteLength),
      };
      return new Response(headOnly ? null : playlist, { status: 200, headers });
    }
    return serveFileWithRanges(c, targetPath, false, headOnly);
  };

  router.get('/stream/:ticketId/:segment', (c) => handleHlsSegment(c, false));
  router.on('HEAD', '/stream/:ticketId/:segment', (c) => handleHlsSegment(c, true));
  router.get('/stream/:ticketFile', (c) => handleTicketStream(c, false));
  router.on('HEAD', '/stream/:ticketFile', (c) => handleTicketStream(c, true));

  router.use('*', requireAuth(db, ['full', 'mcp']), requireAdmin());

  // POST /api/files/stream-ticket { root, path, force_transcode? }
  router.post('/stream-ticket', async (c) => {
    const auth = c.get('auth');
    const body = (await c.req.json().catch(() => null)) as {
      root?: string;
      path?: string;
      force_transcode?: boolean;
    } | null;
    const root = getRoot(body?.root);
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }
    let resolved: ReturnType<typeof resolveSafePath>;
    try {
      resolved = resolveSafePath(root, body?.path, { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Failed to resolve path' }, 500);
    }
    let st: Stats;
    try {
      st = statSync(resolved.absPath);
    } catch {
      return c.json({ error: 'File not found' }, 404);
    }
    if (!st.isFile()) {
      return c.json({ error: 'Path is not a file' }, 400);
    }
    const filename = path.basename(resolved.absPath);
    if (classifyFile(filename, false).kind !== 'video') {
      return c.json({ error: 'File is not a video' }, 400);
    }

    const ext = path.extname(filename).toLowerCase();
    const cacheKey = `${resolved.absPath}|${st.mtimeMs}|${st.size}`;
    const now = Date.now();
    let probe: VideoProbeInfo | null;
    const cached = probeCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      probe = cached.info;
    } else {
      probe = await probeVideoFile(resolved.absPath, st);
      if (probeCache.size > 128) probeCache.clear();
      probeCache.set(cacheKey, { info: probe, expiresAt: now + PROBE_CACHE_TTL_MS });
    }

    const direct = !body?.force_transcode && isDirectPlayable(ext, probe);
    const mode: 'direct' | 'transcode' = direct ? 'direct' : 'transcode';
    const urlExt = direct ? ext : '.m3u8';

    pruneTickets(now);
    const ticketId = randomBytes(24).toString('base64url');
    const expiresAt = now + STREAM_TICKET_TTL_MS;

    if (mode === 'transcode') {
      const hls = startHlsSession(
        ticketId,
        resolved.absPath,
        probe,
        Boolean(body?.force_transcode)
      );
      hlsSessions.set(ticketId, hls);
      const ready = await waitForHlsReady(hls);
      if (!ready) {
        hlsSessions.delete(ticketId);
        destroyHlsSession(hls);
        return c.json(
          {
            error: 'No se pudo preparar la conversión compatible (HLS) de este vídeo.',
          },
          500
        );
      }
    }

    streamTickets.set(ticketId, {
      userId: auth.user.id,
      rootId: root.id,
      relPath: resolved.relPath,
      mode,
      ext: urlExt,
      probe,
      expiresAt,
    });

    const streamPath =
      mode === 'direct'
        ? `/api/files/stream/${ticketId}${urlExt}`
        : `/api/files/stream/${ticketId}/index.m3u8`;

    return c.json({
      ticket: ticketId,
      stream_path: streamPath,
      mode,
      duration: probe?.duration ?? null,
      video_codec: probe?.videoCodec || null,
      audio_codec: probe?.audioCodec || null,
      expires_at: new Date(expiresAt).toISOString(),
    });
  });

  // GET /api/files/roots?device=homelab|pc-principal
  router.get('/roots', (c) => {
    const deviceFilter = c.req.query('device');
    const filtered =
      deviceFilter === 'homelab' || deviceFilter === 'pc-principal'
        ? roots.filter((r) => r.device === deviceFilter)
        : roots;

    const result = filtered.map((r) => {
      let available = false;
      try {
        accessSync(r.basePath, fsConstants.R_OK);
        available = true;
      } catch {
        available = false;
      }
      return {
        id: r.id,
        device: r.device,
        label: r.label,
        readonly: r.readonly,
        available,
      };
    });

    return c.json({ roots: result });
  });

  // GET /api/files/list?root=<id>&path=<rel>&sort=name|date|size
  router.get('/list', (c) => {
    const root = getRoot(c.req.query('root'));
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }

    let resolved: ReturnType<typeof resolveSafePath>;
    try {
      resolved = resolveSafePath(root, c.req.query('path'), { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Failed to resolve path' }, 500);
    }

    let dirStat: Stats;
    try {
      dirStat = statSync(resolved.absPath);
    } catch {
      return c.json({ error: 'Path not found' }, 404);
    }
    if (!dirStat.isDirectory()) {
      return c.json({ error: 'Path is not a directory' }, 400);
    }

    let names: string[];
    try {
      names = readdirSync(resolved.absPath);
    } catch {
      return c.json({ error: 'Permission denied reading directory' }, 403);
    }

    const entries: FileEntry[] = [];
    for (const name of names) {
      if (isProtectedName(name)) continue;
      const childAbs = path.join(resolved.absPath, name);
      try {
        // Ensure symlink children don't escape root
        const realChild = realpathSync(childAbs);
        if (!isInsideBase(resolved.realBase, realChild)) {
          continue;
        }
        if (
          isProtectedTarget(resolved.realBase, childAbs) ||
          isProtectedTarget(resolved.realBase, realChild)
        ) {
          continue;
        }
        const st = statSync(realChild);
        const childRel = resolved.relPath ? `${resolved.relPath}/${name}` : name;
        if (hasProtectedSegment(childRel)) continue;
        entries.push(buildFileEntry(name, childRel, st));
      } catch {
        // Skip broken symlinks or unreadable entries
      }
    }

    const sort = c.req.query('sort') ?? 'date';
    entries.sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      if (sort === 'date') {
        return b.mtime.localeCompare(a.mtime) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      }
      if (sort === 'size') {
        return b.size - a.size || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    });

    return c.json({
      root: root.id,
      path: resolved.relPath,
      parent: toParentPath(resolved.relPath),
      readonly: root.readonly,
      entries,
    });
  });

  // GET /api/files/search?root=<id>&q=<query>&limit=60
  router.get('/search', (c) => {
    const root = getRoot(c.req.query('root'));
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }

    const query = (c.req.query('q') ?? '').trim();
    if (!query) {
      return c.json({ root: root.id, query: '', entries: [] });
    }

    const limitParam = Number.parseInt(c.req.query('limit') ?? String(SEARCH_MAX_LIMIT), 10);
    const limit = Number.isFinite(limitParam)
      ? Math.max(1, Math.min(SEARCH_MAX_LIMIT, limitParam))
      : SEARCH_MAX_LIMIT;

    let resolved: ReturnType<typeof resolveSafePath>;
    try {
      resolved = resolveSafePath(root, '', { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Root not available' }, 500);
    }

    const needle = query.toLowerCase();
    const hits: FileEntry[] = [];

    const walk = (dirAbs: string, dirRel: string, depth: number) => {
      if (depth > SEARCH_MAX_DEPTH || hits.length >= limit) return;
      if (isProtectedTarget(resolved.realBase, dirAbs)) return;
      let items: string[];
      try {
        items = readdirSync(dirAbs);
      } catch {
        return;
      }

      for (const name of items) {
        if (hits.length >= limit) break;
        if (isProtectedName(name)) continue;
        const childAbs = path.join(dirAbs, name);
        if (isProtectedTarget(resolved.realBase, childAbs)) continue;

        let lstat: Stats;
        try {
          lstat = lstatSync(childAbs);
        } catch {
          continue;
        }
        // Avoid following symlinks during recursive search to prevent loops/escapes
        if (lstat.isSymbolicLink()) {
          try {
            const realChild = realpathSync(childAbs);
            if (isProtectedTarget(resolved.realBase, realChild)) continue;
          } catch {
            // Enlace roto
          }
          continue;
        }

        const isDir = lstat.isDirectory();
        if (isDir && SEARCH_SKIP_DIRS.has(name)) continue;

        const childRel = dirRel ? `${dirRel}/${name}` : name;
        if (hasProtectedSegment(childRel)) continue;
        if (name.toLowerCase().includes(needle)) {
          hits.push(buildFileEntry(name, childRel, lstat));
        }

        if (isDir && hits.length < limit) {
          walk(childAbs, childRel, depth + 1);
        }
      }
    };

    walk(resolved.absPath, '', 0);

    hits.sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      return b.mtime.localeCompare(a.mtime) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    return c.json({ root: root.id, query, entries: hits });
  });

  // GET / HEAD /api/files/raw?root=<id>&path=<rel>&download=0|1
  const handleRaw = (c: Context<AppEnv>, headOnly: boolean) => {
    const root = getRoot(c.req.query('root'));
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }

    let resolved: ReturnType<typeof resolveSafePath>;
    try {
      resolved = resolveSafePath(root, c.req.query('path'), { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Failed to resolve path' }, 500);
    }

    const download = c.req.query('download') === '1';
    return serveFileWithRanges(c, resolved.absPath, download, headOnly);
  };

  router.get('/raw', (c) => handleRaw(c, false));
  router.on('HEAD', '/raw', (c) => handleRaw(c, true));

  // GET /api/files/text?root=<id>&path=<rel>
  router.get('/text', (c) => {
    const root = getRoot(c.req.query('root'));
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }

    let resolved: ReturnType<typeof resolveSafePath>;
    try {
      resolved = resolveSafePath(root, c.req.query('path'), { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Failed to resolve path' }, 500);
    }

    let st: Stats;
    try {
      st = statSync(resolved.absPath);
    } catch {
      return c.json({ error: 'File not found' }, 404);
    }
    if (!st.isFile()) {
      return c.json({ error: 'Path is not a file' }, 400);
    }

    const bytesToRead = Math.min(st.size, TEXT_PREVIEW_MAX_BYTES);
    const buffer = Buffer.alloc(bytesToRead);
    const fd = openSync(resolved.absPath, 'r');
    try {
      if (bytesToRead > 0) {
        readSync(fd, buffer, 0, bytesToRead, 0);
      }
    } finally {
      closeSync(fd);
    }

    return c.json({
      content: buffer.toString('utf8'),
      truncated: st.size > TEXT_PREVIEW_MAX_BYTES,
      size: st.size,
      name: path.basename(resolved.absPath),
    });
  });

  // POST /api/files/mkdir { root, path, name }
  router.post('/mkdir', async (c) => {
    const body = await c.req.json<{ root?: string; path?: string; name?: string }>().catch(() => null);
    if (!body) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const root = getRoot(body.root);
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }
    if (root.readonly) {
      return c.json({ error: 'Root is read-only' }, 403);
    }

    let folderName: string;
    let target: ReturnType<typeof resolveSafePath>;
    try {
      folderName = validateSingleName(body.name);
      const parentRel = normalizeRelPath(body.path);
      const targetRel = parentRel ? `${parentRel}/${folderName}` : folderName;
      target = resolveSafePath(root, targetRel, { mustExist: false });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Invalid path' }, 400);
    }

    if (existsSync(target.absPath)) {
      return c.json({ error: 'Directory or file already exists' }, 409);
    }

    try {
      mkdirSync(target.absPath);
    } catch {
      return c.json({ error: 'Failed to create directory' }, 500);
    }

    return c.json({ ok: true, path: target.relPath }, 201);
  });

  // POST /api/files/rename { root, path, new_name }
  router.post('/rename', async (c) => {
    const body = await c.req
      .json<{ root?: string; path?: string; new_name?: string }>()
      .catch(() => null);
    if (!body) {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const root = getRoot(body.root);
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }
    if (root.readonly) {
      return c.json({ error: 'Root is read-only' }, 403);
    }

    let newName: string;
    let src: ReturnType<typeof resolveSafePath>;
    let dst: ReturnType<typeof resolveSafePath>;
    try {
      newName = validateSingleName(body.new_name);
      src = resolveSafePath(root, body.path, { mustExist: true });
      if (!src.relPath) {
        return c.json({ error: 'Cannot rename root directory' }, 403);
      }
      const parentRel = toParentPath(src.relPath);
      const dstRel = parentRel ? `${parentRel}/${newName}` : newName;
      dst = resolveSafePath(root, dstRel, { mustExist: false });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Invalid path' }, 400);
    }

    if (
      containsProtectedPathAncestor(src.absPath) ||
      containsProtectedEntry(src.absPath, src.realBase)
    ) {
      return c.json({ error: PRIVATE_PATH_ERROR }, 403);
    }

    if (existsSync(dst.absPath)) {
      return c.json({ error: 'Destination already exists' }, 409);
    }

    try {
      renameSync(src.absPath, dst.absPath);
    } catch {
      return c.json({ error: 'Failed to rename item' }, 500);
    }

    return c.json({ ok: true, path: dst.relPath });
  });

  // DELETE /api/files/item?root=<id>&path=<rel>
  router.delete('/item', (c) => {
    const root = getRoot(c.req.query('root'));
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }
    if (root.readonly) {
      return c.json({ error: 'Root is read-only' }, 403);
    }

    let target: ReturnType<typeof resolveSafePath>;
    try {
      target = resolveSafePath(root, c.req.query('path'), { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Invalid path' }, 400);
    }

    if (!target.relPath) {
      return c.json({ error: 'Cannot delete root directory' }, 403);
    }

    if (
      containsProtectedPathAncestor(target.absPath) ||
      containsProtectedEntry(target.absPath, target.realBase)
    ) {
      return c.json({ error: PRIVATE_PATH_ERROR }, 403);
    }

    try {
      rmSync(target.absPath, { recursive: true, force: false });
    } catch {
      return c.json({ error: 'Failed to delete item' }, 500);
    }

    return c.json({ ok: true });
  });

  // POST /api/files/upload?root=<id>&path=<rel>
  router.post('/upload', async (c) => {
    const root = getRoot(c.req.query('root'));
    if (!root) {
      return c.json({ error: 'Unknown root' }, 404);
    }
    if (root.readonly) {
      return c.json({ error: 'Root is read-only' }, 403);
    }

    let dirResolved: ReturnType<typeof resolveSafePath>;
    try {
      dirResolved = resolveSafePath(root, c.req.query('path'), { mustExist: true });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Invalid path' }, 400);
    }

    if (!statSync(dirResolved.absPath).isDirectory()) {
      return c.json({ error: 'Target path is not a directory' }, 400);
    }

    const body = await c.req.parseBody();
    let uploaded: File | null = null;
    if (body.file instanceof File) {
      uploaded = body.file;
    } else {
      for (const value of Object.values(body)) {
        if (value instanceof File) {
          uploaded = value;
          break;
        }
      }
    }

    if (!uploaded) {
      return c.json({ error: 'Missing file in multipart body' }, 400);
    }

    let safeName: string;
    let target: ReturnType<typeof resolveSafePath>;
    try {
      safeName = sanitizeUploadFilename(uploaded.name);
      const targetRel = dirResolved.relPath ? `${dirResolved.relPath}/${safeName}` : safeName;
      target = resolveSafePath(root, targetRel, { mustExist: false });
    } catch (err) {
      if (err instanceof PathSecurityError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: 'Invalid upload filename' }, 400);
    }

    const bytes = Buffer.from(await uploaded.arrayBuffer());
    try {
      const fd = openSync(target.absPath,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW,
        0o600);
      try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
    } catch {
      return c.json({ error: 'Failed to write uploaded file' }, 500);
    }

    return c.json(
      {
        ok: true,
        name: safeName,
        path: target.relPath,
        size: bytes.length,
      },
      201
    );
  });

  return router;
}
