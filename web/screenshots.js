// Screenshots for an image reply, prepared in the page: checked, decoded one at a time and resized to the reply's limits.
// Nothing here uploads or stores anything; the bytes live in page memory until Send.
import { IMAGE_BYTES_MAX, IMAGE_PIXELS_MAX, imageDimensions } from "/image-header.js";

/** A picked file larger than this is refused before it is read. */
export const FILE_BYTES_MAX = 25 * 1024 * 1024;
/** Header pixels the page will decode at all: a 48 MP phone photo fits. */
const DECODE_PIXELS_MAX = 50_000_000;
const THUMB_PX = 96;
const JPEG_QUALITY = 0.85;
const SHRINK = 0.75;
const ENCODE_TRIES = 10;

/** The type the bytes are, from their signature; a file's own claim is not trusted. */
function sniff(bytes) {
  const at = (offset, text) => [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  if (bytes[0] === 0x89 && at(1, "PNG\r\n\x1a\n")) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  return undefined;
}

const canvasBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/** Draw the decoded image smaller until one encoding fits the reply's size and pixel limits. */
async function encodeToFit(bitmap, mimeType) {
  const canvas = document.createElement("canvas");
  let scale = Math.min(1, Math.sqrt(IMAGE_PIXELS_MAX / (bitmap.width * bitmap.height)));
  // A screenshot keeps PNG's sharp text while it fits; a photo, or a PNG that does not, becomes JPEG.
  let type = mimeType === "image/png" ? "image/png" : "image/jpeg";
  try {
    for (let tries = 0; tries < ENCODE_TRIES; tries += 1) {
      canvas.width = Math.max(1, Math.floor(bitmap.width * scale));
      canvas.height = Math.max(1, Math.floor(bitmap.height * scale));
      const context = canvas.getContext("2d");
      // JPEG has no transparency: a transparent pixel would turn black.
      if (type === "image/jpeg") { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas, type, JPEG_QUALITY);
      if (blob && blob.size <= IMAGE_BYTES_MAX && blob.type === type) return { mimeType: type, bytes: new Uint8Array(await blob.arrayBuffer()) };
      if (type === "image/png") type = "image/jpeg";
      else scale *= SHRINK;
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
  throw new Error("Could not make this image small enough");
}

/**
 * One picked, pasted or dropped file as a reply image: `{ mimeType, bytes, width, height, thumb }`, where `thumb` is a
 * small bitmap the caller closes. Throws an Error whose message the page shows.
 */
export async function prepareImage(file) {
  if (file.size > FILE_BYTES_MAX) throw new Error("Image over 25 MB");
  const original = new Uint8Array(await file.arrayBuffer());
  const mimeType = sniff(original);
  if (!mimeType) throw new Error("Only PNG, JPEG and WebP images");
  const header = imageDimensions(original, mimeType);
  if (!header) throw new Error("Image is incomplete or damaged");
  if (header.width * header.height > DECODE_PIXELS_MAX) throw new Error("Image over 50 megapixels");
  const bitmap = await createImageBitmap(new Blob([original], { type: mimeType }), { imageOrientation: "from-image" }).catch(() => undefined);
  if (!bitmap) throw new Error("Could not open this image");
  try {
    // Sent as it is when it already fits and is drawn upright; otherwise drawn again, which also applies its rotation.
    const fits = original.length <= IMAGE_BYTES_MAX && header.width * header.height <= IMAGE_PIXELS_MAX && bitmap.width === header.width && bitmap.height === header.height;
    const image = fits ? { mimeType, bytes: original } : await encodeToFit(bitmap, mimeType);
    const size = imageDimensions(image.bytes, image.mimeType);
    if (!size) throw new Error("Could not make this image small enough");
    const ratio = THUMB_PX / Math.max(bitmap.width, bitmap.height);
    const thumb = await createImageBitmap(bitmap, { resizeWidth: Math.max(1, Math.round(bitmap.width * ratio)), resizeHeight: Math.max(1, Math.round(bitmap.height * ratio)), resizeQuality: "medium" });
    return { ...image, ...size, thumb };
  } finally {
    bitmap.close();
  }
}

/** Decode a prepared image again, for the full preview; the caller closes the bitmap. */
export const openImage = (image) => createImageBitmap(new Blob([image.bytes], { type: image.mimeType }));

/** The image files a paste or drop carries. A paste that also carries plain text stays a text paste. */
export function imageFiles(transfer) {
  if (!transfer || transfer.types?.includes("text/plain")) return [];
  return [...transfer.files ?? []].filter((file) => file.type.startsWith("image/") || !file.type);
}

/** Canonical base64, in pieces so a large image never overflows the argument list. */
export function base64(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
