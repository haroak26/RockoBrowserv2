import type { PipelineContext } from "../shared/types";
import type { ToolRegistry, ToolRunContext, ToolSpec } from "../v11/engine/types";
import type { Artifact, ArtifactResult, ArtifactSetup } from "./artifacts";
import {
  directToolAvailable,
  executeComposio,
  isActive,
  isComposioRouter,
  manageComposioConnection,
  searchComposio,
} from "./connectors";

const SLIDE_INTENT =
  /\b(?:slides?|slide\s*deck|deck|presentation|powerpoint|pptx|keynote)\b/i;
const CREATE_SLIDE =
  /\b(?:make|create|generate|build|turn|convert|import|design|prepare|draft|put\s+together)\b/i;
const EXISTING_SLIDE =
  /\b(?:open|edit|update|find|read|show|review)\b[\s\S]{0,40}\b(?:existing|my|the)\b/i;

export function isSlideRequest(message: string): boolean {
  return SLIDE_INTENT.test(message) && CREATE_SLIDE.test(message) && !EXISTING_SLIDE.test(message);
}

function deckSource(message: string): string {
  const colon = message.indexOf(":");
  if (colon > 0 && message.length - colon > 40) return message.slice(colon + 1).trim();
  return message.trim();
}

function deckTitle(message: string): string {
  const source = deckSource(message);
  const firstLine = source
    .split(/\n/)
    .map((line) => line.replace(/^[#*\-\d.\s]+/, "").trim())
    .find((line) => line.length > 8);
  return (firstLine ?? "Presentation").slice(0, 80);
}

function slideCount(message: string): number {
  const match = /(\d{1,2})\s*(?:slide|page)/i.exec(message) ?? /(\d{1,2})[- ]slide/i.exec(message);
  const count = match ? Number.parseInt(match[1] ?? "", 10) : 8;
  return Number.isFinite(count) ? Math.min(20, Math.max(3, count)) : 8;
}

function audience(message: string): string {
  const match = /for\s+((?:the\s+)?[a-z][a-z\s-]{2,40}?)(?:[.,;]|$)/i.exec(message);
  return (match?.[1] ?? "a general business audience").trim();
}

interface FoundUrl {
  key: string;
  url: string;
}

function flatten(value: unknown, out: FoundUrl[], depth = 0): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        flatten(JSON.parse(trimmed), out, depth + 1);
      } catch {
        // Keep raw strings below.
      }
    }
    for (const match of trimmed.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) {
      out.push({ key: "", url: match[0].replace(/[),.;]+$/, "") });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) flatten(entry, out, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string" && /^https?:\/\//i.test(entry.trim())) {
      out.push({ key: key.toLowerCase(), url: entry.trim() });
    } else {
      flatten(entry, out, depth + 1);
    }
  }
}

function urls(value: unknown, text: string): FoundUrl[] {
  const out: FoundUrl[] = [];
  flatten(value, out);
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) {
    out.push({ key: "", url: match[0].replace(/[),.;]+$/, "") });
  }
  const seen = new Set<string>();
  return out.filter((entry) => {
    if (seen.has(entry.url)) return false;
    seen.add(entry.url);
    return true;
  });
}

function pickUrl(found: FoundUrl[], patterns: RegExp[], exclude: RegExp[] = []): string | undefined {
  const excluded = new Set<string>();
  for (const pattern of exclude) {
    for (const entry of found) {
      if (pattern.test(entry.url) || pattern.test(entry.key)) excluded.add(entry.url);
    }
  }
  for (const pattern of patterns) {
    const match = found.find(
      (entry) => !excluded.has(entry.url) && (pattern.test(entry.url) || pattern.test(entry.key)),
    );
    if (match) return match.url;
  }
  return undefined;
}

function templateKey(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return templateKey(JSON.parse(trimmed), depth + 1);
      } catch {
        return null;
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const key = templateKey(entry, depth + 1);
      if (key) return key;
    }
    return null;
  }
  if (typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const name of ["template_key", "templateKey", "key", "slug", "id"]) {
    const entry = record[name];
    if (typeof entry === "string" && entry.trim().length > 1) return entry.trim();
  }
  for (const entry of Object.values(record)) {
    const key = templateKey(entry, depth + 1);
    if (key) return key;
  }
  return null;
}

