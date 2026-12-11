import { z } from "zod";
import { parse } from "@openuidev/lang-core";

const seriesSchema = z.object({
  name: z.string().min(1).max(48),
  values: z.array(z.number()).min(1).max(12),
});

const chartSchema = z.object({
  type: z.enum(["line", "bar", "area", "pie"]),
  title: z.string().min(1).max(80),
  subtitle: z.string().max(120).optional(),
  labels: z.array(z.string().min(1).max(32)).min(1).max(12),
  series: z.array(seriesSchema).min(1).max(4),
  xLabel: z.string().max(32).optional(),
  yLabel: z.string().max(32).optional(),
});

const kpiSchema = z.object({
  label: z.string().min(1).max(48),
  value: z.string().min(1).max(32),
  subtext: z.string().max(80).optional(),
  trend: z
    .object({
      direction: z.enum(["up", "down", "flat"]),
      value: z.number().optional(),
    })
    .optional(),
});

const tableSchema = z.object({
  title: z.string().min(1).max(80),
  subtitle: z.string().max(120).optional(),
  columns: z
    .array(
      z.object({
        label: z.string().min(1).max(48),
        type: z.enum(["text", "number"]).optional(),
      }),
    )
    .min(1)
    .max(6),
  rows: z.array(z.array(z.union([z.string(), z.number()]))).min(1).max(12),
});

const listSchema = z.object({
  title: z.string().min(1).max(80),
  subtitle: z.string().max(120).optional(),
  items: z
    .array(
      z.object({
        title: z.string().min(1).max(120),
        subtitle: z.string().max(160).optional(),
      }),
    )
    .min(1)
    .max(10),
});

export const visualSpecSchema = z
  .object({
    title: z.string().min(1).max(80),
    subtitle: z.string().max(120).optional(),
    kpis: z.array(kpiSchema).min(1).max(4).optional(),
    charts: z.array(chartSchema).min(1).max(2).optional(),
    table: tableSchema.optional(),
    list: listSchema.optional(),
  })
  .refine((value) => Boolean(value.kpis || value.charts || value.table || value.list), {
    message: "At least one visual section is required.",
  });

export type VisualSpec = z.infer<typeof visualSpecSchema>;

export const VISUAL_JSON_PROMPT = [
  "You are building a visual dashboard. Return only JSON, with no Markdown fences and no prose.",
  'Shape: {"title":"...","subtitle":"...","kpis":[{"label":"...","value":"...","subtext":"...","trend":{"direction":"up|down|flat","value":12}}],"charts":[{"type":"line|bar|area|pie","title":"...","subtitle":"...","labels":["..."],"series":[{"name":"...","values":[1,2,3]}],"xLabel":"...","yLabel":"..."}],"table":{"title":"...","columns":[{"label":"...","type":"text|number"}],"rows":[["...",1]]},"list":{"title":"...","items":[{"title":"...","subtitle":"..."}]}}',
  "Use 3 or 4 KPIs, 1 or 2 charts, and one table or list. Keep charts to 12 points or fewer, tables to 6 columns and 12 rows or fewer.",
  "Use only data supplied by the user or the conversation. If no data was supplied, use clearly illustrative numbers.",
  "Never invent a source or a live figure. Do not include a chart if there is no useful data for it.",
].join(" ");

function q(value: string): string {
  return JSON.stringify(value);
}

function trendObject(trend: { direction: "up" | "down" | "flat"; value?: number }): string {
  const parts = [`direction: ${q(trend.direction)}`];
  if (typeof trend.value === "number") parts.push(`value: ${trend.value}`);
  return `{ ${parts.join(", ")} }`;
}

function slug(value: string, fallback: string): string {
  const clean = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return clean || fallback;
}

