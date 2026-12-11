import { deflateRawSync, inflateRawSync } from "node:zlib";

// --- Zero-dependency PKZIP / CRC32 codec for OOXML (.docx) archives ---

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

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface RawZipEntry {
  name: string;
  compressionMethod: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  modTime: number;
  modDate: number;
  compressedData: Buffer;
  uncompressedData: Buffer | null;
}

export function parseZipArchive(buffer: Buffer): RawZipEntry[] {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error("Invalid DOCX archive: buffer is too small.");
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 scanning backward
  const minPos = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let pos = buffer.length - 22; pos >= minPos; pos--) {
    if (buffer.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid DOCX archive: End of Central Directory not found.");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  const entries: RawZipEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid DOCX archive: corrupt Central Directory entry.");
    }

    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const modTime = buffer.readUInt16LE(cursor + 12);
    const modDate = buffer.readUInt16LE(cursor + 14);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const name = buffer.subarray(cursor + 46, cursor + 46 + fileNameLength).toString("utf8");
    cursor += 46 + fileNameLength + extraLength + commentLength;

    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`Invalid DOCX archive: corrupt Local File Header for ${name}.`);
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedData = Buffer.from(buffer.subarray(dataStart, dataStart + compressedSize));

    entries.push({
      name,
      compressionMethod,
      crc,
      compressedSize,
      uncompressedSize,
      modTime,
      modDate,
      compressedData,
      uncompressedData: null,
    });
  }

  return entries;
}

export function inflateZipEntry(entry: RawZipEntry): Buffer {
  if (entry.uncompressedData) return entry.uncompressedData;
  if (entry.compressionMethod === 0) {
    entry.uncompressedData = Buffer.from(entry.compressedData);
  } else if (entry.compressionMethod === 8) {
    entry.uncompressedData = inflateRawSync(entry.compressedData);
  } else {
    throw new Error(
      `Unsupported ZIP compression method ${entry.compressionMethod} for ${entry.name}.`
    );
  }
  return entry.uncompressedData;
}

export function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const rawEntries = parseZipArchive(buffer);
  const map = new Map<string, Buffer>();
  for (const entry of rawEntries) {
    map.set(entry.name, inflateZipEntry(entry));
  }
  return map;
}

export function rebuildZipArchive(
  originalEntries: RawZipEntry[],
  replacements: Map<string, Buffer>
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of originalEntries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const replacedRaw = replacements.get(entry.name);

    let method = entry.compressionMethod;
    let crc = entry.crc;
    let compressedData = entry.compressedData;
    let uncompressedSize = entry.uncompressedSize;

    if (replacedRaw !== undefined) {
      uncompressedSize = replacedRaw.length;
      crc = crc32(replacedRaw);
      if (method === 0) {
        compressedData = replacedRaw;
      } else {
        method = 8;
        compressedData = deflateRawSync(replacedRaw);
      }
    }

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(entry.modTime, 10);
    local.writeUInt16LE(entry.modDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressedData.length, 18);
    local.writeUInt32LE(uncompressedSize, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compressedData);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(entry.modTime, 12);
    central.writeUInt16LE(entry.modDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressedData.length, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + compressedData.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(originalEntries.length, 8);
  eocd.writeUInt16LE(originalEntries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function createZipArchive(
  entries: ReadonlyArray<{ name: string; content: Buffer | string; deflate?: boolean }>
): Buffer {
  const rawEntries: RawZipEntry[] = [];
  const replacements = new Map<string, Buffer>();
  for (const item of entries) {
    const raw = Buffer.isBuffer(item.content)
      ? item.content
      : Buffer.from(item.content, "utf8");
    const method = item.deflate ? 8 : 0;
    const compressedData = item.deflate ? deflateRawSync(raw) : raw;
    rawEntries.push({
      name: item.name,
      compressionMethod: method,
      crc: crc32(raw),
      compressedSize: compressedData.length,
      uncompressedSize: raw.length,
      modTime: 0,
      modDate: 0,
      compressedData,
      uncompressedData: raw,
    });
  }
  return rebuildZipArchive(rawEntries, replacements);
}
