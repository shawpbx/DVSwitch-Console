import type express from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export interface ApprovedRootSpec {
  id: string;
  label: string;
  description: string;
  path: string;
}

export interface ApprovedRootInfo extends ApprovedRootSpec {
  exists: boolean;
  readable: boolean;
}

export interface FileBrowserBreadcrumb {
  label: string;
  path: string;
}

export interface FileBrowserEntry {
  name: string;
  path: string;
  type: 'directory' | 'file';
  isSymlink: boolean;
  size: number | null;
  modifiedAt: string;
  permissions: string;
  restricted: boolean;
  restrictedReason?: string;
}

export interface FileListResponse {
  root: ApprovedRootInfo;
  currentPath: string;
  parentPath: string | null;
  breadcrumbs: FileBrowserBreadcrumb[];
  entries: FileBrowserEntry[];
  totalCount: number;
  truncated: boolean;
}

export interface FileManagerOptions {
  rootDir: string;
  deployedConfigDir: string;
  isLiveMode: () => boolean;
  requireAdmin: (req: express.Request, res: express.Response) => boolean;
  appendConsoleLog?: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

const MAX_LIST_ENTRIES = 2000;
const MAX_ZIP_FILES = 3000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MiB cap for in-memory ZIP packaging

const SENSITIVE_EXACT_NAMES = new Set([
  '.env',
  '.htpasswd',
  'users.json',
  'dvswitch-users.json',
  'remote-control.json',
  'shadow',
  'gshadow',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
]);

const SENSITIVE_NAME_PATTERNS: RegExp[] = [
  /^\.env(?:\..+)?$/i,
  /\.key$/i,
  /^privkey.*\.pem$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^id_(?:rsa|ed25519|ecdsa|dsa)(?:\..+)?$/i,
];

export function isBlockedSensitiveFileName(fileName: string): boolean {
  const base = path.basename(fileName).toLowerCase();
  if (SENSITIVE_EXACT_NAMES.has(base)) return true;
  return SENSITIVE_NAME_PATTERNS.some((re) => re.test(base));
}

function sanitizeDownloadFilename(name: string, fallback = 'download'): string {
  const cleaned = name
    .replace(/[\r\n\x00-\x1f\x7f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);
  return cleaned || fallback;
}

function formatOctalMode(mode: number): string {
  return `0${(mode & 0o777).toString(8).padStart(3, '0')}`;
}

function buildApprovedRootSpecs(options: FileManagerOptions): ApprovedRootSpec[] {
  const specs: ApprovedRootSpec[] = [
    {
      id: 'opt',
      label: '/opt',
      description: 'DVSwitch binaries, Analog_Bridge, MMDVM_Bridge, gateways & reflectors',
      path: '/opt',
    },
    {
      id: 'asterisk',
      label: '/etc/asterisk',
      description: 'AllStarLink 3 / Asterisk configuration (rpt.conf, rpt.d, iax.conf, simpleusb.conf)',
      path: '/etc/asterisk',
    },
    {
      id: 'var-log',
      label: '/var/log',
      description: 'System, MMDVM, DVSwitch & Asterisk runtime log files',
      path: '/var/log',
    },
    {
      id: 'mmdvm-lib',
      label: '/var/lib/mmdvm',
      description: 'DMR IDs and YSF / P25 / NXDN reflector host tables',
      path: '/var/lib/mmdvm',
    },
    {
      id: 'allmon3',
      label: '/etc/allmon3',
      description: 'Allmon3 dashboard configuration files',
      path: '/etc/allmon3',
    },
    {
      id: 'caddy',
      label: '/etc/caddy',
      description: 'Caddy reverse-proxy Caddyfile & sites-available / sites-enabled configurations',
      path: '/etc/caddy',
    },
    {
      id: 'var-www',
      label: '/var/www',
      description: 'Caddy hosted public website root directories (Static & PHP sites)',
      path: '/var/www',
    },
  ];

  // In non-live workbench/preview mode, also expose staged configs and local mock Caddy/WWW roots
  if (!options.isLiveMode()) {
    const mockWwwPath = path.resolve(options.rootDir, 'mock-www');
    if (fs.existsSync(mockWwwPath)) {
      specs.push({
        id: 'mock-www',
        label: 'Public Websites (mock-www)',
        description: 'Preview/mock web root folders for Caddy public websites',
        path: mockWwwPath,
      });
    }
    const mockCaddyPath = path.resolve(options.rootDir, 'mock-caddy');
    if (fs.existsSync(mockCaddyPath)) {
      specs.push({
        id: 'mock-caddy',
        label: 'Caddy Configs (mock-caddy)',
        description: 'Preview/mock Caddyfile, sites-available, and sites-enabled',
        path: mockCaddyPath,
      });
    }
    const stagedPath = path.resolve(options.deployedConfigDir);
    if (fs.existsSync(stagedPath)) {
      specs.push({
        id: 'staged-configs',
        label: 'Staged Configs',
        description: 'Workbench staged DVSwitch & AllStarLink configuration files',
        path: stagedPath,
      });
    }
  }

  return specs;
}

function inspectApprovedRoots(options: FileManagerOptions): ApprovedRootInfo[] {
  return buildApprovedRootSpecs(options).map((spec) => {
    const normalized = path.resolve(spec.path);
    let exists = false;
    let readable = false;
    try {
      const st = fs.statSync(normalized);
      exists = st.isDirectory();
      if (exists) {
        fs.accessSync(normalized, fs.constants.R_OK);
        readable = true;
      }
    } catch {
      exists = false;
      readable = false;
    }
    return {
      ...spec,
      path: normalized,
      exists,
      readable,
    };
  });
}

function isInsideDirectory(candidatePath: string, rootPath: string): boolean {
  const normalizedCandidate = path.resolve(candidatePath);
  const normalizedRoot = path.resolve(rootPath);
  if (normalizedCandidate === normalizedRoot) return true;
  const prefix = normalizedRoot.endsWith(path.sep) ? normalizedRoot : normalizedRoot + path.sep;
  return normalizedCandidate.startsWith(prefix);
}

interface ResolvedPathSuccess {
  ok: true;
  logicalPath: string;
  realPath: string;
  root: ApprovedRootInfo;
  stat: fs.Stats;
}

interface ResolvedPathFailure {
  ok: false;
  status: number;
  error: string;
}

type ResolvedPathResult = ResolvedPathSuccess | ResolvedPathFailure;

function resolveApprovedPath(
  rawInput: unknown,
  options: FileManagerOptions,
  expect?: 'directory' | 'file'
): ResolvedPathResult {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    return { ok: false, status: 400, error: 'A valid absolute path is required.' };
  }
  const trimmed = rawInput.trim();
  if (trimmed.length > 1024 || trimmed.includes('\0')) {
    return { ok: false, status: 400, error: 'Invalid path parameter.' };
  }
  if (!path.isAbsolute(trimmed)) {
    return { ok: false, status: 400, error: 'Path must be absolute.' };
  }

  const logicalPath = path.resolve(trimmed);
  const roots = inspectApprovedRoots(options);
  const matchedRoot = roots.find((r) => isInsideDirectory(logicalPath, r.path));
  if (!matchedRoot) {
    return {
      ok: false,
      status: 403,
      error: 'Access denied: path is outside approved server directories.',
    };
  }

  let stat: fs.Stats;
  let realPath: string;
  try {
    if (!fs.existsSync(logicalPath)) {
      return { ok: false, status: 404, error: 'Requested path does not exist on this server.' };
    }
    realPath = fs.realpathSync(logicalPath);
    stat = fs.statSync(realPath);
  } catch {
    return { ok: false, status: 403, error: 'Unable to read requested path (permission denied or unavailable).' };
  }

  // Re-verify canonicalized realpath remains strictly inside an approved root (blocks symlink escapes)
  const canonicalRoots: string[] = [];
  for (const r of roots) {
    if (!r.exists) continue;
    try {
      canonicalRoots.push(fs.realpathSync(r.path));
    } catch {
      canonicalRoots.push(r.path);
    }
  }
  const realInsideApproved = canonicalRoots.some((canonRoot) => isInsideDirectory(realPath, canonRoot));
  if (!realInsideApproved) {
    return {
      ok: false,
      status: 403,
      error: 'Access denied: symlink target escapes approved server directories.',
    };
  }

  if (expect === 'directory' && !stat.isDirectory()) {
    return { ok: false, status: 400, error: 'Requested path is not a directory.' };
  }
  if (expect === 'file' && !stat.isFile()) {
    return { ok: false, status: 400, error: 'Requested path is not a downloadable regular file.' };
  }

  return {
    ok: true,
    logicalPath,
    realPath,
    root: matchedRoot,
    stat,
  };
}

function buildBreadcrumbs(root: ApprovedRootInfo, currentPath: string): FileBrowserBreadcrumb[] {
  const crumbs: FileBrowserBreadcrumb[] = [
    { label: root.label, path: root.path },
  ];
  const rel = path.relative(root.path, currentPath);
  if (!rel || rel === '.') return crumbs;

  const segments = rel.split(path.sep).filter(Boolean);
  let acc = root.path;
  for (const seg of segments) {
    acc = path.join(acc, seg);
    crumbs.push({ label: seg, path: acc });
  }
  return crumbs;
}

// ---------------------------------------------------------------------------
// Zero-dependency standards-compliant ZIP builder (PKZIP 2.0 + UTF-8 flags)
// ---------------------------------------------------------------------------
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

interface ZipEntryInput {
  zipPath: string;
  isDirectory: boolean;
  data: Buffer;
  mtime: Date;
}

function buildZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.zipPath, 'utf8');
    const { dosTime, dosDate } = toDosDateTime(entry.mtime);
    const uncompressedSize = entry.data.length;
    const crc = entry.isDirectory ? 0 : computeCrc32(entry.data);
    let method = 0; // store
    let compressedData = entry.data;
    if (!entry.isDirectory && uncompressedSize > 0) {
      const deflated = zlib.deflateRawSync(entry.data, { level: 6 });
      if (deflated.length < uncompressedSize) {
        method = 8; // deflate
        compressedData = deflated;
      }
    }
    const compressedSize = compressedData.length;
    const flags = 0x0800; // UTF-8 filename flag

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedSize, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressedData);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedSize, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(entry.isDirectory ? 0x10 : 0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}