export function compileVisualSpec(spec: VisualSpec): { source: string; ok: boolean; error?: string } {
  const lines: string[] = [];
  const definitions: string[] = [];
  const rootChildren: string[] = [];

  lines.push(`header = InlineHeader(${q(spec.title)}, ${q(spec.subtitle ?? "")})`);
  rootChildren.push("header");

  if (spec.kpis && spec.kpis.length > 0) {
    const items: string[] = [];
    spec.kpis.forEach((kpi, index) => {
      const key = `kpi${index}`;
      const top = `${key}_top`;
      const metric = `${key}_metric`;
      const icon = ["circle-dollar-sign", "target", "users", "chart-line"][index] ?? "circle";
      const category = ["finance", "tools", "people", "analytics"][index] ?? "general";
      definitions.push(
        `${top} = IconText(Icon(${q(icon)}, ${q(category)}), "neutral", "m", ${q(kpi.label)}, ${q(kpi.subtext ?? "")}, false, "vertical")`,
      );
      definitions.push(
        `${metric} = MetricIndicatorInline(${q(kpi.value)}, ${q(kpi.subtext ?? "")}${
          kpi.trend ? `, ${trendObject(kpi.trend)}` : ""
        })`,
      );
      definitions.push(
        `${key} = OverviewCardItem(${q(slug(kpi.label, `kpi_${index}`))}, ${top}, ${metric})`,
      );
      items.push(key);
    });
    lines.push(`kpis = OverviewCardBlock([${items.join(", ")}], "grid", true)`);
    rootChildren.push("kpis");
    lines.push(...definitions.splice(0, definitions.length));
  }

  if (spec.charts && spec.charts.length > 0) {
    const chartCards: string[] = [];
    spec.charts.forEach((chart, index) => {
      const key = `chart${index}`;
      const card = `${key}_card`;
      const header = `${key}_header`;
      const labels = `${key}_labels`;
      definitions.push(`${labels} = [${chart.labels.map(q).join(", ")}]`);
      definitions.push(`${header} = CardHeader(${q(chart.title)}, ${q(chart.subtitle ?? "")})`);
      if (chart.type === "pie") {
        const values = chart.series[0]?.values ?? [];
        definitions.push(
          `${key} = PieChart(${labels}, [${values.join(", ")}], "donut")`,
        );
      } else if (chart.type === "bar") {
        const series = chart.series
          .map(
            (entry, seriesIndex) =>
              `series${index}_${seriesIndex} = Series(${q(entry.name)}, [${entry.values.join(", ")}])`,
          )
          .join("\n");
        definitions.push(series);
        const refs = chart.series
          .map((_, seriesIndex) => `series${index}_${seriesIndex}`)
          .join(", ");
        definitions.push(
          `${key} = BarChart(${labels}, [${refs}], "linear", ${q(chart.xLabel ?? "")}, ${q(chart.yLabel ?? "")}, 240)`,
        );
      } else if (chart.type === "area") {
        const series = chart.series
          .map(
            (entry, seriesIndex) =>
              `series${index}_${seriesIndex} = Series(${q(entry.name)}, [${entry.values.join(", ")}])`,
          )
          .join("\n");
        definitions.push(series);
        const refs = chart.series
          .map((_, seriesIndex) => `series${index}_${seriesIndex}`)
          .join(", ");
        definitions.push(
          `${key} = AreaChart(${labels}, [${refs}], "linear", ${q(chart.xLabel ?? "")}, ${q(chart.yLabel ?? "")}, 240)`,
        );
      } else {
        const series = chart.series
          .map(
            (entry, seriesIndex) =>
              `series${index}_${seriesIndex} = Series(${q(entry.name)}, [${entry.values.join(", ")}])`,
          )
          .join("\n");
        definitions.push(series);
        const refs = chart.series
          .map((_, seriesIndex) => `series${index}_${seriesIndex}`)
          .join(", ");
        definitions.push(
          `${key} = LineChart(${labels}, [${refs}], "linear", ${q(chart.xLabel ?? "")}, ${q(chart.yLabel ?? "")}, 240)`,
        );
      }
      definitions.push(`${card} = Card([${header}, ${key}])`);
      chartCards.push(card);
    });
    lines.push(...definitions.splice(0, definitions.length));
    if (chartCards.length === 1) {
      rootChildren.push(chartCards[0]);
    } else {
      lines.push(`charts = Stack([${chartCards.join(", ")}], "row", "m", "stretch", "start", true)`);
      rootChildren.push("charts");
    }
  }

  if (spec.table) {
    const table = spec.table;
    const cols = table.columns
      .map((column, index) => {
        const values = table.rows.map((row) => row[index] ?? "");
        const type = column.type === "number" ? "number" : "text";
        return `Col(${q(column.label)}, [${values
          .map((value) => (typeof value === "number" ? String(value) : q(String(value))))
          .join(", ")}], ${q(type)})`;
      })
      .join(", ");
    lines.push(`detailHeader = CardHeader(${q(table.title)}, ${q(table.subtitle ?? "")})`);
    lines.push(`detailTable = Table([${cols}])`);
    lines.push(`detailCard = Card([detailHeader, detailTable])`);
    rootChildren.push("detailCard");
  } else if (spec.list) {
    const items = spec.list.items
      .map(
        (item, index) =>
          `list${index} = ListItem(${q(item.title)}, ${q(item.subtitle ?? "")})`,
      )
      .join("\n");
    lines.push(items);
    lines.push(`listBlock = ListBlock([${spec.list.items.map((_, index) => `list${index}`).join(", ")}])`);
    lines.push(`listHeader = CardHeader(${q(spec.list.title)}, ${q(spec.list.subtitle ?? "")})`);
    lines.push(`listCard = Card([listHeader, listBlock])`);
    rootChildren.push("listCard");
  }

  lines.push(`root = Stack([${rootChildren.join(", ")}], "column", "l")`);
  const source = lines.join("\n");
  const validation = validateVisualSource(source);
  return validation.ok
    ? { source, ok: true }
    : { source, ok: false, error: validation.error };
}

