import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

export const MAX_ARCHIVE_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_ARCHIVE_ENTRY_BYTES = 100 * 1024 * 1024; // 100 MB per file
export const MAX_ARCHIVE_ENTRIES = 10_000;
const MAX_ZIP_BOMB_RATIO = 200;

interface ZipEntry {
  fileName: string;
  compressionMethod: number;
  flags: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  externalAttributes: number;
  localHeaderOffset: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  const nativeCrc32 = (zlib as unknown as { crc32?: (data: Buffer) => number })
    .crc32;
  if (typeof nativeCrc32 === 'function') {
    return nativeCrc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

@Injectable()
export class ArchiveService {
  private readonly logger = new Logger(ArchiveService.name);
  private readonly archivesRoot: string;

  constructor() {
    const rootDir =
      fs.existsSync(path.resolve(process.cwd(), 'package.json')) &&
      (fs
        .readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
        .includes('"semay"') ||
        fs
          .readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
          .includes('"workspaces"'))
        ? process.cwd()
        : path.resolve(__dirname, '../../..');

    this.archivesRoot = path.resolve(rootDir, 'builds', 'archives');
    if (!fs.existsSync(this.archivesRoot)) {
      fs.mkdirSync(this.archivesRoot, { recursive: true });
    }
  }

  getArchivesRoot(): string {
    return this.archivesRoot;
  }

  validateUploadedZipMetadata(
    file:
      | {
          originalname?: string;
          mimetype?: string;
          size?: number;
          buffer?: Buffer;
        }
      | undefined
      | null,
  ): Buffer {
    if (!file || !file.buffer || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException('A ZIP archive file is required.');
    }

    const originalName = (file.originalname || '').trim().toLowerCase();
    if (originalName && !originalName.endsWith('.zip')) {
      throw new BadRequestException(
        'Only .zip archive files are supported for archive deployment.',
      );
    }

    const allowedMimes = new Set([
      '',
      'application/zip',
      'application/x-zip-compressed',
      'application/x-zip',
      'multipart/x-zip',
      'application/octet-stream',
    ]);
    const mime = (file.mimetype || '').trim().toLowerCase();
    if (!allowedMimes.has(mime)) {
      throw new BadRequestException(
        `Unsupported archive MIME type '${file.mimetype}'. Upload a .zip file.`,
      );
    }

    const buf = file.buffer;
    if (buf.length === 0) {
      throw new BadRequestException('Uploaded ZIP archive is empty.');
    }
    if (buf.length > MAX_ARCHIVE_UPLOAD_BYTES) {
      throw new BadRequestException(
        `ZIP archive exceeds the ${Math.round(MAX_ARCHIVE_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`,
      );
    }

    if (
      buf.length < 22 ||
      buf[0] !== 0x50 ||
      buf[1] !== 0x4b ||
      ![0x03, 0x05, 0x07].includes(buf[2]) ||
      ![0x04, 0x06, 0x08].includes(buf[3])
    ) {
      throw new BadRequestException(
        'Invalid ZIP file signature. Please upload a valid standard .zip archive.',
      );
    }

    return buf;
  }

  private sanitizeEntryPath(rawName: string): string | null {
    if (!rawName || rawName.includes('\0')) {
      throw new BadRequestException(
        'ZIP archive contains an invalid entry name.',
      );
    }

    const normalized = rawName.replace(/\\/g, '/').trim();
    if (!normalized) return null;

    // Ignore macOS resource forks cleanly
    if (
      normalized === '__MACOSX' ||
      normalized.startsWith('__MACOSX/') ||
      normalized.endsWith('/.DS_Store') ||
      normalized === '.DS_Store'
    ) {
      return null;
    }

    if (
      normalized.startsWith('/') ||
      /^[a-zA-Z]:/.test(normalized) ||
      normalized.startsWith('//')
    ) {
      throw new BadRequestException(
        `Unsafe absolute path '${rawName}' detected in ZIP archive.`,
      );
    }

    const segments = normalized
      .split('/')
      .filter((s) => s.length > 0 && s !== '.');
    if (segments.length === 0) return null;
    if (segments.some((s) => s === '..')) {
      throw new BadRequestException(
        `Path traversal attempt '${rawName}' rejected in ZIP archive.`,
      );
    }

    // Strip embedded .git directory to keep build context clean and small
    if (segments[0] === '.git') {
      return null;
    }

    const isDir = normalized.endsWith('/');
    return isDir ? `${segments.join('/')}/` : segments.join('/');
  }

  parseZipCentralDirectory(buf: Buffer): ZipEntry[] {
    // Locate End of Central Directory (EOCD: 0x06054b50) within last 64KB + 22 bytes
    const minSearch = Math.max(0, buf.length - 65_557);
    let eocdOffset = -1;
    for (let i = buf.length - 22; i >= minSearch; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        const commentLen = buf.readUInt16LE(i + 20);
        if (i + 22 + commentLen === buf.length) {
          eocdOffset = i;
          break;
        }
      }
    }

    if (eocdOffset < 0) {
      throw new BadRequestException(
        'Corrupt ZIP archive: missing End of Central Directory record.',
      );
    }

    const diskNum = buf.readUInt16LE(eocdOffset + 4);
    const cdDiskNum = buf.readUInt16LE(eocdOffset + 6);
    if (diskNum !== 0 || cdDiskNum !== 0) {
      throw new BadRequestException(
        'Multi-disk split ZIP archives are not supported.',
      );
    }

    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);

    if (
      totalEntries === 0xffff ||
      cdSize === 0xffffffff ||
      cdOffset === 0xffffffff
    ) {
      throw new BadRequestException(
        'ZIP64 archives larger than 4 GB are not supported.',
      );
    }

    if (totalEntries > MAX_ARCHIVE_ENTRIES) {
      throw new BadRequestException(
        `ZIP archive exceeds maximum allowed entry count (${MAX_ARCHIVE_ENTRIES}).`,
      );
    }

    if (cdOffset + cdSize > eocdOffset) {
      throw new BadRequestException('Corrupt ZIP central directory bounds.');
    }

    const entries: ZipEntry[] = [];
    const seenNames = new Set<string>();
    let offset = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
      if (offset + 46 > eocdOffset || buf.readUInt32LE(offset) !== 0x02014b50) {
        throw new BadRequestException('Corrupt ZIP central directory entry.');
      }

      const flags = buf.readUInt16LE(offset + 8);
      const compressionMethod = buf.readUInt16LE(offset + 10);
      const crc32 = buf.readUInt32LE(offset + 16);
      const compressedSize = buf.readUInt32LE(offset + 20);
      const uncompressedSize = buf.readUInt32LE(offset + 24);
      const fileNameLen = buf.readUInt16LE(offset + 28);
      const extraLen = buf.readUInt16LE(offset + 30);
      const commentLen = buf.readUInt16LE(offset + 32);
      const externalAttributes = buf.readUInt32LE(offset + 38);
      const localHeaderOffset = buf.readUInt32LE(offset + 42);

      const headerEnd = offset + 46 + fileNameLen + extraLen + commentLen;
      if (headerEnd > eocdOffset) {
        throw new BadRequestException('Truncated ZIP central directory entry.');
      }

      const encoding = flags & 0x0800 ? 'utf8' : 'latin1';
      const rawName = buf.toString(
        encoding,
        offset + 46,
        offset + 46 + fileNameLen,
      );

      // Reject encrypted files
      if (flags & 0x0001) {
        throw new BadRequestException(
          `Encrypted ZIP entry '${rawName}' is not supported.`,
        );
      }

      // Reject POSIX symlinks or special devices (FIFO, sockets, char/block devices)
      const unixMode = (externalAttributes >>> 16) & 0o170000;
      if (unixMode === 0o120000) {
        throw new BadRequestException(
          `Symbolic link '${rawName}' is not permitted inside uploaded archives.`,
        );
      }
      if (unixMode !== 0 && unixMode !== 0o100000 && unixMode !== 0o040000) {
        throw new BadRequestException(
          `Unsupported special file type in ZIP entry '${rawName}'.`,
        );
      }

      if (compressionMethod !== 0 && compressionMethod !== 8) {
        throw new BadRequestException(
          `Unsupported ZIP compression method (${compressionMethod}) on '${rawName}'. Use standard Store or Deflate ZIP.`,
        );
      }

      const sanitized = this.sanitizeEntryPath(rawName);
      if (sanitized) {
        // Duplicate entries (incl. case variants that collide on
        // case-insensitive filesystems) let a later entry silently
        // overwrite an earlier validated one.
        const dupKey = sanitized.toLowerCase();
        if (seenNames.has(dupKey)) {
          throw new BadRequestException(
            `ZIP archive contains duplicate entry '${sanitized}'.`,
          );
        }
        seenNames.add(dupKey);
        if (uncompressedSize > MAX_ARCHIVE_ENTRY_BYTES) {
          throw new BadRequestException(
            `Archive entry '${sanitized}' exceeds ${Math.round(MAX_ARCHIVE_ENTRY_BYTES / (1024 * 1024))} MB limit.`,
          );
        }
        if (
          compressedSize > 0 &&
          uncompressedSize > 10 * 1024 * 1024 &&
          uncompressedSize / compressedSize > MAX_ZIP_BOMB_RATIO
        ) {
          throw new BadRequestException(
            `Suspicious compression ratio detected on '${sanitized}' (possible zip bomb).`,
          );
        }

        entries.push({
          fileName: sanitized,
          compressionMethod,
          flags,
          crc32,
          compressedSize,
          uncompressedSize,
          externalAttributes,
          localHeaderOffset,
        });
      }

      offset = headerEnd;
    }

