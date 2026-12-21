/**
 * Image reply limits and the header reader, shared by the web server, the bridge and the web page. Plain bytes only (no
 * Node API), so the page loads the compiled module as `/image-header.js`.
 */
/**
 * An image reply: a caption and 1–4 screenshots sent to Pi together. The web takes it only under its own content type,
 * which a server from before images refuses, and the bridge only as its own kind, which an older bridge refuses, so a
 * caption never goes without its images.
 */
export const IMAGE_REPLY_TYPE = "application/vnd.pi-hub.image-reply+json";
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];
export const IMAGE_COUNT_MAX = 4;
/** Decoded bytes, each and together. */
export const IMAGE_BYTES_MAX = 1024 * 1024;
export const IMAGE_TOTAL_BYTES_MAX = 4 * 1024 * 1024;
export const IMAGE_PIXELS_MAX = 16_000_000;
export const CAPTION_BYTES_MAX = 64 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** Width and height read from the header, or undefined when the bytes are not a complete image of that type. */
export function imageDimensions(bytes: Uint8Array, mimeType: ImageMimeType): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : undefined;
  // Each format's chunks or segments are walked by their declared lengths, which must tile the file exactly.
  if (mimeType === "image/png") {
    if (bytes.length < 8 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return;
    let at = 8;
    let header: { width: number; height: number } | undefined;
    let data = false;
    while (at + 12 <= bytes.length) {
      const length = view.getUint32(at);
      const type = ascii(bytes, at + 4, at + 8);
      const next = at + 12 + length;
      if (next > bytes.length) return;
      if (at === 8) { if (type !== "IHDR" || length !== 13) return; header = size(view.getUint32(at + 8), view.getUint32(at + 12)); }
      if (type === "IDAT" && length > 0) data = true;
      if (type === "IEND") return length === 0 && next === bytes.length && data ? header : undefined;
      at = next;
    }
    return;
  }
  if (mimeType === "image/jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return;
    let at = 2;
    let header: { width: number; height: number } | undefined;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return;
      const marker = bytes[at + 1]!;
      if (marker === 0xff) { at++; continue; }
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd9) return;
      const length = view.getUint16(at + 2);
      if (length < 2 || at + 2 + length > bytes.length) return;
      // The frame header comes before the scan, and the scan's own header must fit.
      if (marker === 0xda) return header && length >= 8 && at + 2 + length < bytes.length - 2 ? header : undefined;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (header || length < 8) return;
        header = size(view.getUint16(at + 7), view.getUint16(at + 5));
        if (!header) return;
      }
      at += 2 + length;
    }
    return;
  }
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 12) !== "WEBP" || view.getUint32(4, true) + 8 !== bytes.length) return;
  let at = 12;
  let header: { width: number; height: number } | undefined;
  let data = false;
  const uint24 = (offset: number) => bytes[offset]! | bytes[offset + 1]! << 8 | bytes[offset + 2]! << 16;
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes, at, at + 4);
    const length = view.getUint32(at + 4, true);
    const body = at + 8;
    const next = body + length + (length & 1);
    if (next > bytes.length) return;
    if (at === 12) {
      if (type === "VP8 " && length >= 10 && bytes[body + 3] === 0x9d && bytes[body + 4] === 0x01 && bytes[body + 5] === 0x2a) header = size(view.getUint16(body + 6, true) & 0x3fff, view.getUint16(body + 8, true) & 0x3fff);
      else if (type === "VP8L" && length >= 5 && bytes[body] === 0x2f) { const bits = view.getUint32(body + 1, true); header = size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1); }
      else if (type === "VP8X" && length === 10) header = size(uint24(body + 4) + 1, uint24(body + 7) + 1);
      if (!header) return;
    }
    if ((type === "VP8 " || type === "VP8L" || type === "ANMF") && length > 0) data = true;
    at = next;
  }
  return at === bytes.length && data ? header : undefined;
}
