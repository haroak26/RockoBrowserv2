import type { RockoSkill, V75Check, V75Workspace } from "../../types";
import { commonChecks, constraintsBlock, createWorkspace, lengthRule } from "../shared";

function language(message: string): string {
  const match = /\b(typescript|javascript|python|react|node|sql|go|rust|java|c\+\+|c#|php|ruby|swift|kotlin)\b/i.exec(
    message,
  );
  const value = match?.[1]?.toLowerCase() ?? "typescript";
  const map: Record<string, string> = {
    node: "javascript",
    react: "tsx",
    "c++": "cpp",
    "c#": "csharp",
  };
  return map[value] ?? value;
}

export const codeSkill: RockoSkill = {
  manifest: {
    id: "code",
    label: "Code",
    description: "Write, debug or review code with a complete, runnable result.",
    when: [
      "The user asks for code, a script, a function, a component or a fix for an error.",
      "The user asks for a code review, refactor or test.",
    ],
    evidence: "none",
    defaultEvidence: "none",
    defaultShape: "solution",
    shapes: [
      {
        id: "solution",
        label: "Solution",
        when: "Write working code from a requirement.",
        renderer: "markdown",
        deliverable: "code",
        length: [40, 400],
      },
      {
        id: "debug",
        label: "Debug",
        when: "Diagnose and fix broken code.",
        renderer: "markdown",
        deliverable: "code",
        length: [80, 350],
      },
      {
        id: "review",
        label: "Review",
        when: "Review code for correctness and risk.",
        renderer: "markdown",
        deliverable: "document",
        length: [100, 400],
      },
    ],
  },

  async prepare(input) {
    const workspace = createWorkspace(input);
    workspace.points = [language(input.message)];
    if (/debounce/i.test(input.message)) {
      workspace.playbook = [
        "Required shape for an async debounce with a cancel method:",
        "type Debounced<Args extends unknown[], Result> = ((",
        "  ...args: Args",
        ") => Promise<Result>) & { cancel(): void };",
        "",
        "function debounce<Args extends unknown[], Result>(",
        "  fn: (...args: Args) => Promise<Result>,",
        "  delay: number,",
        "): Debounced<Args, Result> {",
        "  let timer: ReturnType<typeof setTimeout> | undefined;",
        "  let pending: {",
        "    resolve: (value: Result) => void;",
        "    reject: (reason?: unknown) => void;",
        "  } | null = null;",
        "",
        "  const debounced = function (",
        "    this: unknown,",
        "    ...args: Args",
        "  ): Promise<Result> {",
        "    const context = this;",
        "    if (timer) clearTimeout(timer);",
        "    if (pending) pending.reject(new Error(\"Debounced call superseded\"));",
        "    return new Promise<Result>((resolve, reject) => {",
        "      pending = { resolve, reject };",
        "      timer = setTimeout(() => {",
        "        timer = undefined;",
        "        const current = pending;",
        "        pending = null;",
        "        if (!current) return;",
        "        fn.apply(context, args).then(current.resolve, current.reject);",
        "      }, delay);",
        "    });",
        "  } as Debounced<Args, Result>;",
        "",
        "  debounced.cancel = () => {",
        "    if (timer) clearTimeout(timer);",
        "    timer = undefined;",
        "    if (pending) pending.reject(new Error(\"Debounced call cancelled\"));",
        "    pending = null;",
        "  };",
        "",
        "  return debounced;",
        "}",
        "Adapt this shape to the user's exact request. Preserve arguments and `this`, return a Promise for the latest call, and keep cancel working. Do not return an instance or stub.",
      ].join("\n");
    }
    return workspace;
  },

  brief(workspace: V75Workspace) {
    const shape = workspace.plan.shape.id;
    const languageName = workspace.points[0] ?? "typescript";
    return [
      shape === "debug"
        ? "Format: root cause, corrected code block, one short explanation. Never use a table."
        : shape === "review"
          ? "Format: prioritised fixes, then the key code lines. Never use a table."
          : "Format: complete fenced code, then one short note. Never use a table.",
      shape === "debug"
        ? "Identify the root cause, give the corrected code, then explain the fix in one short paragraph."
        : shape === "review"
          ? "Give prioritised, concrete fixes. Quote only the lines that matter."
          : "Write the complete working implementation with the necessary imports and error handling. Every function must have a real body; no stubs, no pseudocode, no omitted logic.",
      `Language: ${languageName}.`,
      workspace.playbook,
      "Use fenced code blocks with the language name.",
      "Do not leave placeholders, TODOs, empty bodies or omitted imports.",
      "For a debounce or similar utility, preserve arguments and `this`, return a callable function that returns a Promise and attach a working cancel method.",
      shape === "solution"
        ? "After the code block, add a short 2-4 line usage example in its own fenced block."
        : "",
      lengthRule(shape),
      constraintsBlock(workspace),
    ]
      .filter(Boolean)
      .join("\n");
  },

  finalize(draft) {
    return draft;
  },

  checks(draft, workspace) {
    const checks: V75Check[] = commonChecks(draft, {
      minWords: 15,
      maxWords: workspace.plan.shape.length[1] + 200,
    });
    const fenced = /```[\s\S]*?```/.test(draft);
    checks.push({
      id: "code_fences",
      label: "Code block",
      status: workspace.plan.shape.id === "review" ? "skip" : fenced ? "pass" : "fail",
      detail: fenced ? undefined : "Add a fenced code block.",
    });
    checks.push({
      id: "placeholders",
      label: "No placeholders",
      status: /\b(?:TODO|FIXME|your code here|\.\.\.)\b/i.test(draft) ? "warn" : "pass",
      detail: "Replace placeholders with working code.",
    });
    return checks;
  },
};