const PARAM_MAP = new Map<string, { params: { name: string; required: boolean }[] }>([
  ["Stack", { params: [{ name: "children", required: true }, { name: "direction", required: false }, { name: "gap", required: false }, { name: "align", required: false }, { name: "justify", required: false }, { name: "wrap", required: false }] }],
  ["Card", { params: [{ name: "children", required: true }, { name: "variant", required: false }, { name: "direction", required: false }, { name: "gap", required: false }, { name: "align", required: false }, { name: "justify", required: false }, { name: "wrap", required: false }] }],
  ["CardHeader", { params: [{ name: "title", required: false }, { name: "subtitle", required: false }] }],
  ["InlineHeader", { params: [{ name: "heading", required: true }, { name: "description", required: false }] }],
  ["Table", { params: [{ name: "columns", required: true }] }],
  ["Col", { params: [{ name: "label", required: true }, { name: "data", required: true }, { name: "type", required: false }] }],
  ["ListBlock", { params: [{ name: "items", required: true }, { name: "variant", required: false }, { name: "size", required: false }] }],
  ["ListItem", { params: [{ name: "title", required: true }, { name: "subtitle", required: false }, { name: "image", required: false }, { name: "actionLabel", required: false }, { name: "action", required: false }] }],
  ["OverviewCardBlock", { params: [{ name: "items", required: true }, { name: "layout", required: false }, { name: "responsive", required: false }] }],
  ["OverviewCardItem", { params: [{ name: "id", required: false }, { name: "top", required: true }, { name: "bottom", required: true }] }],
  ["IconText", { params: [{ name: "icon", required: true }, { name: "iconVariant", required: false }, { name: "iconSize", required: false }, { name: "title", required: true }, { name: "subtitle", required: false }, { name: "bold", required: false }, { name: "layout", required: false }] }],
  ["MetricIndicatorInline", { params: [{ name: "value", required: true }, { name: "subtext", required: false }, { name: "trend", required: false }] }],
  ["Icon", { params: [{ name: "name", required: true }, { name: "category", required: false }] }],
  ["LineChart", { params: [{ name: "labels", required: true }, { name: "series", required: true }, { name: "variant", required: false }, { name: "xLabel", required: false }, { name: "yLabel", required: false }, { name: "height", required: false }] }],
  ["BarChart", { params: [{ name: "labels", required: true }, { name: "series", required: true }, { name: "variant", required: false }, { name: "xLabel", required: false }, { name: "yLabel", required: false }, { name: "height", required: false }] }],
  ["AreaChart", { params: [{ name: "labels", required: true }, { name: "series", required: true }, { name: "variant", required: false }, { name: "xLabel", required: false }, { name: "yLabel", required: false }, { name: "height", required: false }] }],
  ["PieChart", { params: [{ name: "labels", required: true }, { name: "values", required: true }, { name: "variant", required: false }] }],
  ["Series", { params: [{ name: "category", required: true }, { name: "values", required: true }] }],
]);