function importedLink(value: unknown, text: string): { nativeUrl?: string; embedUrl?: string } {
  const found = urls(value, text);
  const webView = pickUrl(found, [/webviewlink/i, /web_view_link/i, /docs\.google\.com\/presentation/i]);
  const idMatch =
    /"id"\s*:\s*"([A-Za-z0-9_-]{10,})"/.exec(text) ??
    /"file_id"\s*:\s*"([A-Za-z0-9_-]{10,})"/.exec(text) ??
    /\/d\/([A-Za-z0-9_-]{10,})/.exec(webView ?? "");
  const id = idMatch?.[1];
  if (webView) {
    return {
      nativeUrl: webView,
      ...(id ? { embedUrl: `https://docs.google.com/presentation/d/${id}/embed?start=false&loop=false&delayms=3000` } : {}),
    };
  }
  if (id) {
    return {
      nativeUrl: `https://docs.google.com/presentation/d/${id}/edit`,
      embedUrl: `https://docs.google.com/presentation/d/${id}/embed?start=false&loop=false&delayms=3000`,
    };
  }
  return {};
}

function note(ctx: PipelineContext, text: string): void {
  ctx.write({ type: "commentary", text });
}

function setupArtifact(setup: ArtifactSetup): Artifact {
  return {
    id: `slides-${Date.now()}`,
    kind: "slides",
    title: "Presentation",
    provider: "MagicSlides",
    status: "failed",
    setup,
    message: setup.reason,
  };
}

