import { Buffer } from 'node:buffer';
import { crc32, inflateRawSync } from 'node:zlib';

/** Reads a zip's entries (an XLSX file's parts) through its central directory; a bad CRC throws. */
export function unzip(bytes: Uint8Array): Map<string, string> {
  const buf = Buffer.from(bytes);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4B, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014B50) {
      throw new Error(`No central directory entry at ${at}`);
    }
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const data = inflateRawSync(buf.subarray(start, start + size));
    if (crc32(data) !== crc) {
      throw new Error(`Bad CRC for ${name}`);
    }
    files.set(name, data.toString('utf8'));
    at += 46 + nameLength;
  }
  return files;
}

/** A worksheet's cells as text, row by row (inline strings and numbers; empty cells left out). */
export function sheetCells(sheetXml: string): string[][] {
  return [...sheetXml.matchAll(/<row r="\d+">(.*?)<\/row>/g)].map(([, row]) =>
    [...row!.matchAll(/<c r="[A-Z]+\d+"[^>]*>(?:<is><t[^>]*>(.*?)<\/t><\/is>|<v>(.*?)<\/v>)<\/c>/g)].map(([, text, value]) => text ?? value ?? ''));
}
