/**
 * IDocxZipAdapter DOCX 容器压缩与解压适配器 (支持纯 Node 测试与 React Native 运行)
 */

// @ts-ignore
import pako from 'pako';

export interface IDocxZipAdapter {
  /**
   * 解压 docx 文件中的全部或关键文件
   */
  readEntries(docxPathOrBytes: string | Uint8Array): Promise<Map<string, Uint8Array>>;

  /**
   * 将修改后的 entries 重新打包为全新 docx 文件
   */
  writeDocx(entries: Map<string, Uint8Array>, destPath?: string): Promise<Uint8Array>;
}

// ---------------------------------------------------------------------------
// 工业级标准纯 JS Deflate / Inflate 引擎 (pako)
// ---------------------------------------------------------------------------

export function inflateRaw(input: Uint8Array, _initialCapacity = 65536): Uint8Array {
  try {
    return new Uint8Array(pako.inflateRaw(input));
  } catch (error) {
    const zlib = tryGetDynamicNodeModule('node:zlib');
    if (zlib && typeof zlib.inflateRawSync === 'function') {
      return new Uint8Array(zlib.inflateRawSync(Buffer.from(input)));
    }
    throw error;
  }
}

function makeCrcTable(): Int32Array {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
}

const CRC_TABLE = makeCrcTable();