function collectDirectoryEntriesForZip(
  rootDirRealPath: string,
  topFolderName: string
): { ok: true; entries: ZipEntryInput[]; skippedCount: number } | { ok: false; status: number; error: string } {
  const entries: ZipEntryInput[] = [];
  let totalBytes = 0;
  let skippedCount = 0;

  const safeTopName = sanitizeDownloadFilename(topFolderName, 'folder');
  const rootStat = fs.statSync(rootDirRealPath);
  entries.push({
    zipPath: `${safeTopName}/`,
    isDirectory: true,
    data: Buffer.alloc(0),
    mtime: rootStat.mtime,
  });

  const walk = (dirPath: string, relPrefix: string): { ok: true } | { ok: false; status: number; error: string } => {
    let dirItems: fs.Dirent[];
    try {
      dirItems = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      skippedCount += 1;
      return { ok: true };
    }

    for (const item of dirItems) {
      if (item.isSymbolicLink()) {
        // Never follow symlinks when building ZIP archives
        skippedCount += 1;
        continue;
      }
      if (isBlockedSensitiveFileName(item.name)) {
        skippedCount += 1;
        continue;
      }

      const fullPath = path.join(dirPath, item.name);
      if (!isInsideDirectory(fullPath, rootDirRealPath)) {
        skippedCount += 1;
        continue;
      }

      const relPath = relPrefix ? `${relPrefix}/${item.name}` : item.name;
      const zipEntryPath = `${safeTopName}/${relPath}`;

      if (item.isDirectory()) {
        if (entries.length >= MAX_ZIP_FILES) {
          return {
            ok: false,
            status: 413,
            error: `Folder exceeds the ${MAX_ZIP_FILES}-item limit for ZIP packaging. Use .tar.gz streaming download instead.`,
          };
        }
        try {
          const st = fs.lstatSync(fullPath);
          entries.push({
            zipPath: `${zipEntryPath}/`,
            isDirectory: true,
            data: Buffer.alloc(0),
            mtime: st.mtime,
          });
        } catch {
          skippedCount += 1;
          continue;
        }
        const subResult = walk(fullPath, relPath);
        if (!subResult.ok) return subResult;
      } else if (item.isFile()) {
        if (entries.length >= MAX_ZIP_FILES) {
          return {
            ok: false,
            status: 413,
            error: `Folder exceeds the ${MAX_ZIP_FILES}-item limit for ZIP packaging. Use .tar.gz streaming download instead.`,
          };
        }
        try {
          const st = fs.lstatSync(fullPath);
          if (totalBytes + st.size > MAX_ZIP_UNCOMPRESSED_BYTES) {
            return {
              ok: false,
              status: 413,
              error: `Folder exceeds the ${Math.round(MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024))} MB ZIP packaging limit. Download as .tar.gz instead for streaming support.`,
            };
          }
          const data = fs.readFileSync(fullPath);
          totalBytes += data.length;
          entries.push({
            zipPath: zipEntryPath,
            isDirectory: false,
            data,
            mtime: st.mtime,
          });
        } catch {
          skippedCount += 1;
        }
      }
    }

    return { ok: true };
  };

  const walked = walk(rootDirRealPath, '');
  if (!walked.ok) return walked;
  return { ok: true, entries, skippedCount };
}