export async function runSlidesWorkflow(input: {
  latest: string;
  tools: ToolRegistry;
  specs: ToolSpec[];
  toolContext: ToolRunContext;
  ctx: PipelineContext;
  hasConnectors: boolean;
}): Promise<ArtifactResult> {
  const source = deckSource(input.latest);
  const title = deckTitle(input.latest);
  const count = slideCount(input.latest);
  const directMagic =
    directToolAvailable(input.specs, "MAGICSLIDES_GENERATE_PRESENTATION") ||
    directToolAvailable(input.specs, "MAGICSLIDES_GENERATE_PRESENTATION_WITH_TEMPLATE");
  const router = isComposioRouter(input.specs);

  if (!directMagic && !router) {
    const setup: ArtifactSetup = {
      toolkit: "magicslides",
      name: "MagicSlides",
      reason: "MagicSlides is needed to generate the deck. Connect it in Connectors.",
      url: "/build/connectors",
    };
    input.ctx.write({ type: "connector_setup", toolkit: setup.toolkit, name: setup.name, reason: setup.reason, url: setup.url });
    const artifact = setupArtifact(setup);
    input.ctx.write({ type: "artifact", artifact });
    return {
      handled: true,
      setup,
      artifact,
      answer:
        "I can generate this deck with MagicSlides, but it is not connected yet. Open Connectors, connect MagicSlides, and send the request again. I will then generate the deck and either import it into Google Slides or preview it here.",
    };
  }

  const search = router
    ? await searchComposio(
        input.tools,
        input.toolContext,
        input.specs,
        "Generate a presentation from source content with MagicSlides and import it into Google Slides",
      )
    : null;

  const magicActive = directMagic || (search ? isActive(search, "magicslides") : false);
  const slidesActive = search ? isActive(search, "googleslides") || isActive(search, "googlesuper") : false;
  const driveActive = search ? isActive(search, "googledrive") || isActive(search, "googlesuper") : false;

  if (!magicActive) {
    const managed = router
      ? await manageComposioConnection(input.tools, input.toolContext, input.specs, "magicslides", "add")
      : null;
    const setup: ArtifactSetup = {
      toolkit: "magicslides",
      name: "MagicSlides",
      reason: "MagicSlides needs to be connected before I can generate the deck.",
      ...(managed?.redirectUrl ? { url: managed.redirectUrl } : { url: "/build/connectors" }),
    };
    input.ctx.write({ type: "connector_setup", toolkit: setup.toolkit, name: setup.name, reason: setup.reason, url: setup.url });
    const artifact = setupArtifact(setup);
    input.ctx.write({ type: "artifact", artifact });
    return {
      handled: true,
      setup,
      artifact,
      answer:
        "MagicSlides needs to be connected before I can generate this deck. Use the connection card below, then send the request again. I will generate the deck and bring it back here.",
    };
  }

  const artifact: Artifact = {
    id: `slides-${Date.now()}`,
    kind: "slides",
    title,
    provider: "MagicSlides",
    status: "generating",
    importTarget: slidesActive && driveActive ? "Google Slides" : null,
  };
  input.ctx.write({ type: "artifact", artifact });
  note(
    input.ctx,
    `I’ll generate the ${count}-slide deck in MagicSlides from your content now. This usually takes 30 to 60 seconds.`,
  );

  let template: string | null = null;
  if (router || directToolAvailable(input.specs, "MAGICSLIDES_LIST_TEMPLATES")) {
    const listed = await executeComposio(
      input.tools,
      input.toolContext,
      input.specs,
      "MAGICSLIDES_LIST_TEMPLATES",
      { mode: "proslides" },
    );
    if (listed) template = templateKey(listed.data ?? listed.text);
  }

  const generationArgs: Record<string, unknown> = {
    topic: source.slice(0, 8_000),
    slides: count,
    language: "en",
    include_images: true,
    presentation_for: audience(input.latest),
    presentation_tone: "professional",
    presentation_type: "business",
  };
  const generated = template
    ? await executeComposio(
        input.tools,
        input.toolContext,
        input.specs,
        "MAGICSLIDES_GENERATE_PRESENTATION_WITH_TEMPLATE",
        { ...generationArgs, template_key: template },
      )
    : await executeComposio(
        input.tools,
        input.toolContext,
        input.specs,
        "MAGICSLIDES_GENERATE_PRESENTATION",
        generationArgs,
      );

  if (!generated || !generated.ok) {
    artifact.status = "failed";
    artifact.message = "MagicSlides did not finish the deck.";
    input.ctx.write({ type: "artifact", artifact });
    return {
      handled: true,
      artifact,
      answer:
        "MagicSlides could not finish the deck this time. Nothing was created. Try again in a moment, or give me a shorter source text to work from.",
    };
  }

  const found = urls(generated.data, generated.text);
  const pptxUrl = pickUrl(found, [/pptx/i, /powerpoint/i]);
  const previewUrl = pickUrl(found, [/preview/i, /editor/i, /presentationurl/i, /https:\/\/.*magicslides/i], [/pptx/i, /pdf/i]);
  const pdfUrl = pickUrl(found, [/pdf/i]);
  artifact.previewUrl = previewUrl;
  artifact.editorUrl = previewUrl;
  artifact.downloadUrl = pptxUrl ?? pdfUrl;
  artifact.status = "preview";
  artifact.message = driveActive && slidesActive ? "Generated. Importing into Google Slides." : "Generated in MagicSlides.";
  input.ctx.write({ type: "artifact", artifact });

  if (pptxUrl && slidesActive && driveActive) {
    note(input.ctx, "The deck is generated. I’ll import it into Google Slides now.");
    artifact.status = "importing";
    input.ctx.write({ type: "artifact", artifact });
    const imported = await executeComposio(
      input.tools,
      input.toolContext,
      input.specs,
      "GOOGLEDRIVE_UPLOAD_FROM_URL",
      {
        source_url: pptxUrl,
        name: `${title}.pptx`,
        mime_type: "application/vnd.google-apps.presentation",
      },
    );
    if (imported?.ok) {
      const link = importedLink(imported.data, imported.text);
      if (link.nativeUrl) {
        artifact.status = "ready";
        artifact.nativeUrl = link.nativeUrl;
        artifact.embedUrl = link.embedUrl;
        artifact.importTarget = "Google Slides";
        artifact.message = "Imported into Google Slides.";
        input.ctx.write({ type: "artifact", artifact });
        return {
          handled: true,
          artifact,
          answer:
            "Your deck is ready in Google Slides. The preview below opens the imported presentation. I also kept the MagicSlides version in case you want the original design file.",
        };
      }
    }
    artifact.status = "preview";
    artifact.message = "Generated in MagicSlides. The Google Slides import did not complete.";
    input.ctx.write({ type: "artifact", artifact });
    return {
      handled: true,
      artifact,
      answer:
        "The deck is ready in MagicSlides, but the Google Slides import did not complete. You can preview it below, open it from MagicSlides, or retry the import.",
    };
  }

  if (pptxUrl && slidesActive && !driveActive) {
    artifact.setup = {
      toolkit: "googledrive",
      name: "Google Drive",
      reason: "Google Drive is needed to import the MagicSlides deck into Google Slides.",
      url: "/build/connectors",
    };
    input.ctx.write({
      type: "connector_setup",
      toolkit: "googledrive",
      name: "Google Drive",
      reason: artifact.setup.reason,
      url: artifact.setup.url,
    });
    input.ctx.write({ type: "artifact", artifact });
    return {
      handled: true,
      artifact,
      answer:
        "The deck is ready in MagicSlides and previewed below. Connect Google Drive and I can import it into Google Slides automatically.",
    };
  }

  if (pptxUrl && !slidesActive) {
    artifact.setup = {
      toolkit: "googleslides",
      name: "Google Slides",
      reason: "Connect Google Slides to carry this deck into your Google account.",
      url: "/build/connectors",
    };
    input.ctx.write({
      type: "connector_setup",
      toolkit: "googleslides",
      name: "Google Slides",
      reason: artifact.setup.reason,
      url: artifact.setup.url,
    });
    input.ctx.write({ type: "artifact", artifact });
    return {
      handled: true,
      artifact,
      answer:
        "The deck is ready in MagicSlides and previewed below. Connect Google Slides to carry it into your Google account.",
    };
  }

  return {
    handled: true,
    artifact,
    answer: "The deck is ready in MagicSlides. Preview it below, or open it in the editor to make changes.",
  };
}
