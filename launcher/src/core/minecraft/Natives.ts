// Lux Client — minimal jar (zip) native extraction using Node built-ins.
// Reads the zip central directory, extracts only native files (.dll/.so/.dylib).
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

interface ZipEntry { name: string; method: number; compSize: number; size: number; offset: number }

/** Parse the End of Central Directory + central directory records. */
function readZipEntries(buf: Buffer): ZipEntry[] {
  // find EOCD
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Invalid jar: EOCD not found');
  const count = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const size = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    entries.push({ name, method, compSize, size, offset: localOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const NATIVE_EXT = /\.(dll|so|dylib)$/i;

export async function extractNativeJar(jarFile: string, outDir: string): Promise<void> {
  const buf = fs.readFileSync(jarFile);
  const entries = readZipEntries(buf);
  fs.mkdirSync(outDir, { recursive: true });
  for (const e of entries) {
    if (!NATIVE_EXT.test(e.name)) continue;
    // local header: skip its name/extra
    const lh = e.offset;
    if (buf.readUInt32LE(lh) !== 0x04034b50) continue;
    const lhNameLen = buf.readUInt16LE(lh + 26);
    const lhExtraLen = buf.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const raw = buf.subarray(dataStart, dataStart + e.compSize);
    const data = e.method === 8 ? zlib.inflateRawSync(raw) : raw;
    const target = path.join(outDir, path.basename(e.name));
    fs.writeFileSync(target, data);
  }
}
