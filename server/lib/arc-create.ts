import {
  defaultWaitlistConfig,
  normalizeWaitlistConfig,
  normalizeWaitlistTemplate,
  waitlistConfigSchema,
  type WaitlistConfig,
} from "@shared/waitlist";
import { runModel } from "./community/ai";

/**
 * Arc Create turns one short brief into a complete waitlist draft. The model
 * only proposes copy and design tokens; this module merges the reply onto the
 * template defaults, normalises it and validates the result before it can be
 * created.
 */

export type ArcCreateBrief = {
  prompt: string;
  brandColor?: string;
  brandName?: string;
};

export type ArcCreateDraft = {
  name: string;
  template: WaitlistConfig["template"];
  config: WaitlistConfig;
};

const MODEL_DEFAULT = "lfm3-1.7b";

function modelId(): string {
  return (
    (process.env.ARC_CREATE_MODEL || process.env.AUTO_LIST_MODEL || "").trim() ||
    MODEL_DEFAULT
  );
}

function debugEnabled(): boolean {
  return Boolean(process.env.ARC_CREATE_DEBUG || process.env.AUTO_LIST_DEBUG);
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const SYSTEM = [
  "You are Arc, Rocko's AI agent.",
  "Arc Create builds one polished waitlist from the maker's brief.",
  "Infer the audience, promise and tone from the brief. Never ask questions.",
  "Reply with ONLY a JSON object, no markdown, using this shape:",
  '{"name":"waitlist name (max 60 chars)","template":"round|launch|studio",',
  '"brand":{"accent":"#RRGGBB","button":"#RRGGBB","background":"#RRGGBB|null",',
  '"colors":{"headline":"#RRGGBB","subheadline":"#RRGGBB","note":"#RRGGBB","count":"#RRGGBB","button":"#RRGGBB"},',
  '"font":"inter|dm-sans|jakarta|manrope|sora|instrument-serif|playfair|fraunces|space-grotesk|jetbrains-mono",',
  '"bodyFont":"same values","headingWeight":"medium|semibold","radius":"sharp|soft|round","align":"left|center"},',
  '"content":{"eyebrow":"short label or empty","headline":"max 140 chars","subheadline":"max 400 chars","ctaLabel":"max 40 chars","note":"max 200 chars"},',
  '"sections":[{"type":"text|features|faq|quote|steps|stats|testimonials|image|cta|footer",',
  '"heading":"max 90 chars","body":"max 600 chars","attribution":"","role":"",',
  '"items":[{"title":"max 90 chars","body":"max 400 chars","role":""}]}],',
  '"form":{"fields":[{"key":"name","label":"Full name","type":"text|email|url|select|longtext","required":false,"placeholder":"Your name"}],"showCount":true},',
  '"flow":{"enabled":false,"pages":[{"id":"page-1","kind":"welcome|question|final","eyebrow":"","title":"","body":"","fieldKeys":[],"ctaLabel":"","note":"","optional":false}],"progress":"bar|count|none","backButton":true},',
  '"success":{"headline":"You\'re on the list","body":"max 400 chars","showReferral":true}}',
  "Rules:",
  "- The email field is always required and must have key \"email\".",
  "- Field keys use lowercase letters, numbers and underscores; page ids and section ids use lowercase letters, numbers and hyphens.",
  "- Give 2 to 4 sections that fit the product; do not invent fake customer quotes, logos or numbers.",
  "- Keep the copy concrete, warm and concise. Never use all-caps labels.",
  "- Prefer template studio for calm, editorial products; launch for split product pages; round for a classic centred card.",
  "- Use colours that harmonise with the maker's brand colour. Only use 6-digit hex values.",
  "- If a flow makes the page better, enable it with 2 or 3 pages and reference real field keys.",
].join("\n");

export async function generateArcCreateDraft(
  brief: ArcCreateBrief,
): Promise<ArcCreateDraft | null> {
  const prompt = [
    `Brief: ${brief.prompt}`,
    brief.brandColor ? `Brand colour: ${brief.brandColor}.` : "",
    brief.brandName ? `Workspace brand: ${brief.brandName}.` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const raw = await runModel(modelId(), SYSTEM, prompt, 30_000, 8_192);
  if (!raw) {
    if (debugEnabled()) console.error("[arc-create] model returned nothing");
    return null;
  }
  const parsed = parseJsonObject(raw);
  if (!parsed) {
    if (debugEnabled()) console.error("[arc-create] unparseable reply", raw.slice(0, 2000));
    return null;
  }

  const requested = normalizeWaitlistTemplate(parsed.template);
  const template = requested === "custom" ? "studio" : requested;
  const name = String(parsed.name ?? "")
    .trim()
    .slice(0, 60) || "Early access";
  const merged = {
    ...defaultWaitlistConfig(template),
    ...parsed,
    template,
    brand: {
      ...defaultWaitlistConfig(template).brand,
      ...(typeof parsed.brand === "object" && parsed.brand ? parsed.brand : {}),
    },
    form: {
      ...defaultWaitlistConfig(template).form,
      ...(typeof parsed.form === "object" && parsed.form ? parsed.form : {}),
    },
  };
  const config = normalizeWaitlistConfig(merged, template, name);

  // Repair ids and keys the model may have written with spaces.
  config.sections = config.sections.map((section, index) => ({
    ...section,
    id:
      section.id
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || `section-${index}`,
  }));
  const seenKeys = new Set<string>();
  const fields = config.form.fields.map((field, index) => {
    const base = field.key
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^[^a-z]+/, "")
      .slice(0, 40) || `field_${index}`;
    let key = base;
    let suffix = 2;
    while (seenKeys.has(key)) key = `${base.slice(0, 36)}_${suffix++}`;
    seenKeys.add(key);
    return { ...field, key };
  });
  const emailIndex = fields.findIndex(
    (field) => field.key === "email" || field.type === "email",
  );
  if (emailIndex >= 0) {
    fields[emailIndex] = { ...fields[emailIndex], type: "email", required: true };
  } else {
    fields.unshift({
      key: "email",
      label: "Email",
      type: "email",
      required: true,
      placeholder: "you@company.com",
    });
  }
  config.form.fields = fields.slice(0, 12);

  const validated = waitlistConfigSchema.safeParse(config);
  if (!validated.success) {
    if (debugEnabled()) {
      console.error("[arc-create] invalid config", JSON.stringify(validated.error.issues, null, 2));
      console.error("[arc-create] reply", JSON.stringify(parsed, null, 2));
    }
    return null;
  }
  return { name, template, config };
}
