import { inflateRawSync } from 'node:zlib';
import { AppError } from './errors.js';

export const ZIP_LIMITS = {
  maxEntries: 2000,
  maxTotalBytes: 64 * 1024 * 1024,
  maxRatio: 100,
};

export function isZipBuffer(buffer) {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  );
}

function findEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= min; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

function invalid(message) {
  return new AppError(415, 'zip_invalid', message);
}

export function readZipEntries(buffer, limits = ZIP_LIMITS) {
  if (!isZipBuffer(buffer)) throw invalid('This file is not a ZIP archive');
  const end = findEndOfCentralDirectory(buffer);
  if (end < 0) throw invalid('The ZIP archive has no central directory');

  const count = buffer.readUInt16LE(end + 10);
  const directoryOffset = buffer.readUInt32LE(end + 16);
  if (directoryOffset >= buffer.length) throw invalid('The ZIP central directory is misplaced');
  if (count > limits.maxEntries) {
    throw new AppError(
      413,
      'zip_too_large',
      `The archive holds ${count} entries; the limit is ${limits.maxEntries}`,
    );
  }

  const entries = [];
  let offset = directoryOffset;
  let declaredTotal = 0;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw invalid('The ZIP central directory is truncated');
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer
      .subarray(offset + 46, offset + 46 + nameLength)
      .toString('utf8')
      .replace(/\\/g, '/');

    if (flags & 0x1) throw invalid('Encrypted ZIP entries are not supported');
    declaredTotal += uncompressedSize;
    if (declaredTotal > limits.maxTotalBytes) {
      throw new AppError(413, 'zip_too_large', 'The archive expands beyond the 64 MiB budget');
    }
    if (
      compressedSize > 0 &&
      uncompressedSize / compressedSize > limits.maxRatio
    ) {
      throw new AppError(413, 'zip_too_large', 'The archive compression ratio is unsafe');
    }

    if (!name.endsWith('/')) {
      if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
        throw invalid('A ZIP entry header is missing');
      }
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = buffer.subarray(start, start + compressedSize);
      let data;
      if (method === 0) data = Buffer.from(compressed);
      else if (method === 8) data = inflateRawSync(compressed, { maxOutputLength: uncompressedSize + 1024 });
      else throw new AppError(415, 'zip_unsupported', `ZIP compression method ${method} is not supported`);
      entries.push({ name, data });
    }

    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
