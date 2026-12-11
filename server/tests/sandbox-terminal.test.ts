import assert from "node:assert/strict";
import test from "node:test";
import { openCloudflareTerminal } from "../lib/sandbox/cloudflare";

test("the line shell echoes input and reports the working directory", async () => {
  const terminal = await openCloudflareTerminal("owner-1", { cwd: "/workspace" });
  const chunks: string[] = [];
  terminal.onData((chunk) => chunks.push(chunk));

  terminal.write("ls");
  terminal.write("\r");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(chunks.join("").includes("ls"), "typed characters are echoed");

  terminal.write("cd src\r");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(chunks.join("").includes("/workspace/src"), "cd reports the new directory");

  terminal.close();
});