export function registerFileManagerRoutes(
  app: express.Express,
  options: FileManagerOptions
): void {
  // 1. List approved server root directories
  app.get('/api/files/roots', (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const roots = inspectApprovedRoots(options);
    const firstAvailable = roots.find((r) => r.exists && r.readable) ?? roots[0] ?? null;
    res.json({
      roots,
      defaultPath: firstAvailable ? firstAvailable.path : '/opt',
      isLiveMode: options.isLiveMode(),
    });
  });

  // 2. Browse a directory inside an approved root
  app.get('/api/files/list', (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = resolveApprovedPath(rawPath, options, 'directory');
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const roots = inspectApprovedRoots(options);
    const canonicalRoots = roots
      .filter((r) => r.exists)
      .map((r) => {
        try {
          return fs.realpathSync(r.path);
        } catch {
          return r.path;
        }
      });

    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(resolved.realPath, { withFileTypes: true });
    } catch {
      res.status(403).json({ error: 'Permission denied reading directory contents.' });
      return;
    }

    const mapped: FileBrowserEntry[] = [];
    for (const dirent of dirents) {
      const childLogical = path.join(resolved.logicalPath, dirent.name);
      const childRealCandidate = path.join(resolved.realPath, dirent.name);
      const isSymlink = dirent.isSymbolicLink();

      let entryType: 'directory' | 'file' | null = null;
      let size: number | null = null;
      let modifiedAt = new Date(0).toISOString();
      let permissions = '0000';
      let restricted = false;
      let restrictedReason: string | undefined;

      try {
        if (isSymlink) {
          const targetReal = fs.realpathSync(childRealCandidate);
          const staysApproved = canonicalRoots.some((cr) => isInsideDirectory(targetReal, cr));
          const targetStat = fs.statSync(targetReal);
          entryType = targetStat.isDirectory() ? 'directory' : targetStat.isFile() ? 'file' : null;
          size = targetStat.isFile() ? targetStat.size : null;
          modifiedAt = targetStat.mtime.toISOString();
          permissions = formatOctalMode(targetStat.mode);
          if (!staysApproved) {
            restricted = true;
            restrictedReason = 'Symlink target is outside approved directories';
          }
        } else {
          const st = fs.lstatSync(childRealCandidate);
          if (st.isDirectory()) {
            entryType = 'directory';
          } else if (st.isFile()) {
            entryType = 'file';
            size = st.size;
          }
          modifiedAt = st.mtime.toISOString();
          permissions = formatOctalMode(st.mode);
        }
      } catch {
        // Broken symlink or unreadable entry
        entryType = dirent.isDirectory() ? 'directory' : 'file';
        restricted = true;
        restrictedReason = 'Unreadable or broken link';
      }

      if (!entryType) continue;

      if (entryType === 'file' && isBlockedSensitiveFileName(dirent.name)) {
        restricted = true;
        restrictedReason = 'Protected credential or private key file';
      }

      mapped.push({
        name: dirent.name,
        path: childLogical,
        type: entryType,
        isSymlink,
        size,
        modifiedAt,
        permissions,
        restricted,
        ...(restrictedReason ? { restrictedReason } : {}),
      });
    }

    mapped.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    const totalCount = mapped.length;
    const truncated = totalCount > MAX_LIST_ENTRIES;
    const entries = truncated ? mapped.slice(0, MAX_LIST_ENTRIES) : mapped;

    const parentPath =
      resolved.logicalPath === resolved.root.path
        ? null
        : path.dirname(resolved.logicalPath);

    const payload: FileListResponse = {
      root: resolved.root,
      currentPath: resolved.logicalPath,
      parentPath:
        parentPath && isInsideDirectory(parentPath, resolved.root.path) ? parentPath : null,
      breadcrumbs: buildBreadcrumbs(resolved.root, resolved.logicalPath),
      entries,
      totalCount,
      truncated,
    };

    res.json(payload);
  });

  // 3. Download a single regular file
  app.get('/api/files/download', (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = resolveApprovedPath(rawPath, options, 'file');
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const baseName = path.basename(resolved.realPath);
    if (isBlockedSensitiveFileName(baseName)) {
      res.status(403).json({ error: 'Access denied: protected credential and private key files cannot be downloaded.' });
      return;
    }

    const safeFileName = sanitizeDownloadFilename(baseName, 'file');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(resolved.stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const stream = fs.createReadStream(resolved.realPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to read file stream.' });
      } else {
        res.destroy();
      }
    });
    req.on('close', () => {
      stream.destroy();
    });
    stream.pipe(res);

    options.appendConsoleLog?.(
      'dvswitch-webgui.service',
      'INFO',
      `File Manager downloaded file ${resolved.logicalPath} (${resolved.stat.size} bytes)`
    );
  });

  // 4. Download an entire folder packaged as .zip or streamed as .tar.gz
  app.get('/api/files/download-folder', (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const formatRaw = typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : 'zip';
    const format: 'zip' | 'tar.gz' = formatRaw === 'tar.gz' || formatRaw === 'tgz' ? 'tar.gz' : 'zip';

    const resolved = resolveApprovedPath(rawPath, options, 'directory');
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const folderBaseName = path.basename(resolved.realPath) || resolved.root.id || 'folder';
    const safeArchiveStem = sanitizeDownloadFilename(folderBaseName, 'folder');

    if (format === 'zip') {
      const collected = collectDirectoryEntriesForZip(resolved.realPath, safeArchiveStem);
      if (!collected.ok) {
        res.status(collected.status).json({ error: collected.error });
        return;
      }
      const zipBuffer = buildZipBuffer(collected.entries);
      const downloadName = `${safeArchiveStem}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuffer);

      options.appendConsoleLog?.(
        'dvswitch-webgui.service',
        'INFO',
        `File Manager downloaded folder ${resolved.logicalPath} as ${downloadName} (${collected.entries.length} entries, ${zipBuffer.length} bytes)`
      );
      return;
    }

    // Streaming .tar.gz archive via tar (shell: false, no symlink dereferencing, sensitive files excluded)
    const parentDir = path.dirname(resolved.realPath);
    const targetName = path.basename(resolved.realPath);
    if (!targetName || targetName === '.' || targetName === '..') {
      res.status(400).json({ error: 'Cannot archive root directory directly.' });
      return;
    }

    const downloadName = `${safeArchiveStem}.tar.gz`;
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const tarArgs = [
      '--no-dereference',
      '--warning=no-file-changed',
      '--exclude=*.key',
      '--exclude=privkey*.pem',
      '--exclude=.env',
      '--exclude=.env.*',
      '--exclude=users.json',
      '--exclude=dvswitch-users.json',
      '--exclude=remote-control.json',
      '--exclude=*.p12',
      '--exclude=*.pfx',
      '--exclude=id_rsa*',
      '--exclude=id_ed25519*',
      '--exclude=id_ecdsa*',
      '--exclude=.htpasswd',
      '-czf',
      '-',
      '-C',
      parentDir,
      '--',
      targetName,
    ];

    const tarProc = spawn('tar', tarArgs, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrText = '';
    tarProc.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 1024) {
        stderrText += chunk.toString('utf8');
      }
    });

    tarProc.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Unable to invoke tar archive utility on this server.' });
      } else {
        res.destroy();
      }
    });

    tarProc.on('close', (code) => {
      // tar exit code 1 can mean a file changed during read (e.g. active log); only log unexpected failures
      if (code && code !== 0 && code !== 1) {
        options.appendConsoleLog?.(
          'dvswitch-webgui.service',
          'WARN',
          `File Manager tar.gz archive for ${resolved.logicalPath} exited with code ${code}: ${stderrText.trim()}`
        );
      }
    });

    req.on('close', () => {
      if (!tarProc.killed) {
        tarProc.kill('SIGTERM');
      }
    });

    tarProc.stdout.pipe(res);

    options.appendConsoleLog?.(
      'dvswitch-webgui.service',
      'INFO',
      `File Manager streaming folder ${resolved.logicalPath} as ${downloadName}`
    );
  });
}
