import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { FEATURED_IMAGES_MAX } from "@shared/featured";
import { uploadFeaturedImages } from "@/lib/featured-api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const MAX_IMAGE_EDGE = 2000;
const IMAGE_QUALITY = 0.82;

/**
 * Downscale and re-encode large photos before upload. Launch cards render at
 * most a few hundred pixels tall, so shipping the original camera file makes
 * the public feed feel slow for no visual benefit.
 */
async function optimizeImage(file: File): Promise<File> {
  if (
    file.type === "image/gif" ||
    file.type === "image/svg+xml" ||
    typeof createImageBitmap !== "function"
  ) {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    const longestEdge = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, MAX_IMAGE_EDGE / longestEdge);
    if (scale === 1 && file.size <= 900_000) {
      bitmap.close?.();
      return file;
    }

    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close?.();
      return file;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", IMAGE_QUALITY),
    );
    if (!blob || blob.size >= file.size) return file;

    const base = file.name.replace(/\.[^.]+$/, "");
    return new File([blob], `${base}.webp`, {
      type: "image/webp",
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}

export function LaunchImagePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string[];
  onChange: (urls: string[]) => void;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const remaining = FEATURED_IMAGES_MAX - value.length;
  const cover = value[0] ?? null;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || uploading) return;
    const chosen = Array.from(files);
    if (chosen.length > remaining) {
      toast({
        title: `Add up to ${FEATURED_IMAGES_MAX} images`,
        description: `You can add ${remaining} more image${remaining === 1 ? "" : "s"}.`,
        variant: "destructive",
      });
      return;
    }
    const invalid = chosen.find(
      (file) => !file.type.startsWith("image/") || file.size > 10 * 1024 * 1024,
    );
    if (invalid) {
      toast({
        title: "That image cannot be used",
        description: "Choose image files under 10 MB.",
        variant: "destructive",
      });
      return;
    }
    setUploading(true);
    try {
      const optimized = await Promise.all(chosen.map(optimizeImage));
      const urls = await uploadFeaturedImages(optimized);
      onChange([...value, ...urls].slice(0, FEATURED_IMAGES_MAX));
    } catch (err) {
      toast({
        title: "Could not upload image",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const makeCover = (url: string) => {
    if (value[0] === url) return;
    onChange([url, ...value.filter((entry) => entry !== url)]);
  };

  const openPicker = () => inputRef.current?.click();

  return (
    <div>
      <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[12px] border border-border bg-surface-subtle">
        {cover ? (
          <>
            <img src={cover} alt="Launch cover" className="h-full w-full object-cover" />
            <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white">
              Cover
            </span>
            <button
              type="button"
              onClick={openPicker}
              disabled={disabled || uploading || value.length >= FEATURED_IMAGES_MAX}
              className="absolute bottom-2 right-2 rounded-full border border-white/20 bg-black/65 px-2.5 py-1 text-[10.5px] font-semibold text-white transition-colors hover:bg-black/80 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading ? "Uploading…" : "Add image"}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={openPicker}
            disabled={disabled || uploading}
            className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-fg-muted transition-colors hover:bg-surface-hover/50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <ImagePlus size={20} strokeWidth={1.8} />
            )}
            <span className="text-[12px] font-medium">
              {uploading ? "Uploading…" : "Add a cover image"}
            </span>
            <span className="text-[10.5px] font-[450] text-fg-faint">
              Landscape works best · up to 10 MB
            </span>
          </button>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        {value.map((url, index) => (
          <div
            key={url}
            className={cn(
              "group relative aspect-video w-[112px] overflow-hidden rounded-[10px] border bg-surface-subtle",
              index === 0 ? "border-brand" : "border-border",
            )}
          >
            <img src={url} alt="" className="h-full w-full object-cover" />
            {index === 0 ? (
              <span className="absolute bottom-1 left-1 z-20 rounded-full bg-black/65 px-1.5 py-0.5 text-[9.5px] font-semibold text-white">
                Cover
              </span>
            ) : (
              <button
                type="button"
                onClick={() => makeCover(url)}
                disabled={disabled}
                aria-label={`Make image ${index + 1} the cover`}
                className="absolute inset-0 z-10 flex items-end justify-start bg-black/0 p-1.5 opacity-0 transition-opacity hover:bg-black/20 focus:opacity-100 group-hover:opacity-100 disabled:cursor-not-allowed"
              >
                <span className="rounded-full bg-black/65 px-1.5 py-0.5 text-[9.5px] font-semibold text-white">
                  Set as cover
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange(value.filter((entry) => entry !== url))}
              disabled={disabled}
              aria-label={`Remove image ${index + 1}`}
              className="absolute right-1 top-1 z-20 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 disabled:cursor-not-allowed"
            >
              <X size={11} strokeWidth={2.5} />
            </button>
          </div>
        ))}

        {value.length < FEATURED_IMAGES_MAX && value.length > 0 && (
          <button
            type="button"
            onClick={openPicker}
            disabled={disabled || uploading}
            className={cn(
              "flex aspect-video w-[112px] flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed border-border-strong bg-background text-fg-muted transition-colors hover:bg-surface-hover/60",
              (disabled || uploading) && "cursor-not-allowed opacity-60",
            )}
          >
            {uploading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <ImagePlus size={16} strokeWidth={1.8} />
            )}
            <span className="text-[10.5px] font-medium">
              {uploading ? "Uploading…" : "Add image"}
            </span>
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => void handleFiles(event.target.files)}
      />
      <p className="mt-1.5 text-[11px] font-[450] text-fg-faint">
        {value.length}/{FEATURED_IMAGES_MAX} images
        {value.length > 1 ? " · click an image to make it the cover" : ""}
      </p>
    </div>
  );
}
