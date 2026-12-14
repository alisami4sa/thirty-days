import type { DailyCheckin } from "./types";

const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"]);
const MAX_PROOF_SIZE = 5 * 1024 * 1024;

export function proofPath(
  cycleId: string,
  { user_id, date, challenge_id }: Pick<DailyCheckin, "user_id" | "date" | "challenge_id">,
  extension: string
): string {
  return `${cycleId}/${user_id}/${date}-${challenge_id}.${extension}`;
}

export function versionProofUrl(publicUrl: string): string {
  const url = new URL(publicUrl);
  url.search = `?v=${Date.now()}`;
  return url.href;
}

function textAt(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function isHeif(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || textAt(bytes, 4) !== "ftyp") return false;
  const size = new DataView(bytes.buffer).getUint32(0);
  if (size < 16) return false;
  const majorBrand = textAt(bytes, 8);
  if (majorBrand === "avif" || majorBrand === "avis") return false;
  if (HEIF_BRANDS.has(majorBrand)) return true;
  for (let offset = 16; offset + 4 <= Math.min(bytes.length, size); offset += 4) {
    if (HEIF_BRANDS.has(textAt(bytes, offset))) return true;
  }
  return false;
}

export async function proofExtension(file: File): Promise<string> {
  if (file.size > MAX_PROOF_SIZE) throw new Error("Choose a photo under 5 MB.");
  const bytes = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  const startsWith = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  switch (file.type) {
    case "image/jpeg":
      if (startsWith(0xff, 0xd8, 0xff)) return "jpg";
      break;
    case "image/png":
      if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
      break;
    case "image/webp":
      if (textAt(bytes, 0) === "RIFF" && textAt(bytes, 8) === "WEBP" &&
          ["VP8 ", "VP8L", "VP8X"].includes(textAt(bytes, 12))) return "webp";
      break;
    case "image/heic":
    case "image/heif":
      if (isHeif(bytes)) return file.type === "image/heic" ? "heic" : "heif";
      break;
    default:
      throw new Error("Choose a JPEG, PNG, WebP, HEIC, or HEIF image.");
  }
  throw new Error("The photo contents do not match its file type.");
}

async function decodeImage(file: File): Promise<void> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function prepareProof(file: File): Promise<{ file: File; extension: string }> {
  const extension = await proofExtension(file);
  try {
    await decodeImage(file);
    return { file, extension };
  } catch {
    if (extension !== "heic" && extension !== "heif") {
      throw new Error("Could not decode this photo. Choose another image.");
    }
  }

  let converted: File;
  try {
    const { heicTo } = await import("heic-to/csp");
    const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.8 });
    converted = new File([blob], "photo.jpg", { type: "image/jpeg" });
    await decodeImage(converted);
  } catch {
    throw new Error("Could not decode this photo. Try exporting it as a JPEG, PNG, or WebP image.");
  }
  if (converted.size > MAX_PROOF_SIZE) throw new Error("Choose a photo under 5 MB after conversion.");
  return { file: converted, extension: "jpg" };
}