export function validateVisualSource(source: string): { ok: boolean; error?: string } {
  try {
    const result = parse(source, PARAM_MAP);
    if (!result.root) return { ok: false, error: "No root component." };
    if (result.meta.incomplete) return { ok: false, error: "Incomplete visual source." };
    if (result.meta.errors.length > 0) {
      return { ok: false, error: result.meta.errors[0]?.message ?? "Invalid visual props." };
    }
    if (result.meta.unresolved.length > 0) {
      return { ok: false, error: `Unresolved references: ${result.meta.unresolved.join(", ")}` };
    }
    if (result.meta.statementCount > 80) return { ok: false, error: "Visual source is too large." };
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Visual source could not be parsed.",
    };
  }
}

export function extractVisualJson(raw: string): VisualSpec | null {
  const clean = raw
    .replace(/^\s*```(?:json)?/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(clean.slice(start, end + 1));
  } catch {
    return null;
  }
  const result = visualSpecSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

export function visualFallbackMarkdown(spec: VisualSpec | null, title: string): string {
  if (!spec) return "";
  const lines: string[] = [`## ${spec.title}`];
  if (spec.subtitle) lines.push(spec.subtitle, "");
  if (spec.kpis && spec.kpis.length > 0) {
    lines.push("| Metric | Value |", "| --- | --- |");
    for (const kpi of spec.kpis) {
      lines.push(`| ${kpi.label} | ${kpi.value} |`);
    }
    lines.push("");
  }
  if (spec.charts && spec.charts.length > 0) {
    for (const chart of spec.charts) {
      lines.push(`### ${chart.title}`);
      lines.push(`| Label | ${chart.series.map((series) => series.name).join(" | ")} |`);
      lines.push(`| --- | ${chart.series.map(() => "---").join(" | ")} |`);
      chart.labels.forEach((label, index) => {
        lines.push(
          `| ${label} | ${chart.series
            .map((series) => series.values[index] ?? "")
            .join(" | ")} |`,
        );
      });
      lines.push("");
    }
  }
  if (spec.table) {
    lines.push(`### ${spec.table.title}`);
    lines.push(`| ${spec.table.columns.map((column) => column.label).join(" | ")} |`);
    lines.push(`| ${spec.table.columns.map(() => "---").join(" | ")} |`);
    for (const row of spec.table.rows) {
      lines.push(`| ${row.map((value) => String(value)).join(" | ")} |`);
    }
    lines.push("");
  }
  if (spec.list) {
    lines.push(`### ${spec.list.title}`);
    for (const item of spec.list.items) {
      lines.push(`- **${item.title}**${item.subtitle ? `: ${item.subtitle}` : ""}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim() || `## ${title}`;
}
