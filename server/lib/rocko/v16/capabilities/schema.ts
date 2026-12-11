import { Validator, type Schema } from "@cfworker/json-schema";
import type { PendingInputField } from "@shared/rocko-v16/events";

function schemaRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { type: "object", properties: {} };
}

export function validateArguments(
  parameters: Record<string, unknown>,
  args: Record<string, unknown>,
): { ok: true } | { ok: false; error: string } {
  try {
    const validator = new Validator(schemaRecord(parameters) as Schema, "2020-12", true);
    const result = validator.validate(args);
    if (result.valid) return { ok: true };
    const first = result.errors[0];
    return {
      ok: false,
      error: first
        ? `${first.instanceLocation || "arguments"} ${first.error}`.trim()
        : "The arguments do not match the action schema.",
    };
  } catch {
    return { ok: true };
  }
}

export function humanFieldLabel(name: string, schema: Record<string, unknown>): string {
  const title = typeof schema.title === "string" ? schema.title.trim() : "";
  if (title) return title;
  const description = typeof schema.description === "string" ? schema.description.trim() : "";
  if (description) {
    const first = description.split(/[.\n]/)[0]?.trim() ?? "";
    if (first) return first.slice(0, 80);
  }
  return name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function fieldType(schema: Record<string, unknown>): PendingInputField["type"] {
  const type = typeof schema.type === "string" ? schema.type : "";
  const format = typeof schema.format === "string" ? schema.format.toLowerCase() : "";
  if (format === "date") return "date";
  if (format === "date-time") return "datetime";
  if (format === "email") return "email";
  if (type === "integer" || type === "number") return "number";
  return "text";
}

export function missingInputFields(
  parameters: Record<string, unknown>,
  args: Record<string, unknown>,
): PendingInputField[] {
  const schema = schemaRecord(parameters);
  const properties =
    schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
      ? (schema.properties as Record<string, unknown>)
      : {};
  const required = Array.isArray(schema.required)
    ? schema.required.filter((value): value is string => typeof value === "string")
    : [];
  const fields: PendingInputField[] = [];
  for (const name of required) {
    const value = args[name];
    if (value !== undefined && value !== null && value !== "") continue;
    const property =
      properties[name] && typeof properties[name] === "object" && !Array.isArray(properties[name])
        ? (properties[name] as Record<string, unknown>)
        : {};
    const type = fieldType(property);
    if (type === "text" && (property.type === "object" || property.type === "array")) {
      continue;
    }
    const enumValues = Array.isArray(property.enum)
      ? property.enum.filter((entry): entry is string => typeof entry === "string")
      : [];
    fields.push({
      name,
      label: humanFieldLabel(name, property),
      type: enumValues.length > 0 ? "select" : type,
      required: true,
      ...(enumValues.length > 0 ? { options: enumValues.slice(0, 20) } : {}),
      ...(typeof property.description === "string"
        ? { description: property.description.slice(0, 200) }
        : {}),
    });
    if (fields.length >= 8) break;
  }
  return fields;
}

export function confirmationFields(
  args: Record<string, unknown>,
): { label: string; value: string }[] {
  const fields: { label: string; value: string }[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (fields.length >= 10) break;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      const text = String(value).trim();
      if (!text || text.length > 300) continue;
      fields.push({
        label: humanFieldLabel(key, {}),
        value: text,
      });
      continue;
    }
    if (Array.isArray(value)) {
      const text = value
        .map((entry) =>
          typeof entry === "string"
            ? entry
            : entry && typeof entry === "object"
              ? String(
                  (entry as Record<string, unknown>).email ??
                    (entry as Record<string, unknown>).name ??
                    "",
                )
              : "",
        )
        .filter(Boolean)
        .join(", ");
      if (text) {
        fields.push({
          label: humanFieldLabel(key, {}),
          value: text.slice(0, 300),
        });
      }
    }
  }
  return fields;
}
