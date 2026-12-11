import type { ConnectorRegistry } from "../connectors/registry";
import type { HarnessToolSpec, Tool } from "./base";

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  constructor(private readonly connectors?: ConnectorRegistry) {}

  register(tool: Tool): this {
    this.tools.set(tool.spec.name, tool);
    return this;
  }

  registerAll(tools: Tool[]): this {
    for (const tool of tools) this.register(tool);
    return this;
  }

  get(name: string): Tool | undefined {
    return (
      this.tools.get(name) ??
      this.connectors?.loadedTools().find((tool) => tool.spec.name === name)
    );
  }

  has(name: string): boolean {
    return Boolean(this.get(name));
  }

  names(): string[] {
    return this.tools.keys().toArray();
  }

  specs(): HarnessToolSpec[] {
    const builtin = [...this.tools.values()].map((tool) => tool.spec);
    const loaded = this.connectors?.loadedTools().map((tool) => tool.spec) ?? [];
    const seen = new Set(builtin.map((spec) => spec.name));
    return [...builtin, ...loaded.filter((spec) => !seen.has(spec.name))];
  }

  catalog(): { name: string; description: string }[] {
    return this.specs().map((spec) => ({
      name: spec.name,
      description: spec.description.split("\n")[0]?.slice(0, 160) ?? "",
    }));
  }
}

function recordObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function matchesType(expected: unknown, value: unknown): boolean {
  if (Array.isArray(expected)) {
    return expected.some((entry) => matchesType(entry, value));
  }
  switch (expected) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return Boolean(recordObject(value));
    case "null":
      return value === null;
    default:
      return true;
  }
}

function typeName(value: unknown): string {
  if (Array.isArray(value)) return "an array";
  if (value === null) return "null";
  return typeof value;
}

/** Minimal JSON-schema check for tool arguments. */
export function validateArguments(
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
  options: { strict?: boolean } = {},
): string | null {
  const type = schema.type;
  if (type === "object" || !type) {
    const required = Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [];
    for (const key of required) {
      if (args[key] === undefined || args[key] === null) {
        return `Missing required argument "${key}".`;
      }
    }
    const properties =
      schema.properties && typeof schema.properties === "object"
        ? (schema.properties as Record<string, Record<string, unknown>>)
        : {};
    const hasProperties = Object.keys(properties).length > 0;
    for (const [key, value] of Object.entries(args)) {
      const definition = properties[key];
      if (!definition) {
        if (
          schema.additionalProperties === false ||
          (options.strict && hasProperties)
        ) {
          return `Unknown argument "${key}". Use only these fields: ${Object.keys(
            properties,
          ).join(", ")}.`;
        }
        continue;
      }
      const expected = definition.type;
      if (expected !== undefined && !matchesType(expected, value)) {
        return `Argument "${key}" must be ${typeName(
          Array.isArray(expected) ? expected[0] : expected,
        )}.`;
      }
      if (Array.isArray(definition.enum) && !definition.enum.includes(value)) {
        return `Argument "${key}" must be one of: ${definition.enum.join(", ")}.`;
      }
      if (Array.isArray(value) && definition.type === "array") {
        const items = recordObject(definition.items);
        if (items) {
          const itemType = items.type;
          const itemEnum = Array.isArray(items.enum) ? items.enum : null;
          for (const [index, item] of value.entries()) {
            if (itemType !== undefined && !matchesType(itemType, item)) {
              return `Argument "${key}" item ${index + 1} must be ${typeName(
                Array.isArray(itemType) ? itemType[0] : itemType,
              )}.`;
            }
            if (itemEnum && !itemEnum.includes(item)) {
              return `Argument "${key}" item ${index + 1} must be one of: ${itemEnum.join(
                ", ",
              )}.`;
            }
          }
        }
      }
    }
    return null;
  }
  return null;
}
