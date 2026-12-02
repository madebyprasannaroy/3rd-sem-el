import sharp from "sharp";
import { validateUpload } from "@/core/uploadValidation";
import { ApiError } from "./domainApi";

export async function prepareImage(file: File, panel = "front") {
  if (file.size > 8 * 1024 * 1024 || file.size === 0) throw new ApiError("Choose an image up to 8 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const check = validateUpload({ mime: file.type, size: bytes.length, panel, head: bytes.subarray(0, 12) });
  if (!check.ok) throw new ApiError(check.reason);
  try {
    return await sharp(bytes).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
  } catch { throw new ApiError("Could not read this image. Choose a JPEG, PNG or WebP photograph."); }
}
