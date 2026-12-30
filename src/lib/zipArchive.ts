export type ZipInputFile = { name: string; content: string; encoding?: "base64" };

const encoder = new TextEncoder();
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function base64ToBytes(value: string): Uint8Array {
  if (!value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new Error("The exported page image contains invalid base64 data.");
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Copy a typed array into a guaranteed standalone ArrayBuffer for BlobPart compatibility. */
function toBlobArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function validateName(name: string) {
  const parts = name.replace(/\\/g, "/").split("/");
  if (!name || name.length > 240 || parts.some((part) => !part || part === "." || part === ".." || !/^[\p{L}\p{N}._ -]+$/u.test(part))) {
    throw new Error(`Unsafe path in ZIP package: ${name || "(empty)"}`);
  }
  return parts.join("/");
}

/** Creates a standards-compliant UTF-8 ZIP using stored entries (no CPU-heavy compression). */
export function createZipBlob(files: ZipInputFile[]): Blob {
  if (!Array.isArray(files) || files.length < 1 || files.length > 850) throw new Error("The audio lesson package has an invalid file count.");
  const names = new Set<string>();
  let total = 0;
  const entries = files.map((item) => {
    const name = validateName(item.name);
    if (names.has(name)) throw new Error(`Duplicate ZIP package path: ${name}`);
    names.add(name);
    const bytes = item.encoding === "base64" ? base64ToBytes(item.content) : encoder.encode(item.content);
    if (!bytes.length || bytes.length > 12_000_000) throw new Error(`${name} is empty or exceeds the 12 MB per-file limit.`);
    total += bytes.length;
    if (total > 24_000_000) throw new Error("The audio lesson package exceeds the 24 MB total limit.");
    const nameBytes = encoder.encode(name);
    return { nameBytes, bytes, crc: crc32(bytes), offset: 0 };
  });

  const stamp = dosDateTime();
  const localParts: BlobPart[] = [];
  const centralParts: BlobPart[] = [];
  let offset = 0;
  for (const entry of entries) {
    entry.offset = offset;
    const local = new Uint8Array(30);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, stamp.time, true);
    localView.setUint16(12, stamp.day, true);
    localView.setUint32(14, entry.crc, true);
    localView.setUint32(18, entry.bytes.length, true);
    localView.setUint32(22, entry.bytes.length, true);
    localView.setUint16(26, entry.nameBytes.length, true);
    localView.setUint16(28, 0, true);
    localParts.push(toBlobArrayBuffer(local), toBlobArrayBuffer(entry.nameBytes), toBlobArrayBuffer(entry.bytes));
    offset += local.length + entry.nameBytes.length + entry.bytes.length;

    const central = new Uint8Array(46);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, stamp.time, true);
    centralView.setUint16(14, stamp.day, true);
    centralView.setUint32(16, entry.crc, true);
    centralView.setUint32(20, entry.bytes.length, true);
    centralView.setUint32(24, entry.bytes.length, true);
    centralView.setUint16(28, entry.nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, entry.offset, true);
    centralParts.push(toBlobArrayBuffer(central), toBlobArrayBuffer(entry.nameBytes));
  }

  const centralSize = centralParts.reduce(
    (sum, part) => sum + (part instanceof ArrayBuffer || part instanceof Uint8Array ? part.byteLength : 0),
    0,
  );
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

export function downloadZip(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
