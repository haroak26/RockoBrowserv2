import type { CodeSearchHit } from "../../../shared/rocko-code/types";

/**
 * Parse the output of a recursive `grep` into structured hits. The grep runs
 * inside the workspace sandbox, so the shape is `path:line:text`.
 */
export function parseSearchOutput(output: string, limit = 200): CodeSearchHit[] {
  const results: CodeSearchHit[] = [];
  for (const line of output.split("\n")) {
    if (!line) continue;
    const match = /^(.+?):(\d+):(.*)$/.exec(line);
    if (!match) continue;
    const path = (match[1] ?? "").replace(/^\.\//, "");
    const lineNumber = Number.parseInt(match[2] ?? "", 10);
    if (!path || !Number.isFinite(lineNumber)) continue;
    results.push({
      path,
      line: lineNumber,
      text: (match[3] ?? "").slice(0, 500),
    });
    if (results.length >= limit) break;
  }
  return results;
}