export function crc32(buf: Uint8Array): number {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

function tryGetDynamicNodeModule(name: string): any {
  if (typeof process !== 'undefined' && process.versions?.node) {
    const req = typeof require !== 'undefined' ? require : (globalThis as any).require;
    if (typeof req === 'function') {
      try {
        const target = String(name);
        return req(target);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function getDynamicNodeModule(name: string): any {
  const mod = tryGetDynamicNodeModule(name);
  if (mod) return mod;
  throw new Error(`Node module "${name}" is not supported in mobile runtime.`);
}

export function parseZipEntries(buf: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  const dataView = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // 1. 定位 End of Central Directory (EOCD: 0x06054b50)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dataView.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error('无效的 DOCX 文件容器: 未找到 End of Central Directory 标识符');
  }

  const totalEntries = dataView.getUint16(eocdOffset + 10, true);
  const cdOffset = dataView.getUint32(eocdOffset + 16, true);

  // 2. 遍历 Central Directory (0x02014b50)
  let cdPos = cdOffset;
  const textDecoder = new TextDecoder('utf8');

  for (let i = 0; i < totalEntries; i++) {
    if (cdPos + 46 > buf.length) break;
    const sig = dataView.getUint32(cdPos, true);
    if (sig !== 0x02014b50) break;

    const method = dataView.getUint16(cdPos + 10, true);
    const compressedSize = dataView.getUint32(cdPos + 20, true);
    const uncompressedSize = dataView.getUint32(cdPos + 24, true);
    const nameLen = dataView.getUint16(cdPos + 28, true);
    const extraLen = dataView.getUint16(cdPos + 30, true);
    const commentLen = dataView.getUint16(cdPos + 32, true);
    const localHeaderOffset = dataView.getUint32(cdPos + 42, true);

    if (cdPos + 46 + nameLen > buf.length) break;
    const filenameBytes = buf.subarray(cdPos + 46, cdPos + 46 + nameLen);
    let filename = textDecoder.decode(filenameBytes).replace(/\\/g, '/');
    if (filename.includes('../') || filename.startsWith('/')) {
      filename = filename.replace(/\.\.\//g, '').replace(/^\/+/, '');
    }

    // 读取 Local File Header (0x04034b50) 定位数据体
    if (localHeaderOffset + 30 <= buf.length) {
      const localSig = dataView.getUint32(localHeaderOffset, true);
      if (localSig === 0x04034b50) {
        const localNameLen = dataView.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = dataView.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        if (dataStart + compressedSize > buf.length) {
          throw new Error(`DOCX ZIP 条目越界损坏: ${filename}`);
        }
        const compressedData = buf.subarray(dataStart, dataStart + compressedSize);

        let uncompressedData: Uint8Array;
        if (method === 8) {
          uncompressedData = new Uint8Array(pako.inflateRaw(compressedData));
          if (uncompressedSize > 0 && uncompressedData.byteLength === 0) {
            uncompressedData = inflateRaw(compressedData, uncompressedSize);
          }
        } else if (method === 0) {
          uncompressedData = new Uint8Array(compressedData);
        } else {
          throw new Error(`不支持的 ZIP 压缩算法: ${method} (文件: ${filename})`);
        }

        entries.set(filename, uncompressedData);
      }
    }

    cdPos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

export function buildZipBytes(entries: Map<string, Uint8Array>): Uint8Array {
  const zlib = tryGetDynamicNodeModule('node:zlib');
  const textEncoder = new TextEncoder();

  interface EntryMeta {
    name: string;
    nameBytes: Uint8Array;
    data: Uint8Array;
    compressed: Uint8Array;
    method: number;
    crc: number;
    localHeaderOffset: number;
  }

  const metaList: EntryMeta[] = [];
  const localChunks: Uint8Array[] = [];
  let currentOffset = 0;

  for (const [name, rawData] of entries) {
    const nameBytes = textEncoder.encode(name);
    const crcVal = crc32(rawData);

    let method = 0;
    let compressed = rawData;

    if (rawData.length > 0) {
      try {
        const deflated = new Uint8Array(pako.deflateRaw(rawData));
        if (deflated.length < rawData.length) {
          method = 8;
          compressed = deflated;
        }
      } catch (err) {
        void err;
        if (zlib && typeof zlib.deflateRawSync === 'function') {
          try {
            const deflated = new Uint8Array(zlib.deflateRawSync(Buffer.from(rawData)));
            if (deflated.length < rawData.length) {
              method = 8;
              compressed = deflated;
            }
          } catch (zlibErr) {
            void zlibErr;
            method = 0;
            compressed = rawData;
          }
        }
      }
    }

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lhView = new DataView(localHeader.buffer, localHeader.byteOffset, localHeader.byteLength);

    lhView.setUint32(0, 0x04034b50, true);
    lhView.setUint16(4, 20, true);
    lhView.setUint16(6, 0, true);
    lhView.setUint16(8, method, true);
    lhView.setUint16(10, 0, true);
    lhView.setUint16(12, 0, true);
    lhView.setUint32(14, crcVal, true);
    lhView.setUint32(18, compressed.length, true);
    lhView.setUint32(22, rawData.length, true);
    lhView.setUint16(26, nameBytes.length, true);
    lhView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    metaList.push({
      name,
      nameBytes,
      data: rawData,
      compressed,
      method,
      crc: crcVal,
      localHeaderOffset: currentOffset,
    });

    localChunks.push(localHeader);
    localChunks.push(compressed);
    currentOffset += localHeader.length + compressed.length;
  }

  const cdStartOffset = currentOffset;
  const cdChunks: Uint8Array[] = [];

  for (const meta of metaList) {
    const cdHeader = new Uint8Array(46 + meta.nameBytes.length);
    const cdView = new DataView(cdHeader.buffer, cdHeader.byteOffset, cdHeader.byteLength);

    cdView.setUint32(0, 0x02014b50, true);
    cdView.setUint16(4, 20, true);
    cdView.setUint16(6, 20, true);
    cdView.setUint16(8, 0, true);
    cdView.setUint16(10, meta.method, true);
    cdView.setUint16(12, 0, true);
    cdView.setUint16(14, 0, true);
    cdView.setUint32(16, meta.crc, true);
    cdView.setUint32(20, meta.compressed.length, true);
    cdView.setUint32(24, meta.data.length, true);
    cdView.setUint16(28, meta.nameBytes.length, true);
    cdView.setUint16(30, 0, true);
    cdView.setUint16(32, 0, true);
    cdView.setUint16(34, 0, true);
    cdView.setUint16(36, 0, true);
    cdView.setUint32(38, 0, true);
    cdView.setUint32(42, meta.localHeaderOffset, true);
    cdHeader.set(meta.nameBytes, 46);

    cdChunks.push(cdHeader);
    currentOffset += cdHeader.length;
  }

  const cdLength = currentOffset - cdStartOffset;

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer, eocd.byteOffset, eocd.byteLength);

  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, metaList.length, true);
  eocdView.setUint16(10, metaList.length, true);
  eocdView.setUint32(12, cdLength, true);
  eocdView.setUint32(16, cdStartOffset, true);
  eocdView.setUint16(20, 0, true);

  const totalSize = currentOffset + eocd.length;
  const finalBuffer = new Uint8Array(totalSize);

  let writePos = 0;
  for (const chunk of localChunks) {
    finalBuffer.set(chunk, writePos);
    writePos += chunk.length;
  }
  for (const chunk of cdChunks) {
    finalBuffer.set(chunk, writePos);
    writePos += chunk.length;
  }
  finalBuffer.set(eocd, writePos);

  return finalBuffer;
}

/**
 * 跨端纯 JS DOCX ZIP 适配器（零 node:fs / node:zlib 依赖，兼容 Hermes / Android / Web / Node）
 */
export class UniversalDocxZipAdapter implements IDocxZipAdapter {
  public async readEntries(docxPathOrBytes: string | Uint8Array): Promise<Map<string, Uint8Array>> {
    if (typeof docxPathOrBytes === 'string') {
      throw new Error('UniversalDocxZipAdapter 需要 Uint8Array 字节流或通过 options.storage.readBytes 注入');
    }
    return parseZipEntries(docxPathOrBytes);
  }

  public async writeDocx(entries: Map<string, Uint8Array>): Promise<Uint8Array> {
    const purePakoEntries = new Map<string, Uint8Array>(entries);
    const textEncoder = new TextEncoder();
    const metaList: Array<{
      nameBytes: Uint8Array;
      data: Uint8Array;
      compressed: Uint8Array;
      method: number;
      crc: number;
      localHeaderOffset: number;
    }> = [];
    const localChunks: Uint8Array[] = [];
    let currentOffset = 0;

    for (const [name, rawData] of purePakoEntries) {
      const nameBytes = textEncoder.encode(name);
      const crcVal = crc32(rawData);
      let method = 0;
      let compressed = rawData;
      if (rawData.length > 0) {
        try {
          const deflated = new Uint8Array(pako.deflateRaw(rawData));
          if (deflated.length < rawData.length) {
            method = 8;
            compressed = deflated;
          }
        } catch (err) {
          void err;
          method = 0;
          compressed = rawData;
        }
      }
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lhView = new DataView(localHeader.buffer, localHeader.byteOffset, localHeader.byteLength);
      lhView.setUint32(0, 0x04034b50, true);
      lhView.setUint16(4, 20, true);
      lhView.setUint16(6, 0, true);
      lhView.setUint16(8, method, true);
      lhView.setUint16(10, 0, true);
      lhView.setUint16(12, 0, true);
      lhView.setUint32(14, crcVal, true);
      lhView.setUint32(18, compressed.length, true);
      lhView.setUint32(22, rawData.length, true);
      lhView.setUint16(26, nameBytes.length, true);
      lhView.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      metaList.push({
        nameBytes,
        data: rawData,
        compressed,
        method,
        crc: crcVal,
        localHeaderOffset: currentOffset,
      });
      localChunks.push(localHeader, compressed);
      currentOffset += localHeader.length + compressed.length;
    }

    const cdStartOffset = currentOffset;
    const cdChunks: Uint8Array[] = [];
    for (const meta of metaList) {
      const cdHeader = new Uint8Array(46 + meta.nameBytes.length);
      const cdView = new DataView(cdHeader.buffer, cdHeader.byteOffset, cdHeader.byteLength);
      cdView.setUint32(0, 0x02014b50, true);
      cdView.setUint16(4, 20, true);
      cdView.setUint16(6, 20, true);
      cdView.setUint16(8, 0, true);
      cdView.setUint16(10, meta.method, true);
      cdView.setUint16(12, 0, true);
      cdView.setUint16(14, 0, true);
      cdView.setUint32(16, meta.crc, true);
      cdView.setUint32(20, meta.compressed.length, true);
      cdView.setUint32(24, meta.data.length, true);
      cdView.setUint16(28, meta.nameBytes.length, true);
      cdView.setUint16(30, 0, true);
      cdView.setUint16(32, 0, true);
      cdView.setUint16(34, 0, true);
      cdView.setUint16(36, 0, true);
      cdView.setUint32(38, 0, true);
      cdView.setUint32(42, meta.localHeaderOffset, true);
      cdHeader.set(meta.nameBytes, 46);
      cdChunks.push(cdHeader);
      currentOffset += cdHeader.length;
    }

    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer, eocd.byteOffset, eocd.byteLength);
    eocdView.setUint32(0, 0x06054b50, true);
    eocdView.setUint16(4, 0, true);
    eocdView.setUint16(6, 0, true);
    eocdView.setUint16(8, metaList.length, true);
    eocdView.setUint16(10, metaList.length, true);
    eocdView.setUint32(12, currentOffset - cdStartOffset, true);
    eocdView.setUint32(16, cdStartOffset, true);
    eocdView.setUint16(20, 0, true);

    const out = new Uint8Array(currentOffset + eocd.length);
    let pos = 0;
    for (const c of localChunks) {
      out.set(c, pos);
      pos += c.length;
    }
    for (const c of cdChunks) {
      out.set(c, pos);
      pos += c.length;
    }
    out.set(eocd, pos);
    return out;
  }
}

/**
 * 纯 TypeScript / Node 内置流与 zlib 实现的轻量级 ZIP 解压与打包器
 */
export class NodeDocxZipAdapter implements IDocxZipAdapter {
  public async readEntries(docxPathOrBytes: string | Uint8Array): Promise<Map<string, Uint8Array>> {
    let buf: Uint8Array;
    if (typeof docxPathOrBytes === 'string') {
      const fs = getDynamicNodeModule('node:fs');
      buf = new Uint8Array(fs.readFileSync(docxPathOrBytes));
    } else {
      buf = docxPathOrBytes;
    }

    return parseZipEntries(buf);
  }

  public async writeDocx(entries: Map<string, Uint8Array>, destPath?: string): Promise<Uint8Array> {
    const finalBuffer = buildZipBytes(entries);

    if (destPath && typeof destPath === 'string') {
      const fs = getDynamicNodeModule('node:fs');
      const path = getDynamicNodeModule('node:path');
      const dir = path.dirname(destPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(destPath, Buffer.from(finalBuffer));
    }

    return finalBuffer;
  }
}
