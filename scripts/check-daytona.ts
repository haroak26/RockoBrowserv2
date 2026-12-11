/**
 * Live Daytona smoke test. Creates a real sandbox, waits for the Node/pnpm
 * bootstrap, runs a command, round-trips a file, asks for a preview link and
 * then deletes the sandbox. Run it whenever DAYTONA_* credentials change.
 */
process.env.ROCKO_SANDBOX_PROVIDER = "daytona";

async function main(): Promise<void> {
  const { daytonaApiKey, daytonaRegion } = await import("../server/lib/daytona/client");
  if (!daytonaApiKey()) {
    throw new Error("DAYTONA_API_KEY is not set in this shell.");
  }

  const sandbox = await import("../server/lib/sandbox");
  const { codeRuntimeKind } = await import("../server/lib/rocko-code/config");
  const owner = `daytona-check-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  console.log(`[daytona] region=${daytonaRegion() || "(organization default)"} provider=${sandbox.sandboxProvider()}`);
  console.log(`[daytona] code runtime=${codeRuntimeKind()}`);

  try {
    const started = await sandbox.startSandbox(owner);
    console.log(`[daytona] sandbox=${started.sandboxId} state=${started.state}`);

    const command = await sandbox.runSandboxCommand(owner, {
      command: [
        "set -e",
        "node --version",
        "pnpm --version",
        "git --version",
        "echo daytona-ok",
      ].join(" && "),
      timeoutMs: 10 * 60_000,
    });
    process.stdout.write(command.stdout);
    if (command.stderr) process.stderr.write(command.stderr);
    if (command.exitCode !== 0) {
      throw new Error(`Daytona command failed with exit code ${command.exitCode}`);
    }
    if (!command.stdout.includes("daytona-ok")) {
      throw new Error("Daytona command did not produce the expected marker.");
    }

    await sandbox.writeSandboxFile(owner, "/workspace/.rocko/check.txt", "daytona-ok");
    const file = await sandbox.readSandboxFile(owner, "/workspace/.rocko/check.txt");
    if (file.content.trim() !== "daytona-ok") {
      throw new Error("Daytona file round-trip failed.");
    }

    const preview = await sandbox.exposeSandboxPort(owner, 3000, null, { fresh: true });
    console.log(`[daytona] preview=${preview.url}`);

    await sandbox.writeSandboxFile(owner, "/workspace/.rocko/check.txt", "");
    console.log("[daytona] OK");
  } finally {
    await sandbox.stopSandbox(owner).catch((error) => {
      console.error("[daytona] cleanup failed:", error);
    });
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[daytona] FAILED:", message);
  if (/unauthor|invalid credentials/i.test(message)) {
    console.error(
      "[daytona] The API key was rejected. Replace DAYTONA_API_KEY in .env.local / deployment env with a valid project key, then retry.",
    );
  }
  if (/region\b.*(unavailable|not available|not enabled)|REGION_UNAVAILABLE/i.test(message)) {
    console.error(
      "[daytona] The configured region cannot accept creates. Remove DAYTONA_TARGET to use the organization default, or set it to a region ID from `daytona region list`.",
    );
  }
  process.exitCode = 1;
});
