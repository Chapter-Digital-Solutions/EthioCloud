import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { BadRequestException } from '@nestjs/common';
import { ArchiveService } from './archive.service';

interface TestZipEntry {
  name: string;
  content: Buffer;
  method?: 0 | 8;
  flags?: number;
  externalAttributes?: number;
}

function crc32TableVal(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildTestZip(entries: TestZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const method = e.method ?? 8;
    const flags = (e.flags ?? 0) | 0x0800; // UTF-8
    const crc = crc32TableVal(e.content);
    const compressed =
      method === 8 ? zlib.deflateRawSync(e.content) : e.content;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(e.content.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const localRecord = Buffer.concat([lfh, nameBuf, compressed]);
    localParts.push(localRecord);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(0x031e, 4); // Unix creator
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(e.content.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((e.externalAttributes ?? 0o100644 << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(Buffer.concat([cdh, nameBuf]));
    offset += localRecord.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('ArchiveService Security & Extraction', () => {
  let service: ArchiveService;
  let tempRoot: string;

  beforeEach(() => {
    service = new ArchiveService();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-archive-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    service.deleteProjectArchives('unit-test-proj');
  });

  it('validates, unwraps single top-level directory, and extracts ZIP cleanly', () => {
    const zip = buildTestZip([
      {
        name: 'my-app-main/package.json',
        content: Buffer.from(
          '{"name":"demo","scripts":{"start":"node index.js"}}',
        ),
      },
      {
        name: 'my-app-main/index.js',
        content: Buffer.from('console.log("hello");'),
      },
    ]);

    const dest = path.join(tempRoot, 'out');
    const result = service.validateAndExtractBuffer(zip, dest);
    expect(result.fileCount).toBe(2);
    expect(fs.existsSync(path.join(dest, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(dest, 'index.js'))).toBe(true);
  });

  it('rejects non-ZIP file types, MIME types, and invalid magic bytes', () => {
    expect(() =>
      service.validateUploadedZipMetadata({
        originalname: 'app.tar.gz',
        mimetype: 'application/gzip',
        buffer: Buffer.from('not-a-zip'),
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      service.validateUploadedZipMetadata({
        originalname: 'fake.zip',
        mimetype: 'application/zip',
        buffer: Buffer.from('plain text payload not starting with PK'),
      }),
    ).toThrow(BadRequestException);
  });

  it('blocks Zip Slip path traversal and absolute paths', () => {
    const traversalZip = buildTestZip([
      { name: '../../etc/cron.d/pwn', content: Buffer.from('malicious') },
    ]);
    expect(() => service.parseZipCentralDirectory(traversalZip)).toThrow(
      BadRequestException,
    );

    const absZip = buildTestZip([
      { name: '/etc/passwd', content: Buffer.from('root:x:0:0') },
    ]);
    expect(() => service.parseZipCentralDirectory(absZip)).toThrow(
      BadRequestException,
    );
  });

  it('blocks POSIX symlinks inside ZIP archives', () => {
    const symlinkZip = buildTestZip([
      {
        name: 'secret-link',
        content: Buffer.from('/etc/shadow'),
        externalAttributes: 0o120777 << 16,
      },
    ]);
    expect(() => service.parseZipCentralDirectory(symlinkZip)).toThrow(
      BadRequestException,
    );
  });

  it('blocks encrypted ZIP entries', () => {
    const encryptedZip = buildTestZip([
      { name: 'app.js', content: Buffer.from('test'), flags: 0x0001 },
    ]);
    expect(() => service.parseZipCentralDirectory(encryptedZip)).toThrow(
      BadRequestException,
    );
  });

  it('persists validated archive and re-extracts on future deploys', () => {
    const zip = buildTestZip([
      { name: 'go.mod', content: Buffer.from('module demo\n\ngo 1.23\n') },
      {
        name: 'main.go',
        content: Buffer.from('package main\nfunc main() {}\n'),
      },
    ]);

    const saved = service.saveValidatedArchive('unit-test-proj', {
      originalname: 'go-service.zip',
      mimetype: 'application/zip',
      size: zip.length,
      buffer: zip,
    });
    expect(saved.archiveKey).toMatch(/^unit-test-proj\/.*\.zip$/);

    const extractDest = path.join(tempRoot, 'redeploy');
    const extracted = service.extractSavedArchive(
      saved.archiveKey,
      extractDest,
    );
    expect(extracted.fileCount).toBe(2);
    expect(fs.existsSync(path.join(extractDest, 'go.mod'))).toBe(true);
  });
});

describe('ArchiveService duplicate-entry hardening', () => {
  it('rejects duplicate entries that would overwrite validated files', () => {
    const service = new ArchiveService();
    const zip = buildTestZip([
      { name: 'index.js', content: Buffer.from('console.log(1)') },
      { name: 'INDEX.JS', content: Buffer.from('console.log(2)') },
    ]);
    expect(() => service.parseZipCentralDirectory(zip)).toThrow(/duplicate/i);
  });
});
