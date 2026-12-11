import {
  failure,
  stringArg,
  success,
  type Tool,
  type ToolResult,
} from "../base";

export interface ConversationImage {
  id: string;
  name: string;
  kind?: string;
  path?: string;
  url?: string;
  turn?: number;
  notes?: string;
}

export type ReadConversationImage = (
  image: ConversationImage,
  focus: string | null,
  signal: AbortSignal,
) => Promise<string | null>;

function matches(image: ConversationImage, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  return (
    image.id.toLowerCase() === needle ||
    image.name.toLowerCase() === needle ||
    (image.path ?? "").toLowerCase() === needle ||
    (image.path ?? "").toLowerCase().endsWith(needle) ||
    image.name.toLowerCase().includes(needle)
  );
}

export function viewImageTool(options: {
  images: ConversationImage[];
  readImage?: ReadConversationImage;
}): Tool {
  return {
    spec: {
      name: "view_image",
      description:
        "Read an image uploaded in this conversation. Use it when the supplied image notes are missing or the user asks for a specific detail. Returns text notes; do not use bash or Python to inspect images.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["file"],
        properties: {
          file: {
            type: "string",
            description: "Image name, id or sandbox path.",
          },
          focus: {
            type: "string",
            description: "Optional specific detail to look for.",
          },
        },
      },
      parallelSafe: true,
      risk: "read",
      readOnly: true,
      defaultTimeoutS: 30,
      maxOutputChars: 8_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const query = stringArg(args, "file") || stringArg(args, "path") || "";
      const focus = stringArg(args, "focus");
      if (!query.trim()) {
        return failure(
          `Which image? Available: ${
            options.images.map((image) => image.name).join(", ") || "none"
          }.`,
        );
      }
      const image = options.images.find((entry) => matches(entry, query));
      if (!image) {
        return failure(
          `No image matches "${query}". Available: ${
            options.images.map((entry) => entry.name).join(", ") || "none"
          }.`,
        );
      }
      if (!focus?.trim() && image.notes?.trim()) {
        return success(`Image: ${image.name}\n${image.notes.trim()}`);
      }
      if (!options.readImage) {
        return failure("Image reading is not available in this turn.");
      }
      const notes = await options.readImage(image, focus?.trim() || null, ctx.signal);
      if (!notes?.trim()) {
        return failure(
          `The image "${image.name}" could not be read. Say that this specific image was unreadable; do not claim you cannot analyse images in general.`,
        );
      }
      return success(`Image: ${image.name}\n${notes.trim()}`);
    },
  };
}
