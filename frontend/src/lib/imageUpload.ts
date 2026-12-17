/**
 * Preparing a picture for the email library, and the name an upload starts
 * from (the upload prompt pre-fills it; the admin edits it before storing).
 *
 * A picture in an email is fetched by the recipient's mail client when they
 * open it — often on a phone, often on cellular — so a 4 MB phone photo costs
 * the donor that much data to see where to drop gifts off. The upload path
 * therefore downscales in the browser first: a canvas resize to a bounded
 * longest edge, which lands a photo in the few-hundred-KB range without
 * looking soft at the 600px width an email body renders at.
 *
 * Re-encoding is skipped when the file is already small (or when the browser
 * can't decode it at all), so a screenshot or a tidy 200 KB image uploads
 * byte-exact rather than being degraded for nothing. A re-encoded picture is
 * flattened onto white — transparency and animation are lost — and the caller
 * tells the admin so. The server keeps its own cap as a guard, not as the norm.
 */

import { EMAIL_IMAGE_LABEL_MAX_LENGTH } from "./emailPreview";

/** Longest edge (px) a stored picture is resized to. */
const MAX_EDGE = 1600;

/** Files at or under this size upload as-is — downscaling can only lose quality. */
const RESIZE_THRESHOLD_BYTES = 800 * 1024;

/** JPEG quality for the re-encoded case. */
const JPEG_QUALITY = 0.85;

/** Formats we hand back untouched when they're already small. */
const PASSTHROUGH_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** The refusal for a file we don't accept (mirrors the server's allowlist). */
const UNSUPPORTED_IMAGE_MESSAGE = "Only PNG, JPEG, GIF, and WebP images can be used in emails.";

/**
 * The refusal message for a picked file, or null when it's one we accept.
 *
 * Upload areas check this at pick time — before the name prompt — so an
 * unusable file never gets an upload step at all. `prepareEmailImage` still
 * enforces it (the server sniffs the bytes regardless), but the early check
 * is the user-facing half.
 */
export function imageTypeError(file: File): string | null {
  return PASSTHROUGH_TYPES.has(file.type) ? null : UNSUPPORTED_IMAGE_MESSAGE;
}

/**
 * The name a new picture starts with in the upload prompt — the file's stem,
 * spaced. A suggestion, not the name: the admin edits it before the upload
 * goes through.
 *
 * Truncated to the backend's label cap: a filename is the admin's, not the
 * app's, and a 200-character one would otherwise fail the upload with a
 * validation error naming no field.
 */
export function suggestedImageLabel(filename: string | null): string {
  if (!filename) return "Email image";
  const base = filename
    .replace(/\.[^.]*$/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .slice(0, EMAIL_IMAGE_LABEL_MAX_LENGTH)
    .trim();
  return base || "Email image";
}

export interface PreparedImage {
  /** Raw base64 (no data-URI prefix) — what the upload payload carries. */
  data_base64: string;
  /** True when the file was downscaled/re-encoded (transparency lost). */
  resized: boolean;
}

/** The file's bytes as base64, without going through a data URL. */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const buffer = reader.result as ArrayBuffer;
      const bytes = new Uint8Array(buffer);
      let binary = "";
      // Chunked: String.fromCharCode rejects a huge argument, and a photo is
      // comfortably larger than the argument limit.
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
      }
      resolve(btoa(binary));
    };
    reader.onerror = () => reject(new Error("Could not read the image file."));
    reader.readAsArrayBuffer(file);
  });
}

/** Decode an encoded image into a bitmap, or null when the browser can't. */
async function decodeImage(dataBase64: string, contentType: string): Promise<{ bitmap: ImageBitmap; canvas: HTMLCanvasElement } | null> {
  if (typeof createImageBitmap !== "function") return null;
  try {
    const binary = atob(dataBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const bitmap = await createImageBitmap(new Blob([bytes], { type: contentType }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return null;
    }
    // White under the picture: a JPEG has no alpha, and an un-filled canvas
    // would turn transparency black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    return { bitmap, canvas };
  } catch {
    return null;
  }
}

/**
 * Encode a resized copy of the image, or null when it can't be done here.
 *
 * Everything the caller needs to fall back to the original: a canvas that
 * won't export (an unsupported format, a tainted canvas) yields null rather
 * than a partially-prepared image.
 */
async function resizeToJpeg(dataBase64: string, contentType: string): Promise<{ data_base64: string } | null> {
  const decoded = await decodeImage(dataBase64, contentType);
  if (!decoded) return null;
  const { bitmap, canvas } = decoded;
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale < 1) {
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return null;
    }
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  const comma = dataUrl.indexOf(",");
  if (comma < 0 || !dataUrl.startsWith("data:image/jpeg")) return null;
  return { data_base64: dataUrl.slice(comma + 1) };
}

/**
 * Prepare a picked file for upload — downscaled and re-encoded when it is big
 * enough for that to be worth the quality loss, byte-exact otherwise.
 *
 * Throws with a user-facing message when the file can't be used at all. The
 * upload areas reject unsupported types before this (see `imageTypeError`),
 * so the throw is the backstop.
 */
export async function prepareEmailImage(file: File): Promise<PreparedImage> {
  const problem = imageTypeError(file);
  if (problem) throw new Error(problem);
  if (file.size <= RESIZE_THRESHOLD_BYTES) {
    const data = await fileToBase64(file);
    return { data_base64: data, resized: false };
  }

  const raw = await fileToBase64(file);
  const resized = await resizeToJpeg(raw, file.type);
  if (resized) {
    return { data_base64: resized.data_base64, resized: true };
  }
  // Undecodable or unexportable — send the original and let the server judge
  // it (it enforces the same format allowlist and the size cap).
  return { data_base64: raw, resized: false };
}
