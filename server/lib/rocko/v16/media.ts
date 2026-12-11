import sharp from "sharp";

const MAX_IMAGE_BYTES = 1_200_000;
const MAX_DIMENSION = 1_600;
const MAX_INPUT_PIXELS = 40_000_000;

export async function imageBytesToDataUrl(
  bytes: Uint8Array,
  maxDimension = MAX_DIMENSION,
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  renderedWidth: number;
  renderedHeight: number;
} | null> {
  try {
    const buffer = Buffer.from(bytes);
    const metadata = await sharp(buffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      animated: false,
    }).metadata();
    if (!metadata.width || !metadata.height) return null;

    let quality = 82;
    let dimension = Math.max(320, Math.min(maxDimension, MAX_DIMENSION));
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const output = await sharp(buffer, {
        limitInputPixels: MAX_INPUT_PIXELS,
        animated: false,
      })
        .rotate()
        .resize({
          width: dimension,
          height: dimension,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (output.length <= MAX_IMAGE_BYTES) {
        const scale = Math.min(
          1,
          dimension / Math.max(metadata.width, metadata.height),
        );
        return {
          dataUrl: `data:image/jpeg;base64,${output.toString("base64")}`,
          width: metadata.width,
          height: metadata.height,
          renderedWidth: Math.max(1, Math.round(metadata.width * scale)),
          renderedHeight: Math.max(1, Math.round(metadata.height * scale)),
        };
      }
      quality = Math.max(55, quality - 10);
      dimension = Math.round(dimension * 0.85);
    }
  } catch {
    return null;
  }
  return null;
}