    return entries;
  }

  private detectCommonWrapperPrefix(entries: ZipEntry[]): string | null {
    const fileEntries = entries.filter((e) => !e.fileName.endsWith('/'));
    if (fileEntries.length === 0) return null;

    const topLevels = new Set<string>();
    for (const entry of fileEntries) {
      const parts = entry.fileName.split('/');
      if (parts.length < 2) {
        // Has at least one root-level file -> do not strip wrapper
        return null;
      }
      topLevels.add(parts[0]);
      if (topLevels.size > 1) return null;
    }

    const [singleFolder] = Array.from(topLevels);
    return singleFolder ? `${singleFolder}/` : null;
  }

  private decompressEntry(buf: Buffer, entry: ZipEntry): Buffer {
    const lh = entry.localHeaderOffset;
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
      throw new BadRequestException(
        `Corrupt local file header for '${entry.fileName}'.`,
      );
    }

    const nameLen = buf.readUInt16LE(lh + 26);
    const extraLen = buf.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > buf.length) {
      throw new BadRequestException(
        `Truncated archive payload for '${entry.fileName}'.`,
      );
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let output: Buffer;

    if (entry.compressionMethod === 0) {
      output = Buffer.from(compressedSlice);
    } else {
      try {
        output = zlib.inflateRawSync(compressedSlice, {
          maxOutputLength: MAX_ARCHIVE_ENTRY_BYTES,
        });
      } catch (err: any) {
        throw new BadRequestException(
          `Failed to decompress '${entry.fileName}': ${err?.message || 'corrupt deflate stream'}`,
        );
      }
    }

    if (output.length !== entry.uncompressedSize) {
      throw new BadRequestException(
        `Size mismatch on '${entry.fileName}': expected ${entry.uncompressedSize} bytes, got ${output.length}.`,
      );
    }

    const actualCrc = computeCrc32(output);
    if (actualCrc !== entry.crc32) {
      throw new BadRequestException(
        `CRC32 checksum mismatch on '${entry.fileName}'. Archive may be corrupted.`,
      );
    }

    return output;
  }

  validateAndExtractBuffer(
    rawBuffer: Buffer,
    destDir: string,
    onLog?: (msg: string) => void,
  ): { fileCount: number; totalBytes: number } {
    const entries = this.parseZipCentralDirectory(rawBuffer);
    if (entries.filter((e) => !e.fileName.endsWith('/')).length === 0) {
      throw new BadRequestException(
        'ZIP archive contains no deployable source files.',
      );
    }

    const wrapperPrefix = this.detectCommonWrapperPrefix(entries);
    if (wrapperPrefix && onLog) {
      onLog(
        `[ARCHIVE] Detected top-level folder '${wrapperPrefix.slice(0, -1)}'; unwrapping into workspace root.`,
      );
    }

    // Reject on declared sizes before decompressing anything.
    let declaredTotal = 0;
    for (const entry of entries) {
      declaredTotal += entry.uncompressedSize;
      if (declaredTotal > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
        throw new BadRequestException(
          `Extracted archive exceeds the ${Math.round(MAX_ARCHIVE_UNCOMPRESSED_BYTES / (1024 * 1024))} MB workspace limit.`,
        );
      }
    }

    const resolvedRoot = path.resolve(destDir);
    fs.mkdirSync(resolvedRoot, { recursive: true });

    let totalBytes = 0;
    let fileCount = 0;
    const createdFiles: string[] = [];
    try {

    for (const entry of entries) {
      let relPath = entry.fileName;
      if (wrapperPrefix && relPath.startsWith(wrapperPrefix)) {
        relPath = relPath.slice(wrapperPrefix.length);
        if (!relPath) continue;
      }

      const isDir = relPath.endsWith('/');
      const cleanRel = isDir ? relPath.slice(0, -1) : relPath;
      if (!cleanRel) continue;

      const targetPath = path.resolve(resolvedRoot, cleanRel);
      if (
        targetPath !== resolvedRoot &&
        !targetPath.startsWith(`${resolvedRoot}${path.sep}`)
      ) {
        throw new BadRequestException(
          `Blocked unsafe extraction path '${entry.fileName}'.`,
        );
      }

      if (isDir) {
        fs.mkdirSync(targetPath, { recursive: true });
        continue;
      }

      const data = this.decompressEntry(rawBuffer, entry);
      totalBytes += data.length;
      if (totalBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
        throw new BadRequestException(
          `Extracted archive exceeds the ${Math.round(MAX_ARCHIVE_UNCOMPRESSED_BYTES / (1024 * 1024))} MB workspace limit.`,
        );
      }

      const parentDir = path.dirname(targetPath);
      fs.mkdirSync(parentDir, { recursive: true });
      // Refuse to write through a symlinked parent directory that may
      // pre-exist in the destination.
      let cursor = resolvedRoot;
      for (const segment of path
        .relative(resolvedRoot, parentDir)
        .split(path.sep)
        .filter(Boolean)) {
        cursor = path.join(cursor, segment);
        if (
          fs.existsSync(cursor) &&
          fs.lstatSync(cursor).isSymbolicLink()
        ) {
          throw new BadRequestException(
            `Refusing to extract through symlinked directory '${cleanRel}'.`,
          );
        }
      }

      // Never overwrite or follow symlinks inside destination
      if (fs.existsSync(targetPath)) {
        const stat = fs.lstatSync(targetPath);
        if (stat.isSymbolicLink()) {
          throw new BadRequestException(
            `Refusing to write through symlink at '${cleanRel}'.`,
          );
        }
      }

      fs.writeFileSync(targetPath, data);
      createdFiles.push(targetPath);
      fileCount++;
    }
    } catch (err) {
      // Never leave a half-extracted workspace behind.
      for (const created of createdFiles) {
        try {
          fs.unlinkSync(created);
        } catch {}
      }
      throw err;
    }

    if (onLog) {
      onLog(
        `[ARCHIVE] Safely extracted ${fileCount} files (${(totalBytes / (1024 * 1024)).toFixed(2)} MB).`,
      );
    }

    return { fileCount, totalBytes };
  }

  saveValidatedArchive(
    projectId: string,
    file: {
      originalname?: string;
      mimetype?: string;
      size?: number;
      buffer?: Buffer;
    },
  ): { archiveKey: string; archivePath: string; sizeBytes: number } {
    const buffer = this.validateUploadedZipMetadata(file);
    // Dry-run validate ZIP directory structure & safety before persisting
    const tempEntries = this.parseZipCentralDirectory(buffer);
    if (tempEntries.filter((e) => !e.fileName.endsWith('/')).length === 0) {
      throw new BadRequestException(
        'ZIP archive contains no deployable files.',
      );
    }

    let declaredTotal = 0;
    for (const entry of tempEntries) {
      declaredTotal += entry.uncompressedSize;
      if (declaredTotal > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
        throw new BadRequestException(
          `Uncompressed archive size exceeds ${Math.round(MAX_ARCHIVE_UNCOMPRESSED_BYTES / (1024 * 1024))} MB limit.`,
        );
      }
    }

    const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeProjectId) {
      throw new BadRequestException('Invalid project identifier.');
    }
    const minFreeMb = Number(process.env.SEMAY_MIN_FREE_DISK_MB || 1024);
    try {
      const stats = (fs as any).statfsSync?.(this.archivesRoot);
      if (stats && Number.isFinite(minFreeMb) && minFreeMb > 0) {
        const freeMb = (stats.bavail * stats.bsize) / (1024 * 1024);
        if (freeMb < minFreeMb) {
          throw new BadRequestException(
            'Platform disk is nearly full; archive upload refused. Contact the operator.',
          );
        }
      }
    } catch (err: any) {
      if (/nearly full/.test(err?.message || '')) throw err;
    }
    const projDir = path.resolve(this.archivesRoot, safeProjectId);
    fs.mkdirSync(projDir, { recursive: true });

    const fileId = crypto.randomUUID();
    const archiveKey = `${safeProjectId}/${fileId}.zip`;
    const archivePath = path.resolve(this.archivesRoot, archiveKey);

    fs.writeFileSync(archivePath, buffer, { mode: 0o600 });
    this.logger.log(
      `Persisted validated archive ${archiveKey} (${buffer.length} bytes).`,
    );

    return { archiveKey, archivePath, sizeBytes: buffer.length };
  }

  resolveArchivePath(archiveKey: string): string {
    const normalized = (archiveKey || '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    const resolved = path.resolve(this.archivesRoot, normalized);
    if (!resolved.startsWith(`${this.archivesRoot}${path.sep}`)) {
      throw new BadRequestException('Invalid archive key path.');
    }
    if (!fs.existsSync(resolved)) {
      throw new BadRequestException(
        `Stored deployment archive '${archiveKey}' is missing on disk.`,
      );
    }
    const realRoot = fs.realpathSync(this.archivesRoot);
    const realResolved = fs.realpathSync(resolved);
    if (!realResolved.startsWith(`${realRoot}${path.sep}`)) {
      throw new BadRequestException('Invalid archive key path.');
    }
    return realResolved;
  }

  extractSavedArchive(
    archiveKey: string,
    destDir: string,
    onLog?: (msg: string) => void,
  ): { fileCount: number; totalBytes: number } {
    const archivePath = this.resolveArchivePath(archiveKey);
    const buffer = fs.readFileSync(archivePath);
    return this.validateAndExtractBuffer(buffer, destDir, onLog);
  }

  deleteProjectArchives(projectId: string): void {
    const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeProjectId) return;
    const projDir = path.resolve(this.archivesRoot, safeProjectId);
    if (
      projDir.startsWith(`${this.archivesRoot}${path.sep}`) &&
      fs.existsSync(projDir)
    ) {
      try {
        fs.rmSync(projDir, { recursive: true, force: true });
      } catch (err: any) {
        this.logger.warn(
          `Failed to clean archives for project ${safeProjectId}: ${err?.message || err}`,
        );
      }
    }
  }
}
