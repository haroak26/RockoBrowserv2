import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * A sandbox context backed by a real directory, so the mirror commands
 * (tar, find, git) actually run and the test exercises the real code path.
 */
async function fakeSandbox(
  workspaceId: string,
  files: Record<string, string>,
): Promise<{
  context: import("../lib/rocko-code/runtime/types").CodeRuntimeContext;
  dir: string;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), "rocko-files-"));
  await mkdir(path.join(dir, ".rocko"), { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    const target = path.join(dir, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, body, "utf8");
  }
  return {
    dir,
    context: {
      workspaceId,
      sandboxId: "fake",
      kind: "daytona",
      directory: dir,
      baseUrl: "",
      authHeader: "",
      run: async (command: string) => {
        try {
          const { stdout, stderr } = await run("sh", ["-c", command], {
            cwd: dir,
            maxBuffer: 64 * 1024 * 1024,
          });
          return { exitCode: 0, stdout, stderr };
        } catch (error) {
          const failure = error as { stdout?: string; stderr?: string; code?: number };
          return {
            exitCode: failure.code ?? 1,
            stdout: failure.stdout ?? "",
            stderr: failure.stderr ?? "",
          };
        }
      },
      readFile: async (target: string) => {
        const { stdout } = await run("cat", [target], { cwd: dir });
        return stdout;
      },
      writeFile: async (target: string, data: string | Uint8Array) => {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, data);
      },
      sleep: async () => undefined,
    },
  };
}

async function seedWorkspace(): Promise<{
  workspaceId: string;
  userId: string;
  cleanup: () => Promise<void>;
}> {
  const [{ db }, shared, { createCodeWorkspace }] = await Promise.all([
    import("../db"),
    import("@shared/schema"),
    import("../lib/rocko-code/workspaces"),
  ]);

  const userId = randomUUID();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(shared.users).values({
    id: userId,
    publicId: `files-${suffix}`,
    username: `files-${suffix}`,
    email: `files-${suffix}@example.test`,
    password: "test-only",
  });
  const workspace = await createCodeWorkspace({
    userId,
    installationId: `install-${suffix}`,
    repoOwner: "acme",
    repoName: `repo-${suffix}`,
    repoFullName: `acme/repo-${suffix}`,
    defaultBranch: "main",
    branch: "main",
  });

  return {
    workspaceId: workspace.id,
    userId,
    cleanup: async () => {
      await db
        .delete(shared.codeWorkspaceFiles)
        .where(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (await import("drizzle-orm")).eq(shared.codeWorkspaceFiles.workspaceId, workspace.id),
        );
      await db.delete(shared.codeWorkspaces).where(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (await import("drizzle-orm")).eq(shared.codeWorkspaces.id, workspace.id),
      );
      await db.delete(shared.users).where(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (await import("drizzle-orm")).eq(shared.users.id, userId),
      );
    },
  };
}

test("the durable mirror keeps files when the sandbox is unavailable", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const { workspaceId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  await store.saveStoredWorkspaceFile(workspaceId, "README.md", "# Hello", true);
  await store.saveStoredWorkspaceFile(workspaceId, "src/app.ts", "export const x = 1;", true);
  await store.saveStoredWorkspaceDirectory(workspaceId, "src");

  const listing = await store.listStoredWorkspaceFiles(workspaceId);
  assert.deepEqual(
    listing.map((entry) => `${entry.type}:${entry.name}`),
    ["directory:src", "file:README.md"],
  );

  const nested = await store.listStoredWorkspaceFiles(workspaceId, "src");
  assert.deepEqual(
    nested.map((entry) => `${entry.type}:${entry.name}`),
    ["file:app.ts"],
  );

  const file = await store.readStoredWorkspaceFile(workspaceId, "src/app.ts");
  assert.equal(file?.content, "export const x = 1;");
  assert.equal(file?.kind, "file");
});

test("an edit made while the sandbox is down survives the next mirror", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const { workspaceId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  // The sandbox holds the original file and is reachable.
  const { context, dir } = await fakeSandbox(workspaceId, { "notes.txt": "original" });
  t.after(() => rm(dir, { recursive: true, force: true }));
  await store.syncWorkspaceFiles(context, workspaceId);
  assert.equal(
    (await store.readStoredWorkspaceFile(workspaceId, "notes.txt"))?.content,
    "original",
  );

  // The user edits the file while the sandbox cannot be reached.
  await store.saveStoredWorkspaceFile(workspaceId, "notes.txt", "edited", false);
  const pending = await store.listPendingWorkspaceFiles(workspaceId);
  assert.deepEqual(
    pending.map((entry) => entry.path),
    ["notes.txt"],
  );

  // The sandbox comes back with its stale copy and is mirrored again.
  await store.syncWorkspaceFiles(context, workspaceId);

  const file = await store.readStoredWorkspaceFile(workspaceId, "notes.txt");
  assert.equal(file?.content, "edited", "the pending edit must not be overwritten");
});

test("a mirror copies the sandbox tree into the durable store", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const { workspaceId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  const { context, dir } = await fakeSandbox(workspaceId, {
    "index.ts": "export {};",
    "src/app.ts": "export const x = 1;",
  });
  t.after(() => rm(dir, { recursive: true, force: true }));

  await store.syncWorkspaceFiles(context, workspaceId);

  const listing = await store.listStoredWorkspaceFiles(workspaceId);
  assert.deepEqual(
    listing.map((entry) => `${entry.type}:${entry.name}`),
    ["directory:src", "file:index.ts"],
  );
  const nested = await store.listStoredWorkspaceFiles(workspaceId, "src");
  assert.deepEqual(
    nested.map((entry) => `${entry.type}:${entry.name}`),
    ["file:app.ts"],
  );
  const file = await store.readStoredWorkspaceFile(workspaceId, "src/app.ts");
  assert.equal(file?.content, "export const x = 1;");
});

test("a second mirror only transfers the files that changed", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const { workspaceId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  const { context, dir } = await fakeSandbox(workspaceId, {
    "a.txt": "one",
    "b.txt": "two",
    "c.txt": "three",
    "d.txt": "four",
    "e.txt": "five",
  });
  t.after(() => rm(dir, { recursive: true, force: true }));

  // Make it a git repository so the incremental mirror can run.
  await run("git", ["init", "-b", "main"], { cwd: dir });
  await run("git", ["config", "user.email", "test@example.test"], { cwd: dir });
  await run("git", ["config", "user.name", "Test"], { cwd: dir });
  await run("git", ["add", "-A"], { cwd: dir });
  await run("git", ["commit", "-m", "first"], { cwd: dir });

  const first = await store.syncWorkspaceFiles(context, workspaceId);
  assert.ok(first.files >= 5, "the first mirror copies the whole tree");

  // Change one file and add another.
  await writeFile(path.join(dir, "a.txt"), "one changed", "utf8");
  await writeFile(path.join(dir, "new.txt"), "new", "utf8");

  const second = await store.syncWorkspaceFiles(context, workspaceId);
  assert.ok(
    second.files < first.files,
    `the second mirror should transfer fewer files (${second.files} vs ${first.files})`,
  );

  assert.equal(
    (await store.readStoredWorkspaceFile(workspaceId, "a.txt"))?.content,
    "one changed",
  );
  assert.equal(
    (await store.readStoredWorkspaceFile(workspaceId, "new.txt"))?.content,
    "new",
  );
  // The untouched files are still there.
  assert.equal(
    (await store.readStoredWorkspaceFile(workspaceId, "e.txt"))?.content,
    "five",
  );
  // Rocko's own scratch files never reach the store.
  assert.equal(
    await store.readStoredWorkspaceFile(workspaceId, ".rocko/files.list"),
    null,
  );
});

test("a file the sandbox confirmed is no longer pending", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const { workspaceId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  await store.saveStoredWorkspaceFile(workspaceId, "a.txt", "one", false);
  assert.equal((await store.listPendingWorkspaceFiles(workspaceId)).length, 1);

  await store.markStoredWorkspaceFileSynced(workspaceId, "a.txt");
  assert.equal((await store.listPendingWorkspaceFiles(workspaceId)).length, 0);
});

test("deleting a folder in the mirror removes everything inside it", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const { workspaceId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  await store.saveStoredWorkspaceFile(workspaceId, "docs/a.md", "a", true);
  await store.saveStoredWorkspaceFile(workspaceId, "docs/deep/b.md", "b", true);
  await store.saveStoredWorkspaceFile(workspaceId, "keep.md", "keep", true);

  await store.deleteStoredWorkspaceFile(workspaceId, "docs");

  assert.equal((await store.countStoredWorkspaceFiles(workspaceId)), 1);
  const remaining = await store.listStoredWorkspaceFiles(workspaceId);
  assert.deepEqual(
    remaining.map((entry) => entry.name),
    ["keep.md"],
  );
});

test("the file browser serves saved files with no sandbox at all", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const files = await import("../lib/rocko-code/workspace-files");
  const { getCodeWorkspace } = await import("../lib/rocko-code/workspaces");
  const { workspaceId, userId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  await store.saveStoredWorkspaceFile(workspaceId, "index.ts", "export {};", true);

  const workspace = await getCodeWorkspace(userId, workspaceId);
  assert.ok(workspace);

  // No sandbox provider is configured in the test environment, so this path
  // proves the browser works from the mirror alone.
  const listing = await files.listWorkspaceFiles(workspace, userId);
  assert.equal(listing.origin, "saved");
  assert.equal(listing.sandboxOffline, false);
  assert.deepEqual(
    listing.files.map((entry) => entry.name),
    ["index.ts"],
  );

  const content = await files.readWorkspaceFile(workspace, "index.ts");
  assert.equal(content?.content, "export {};");
  assert.equal(content?.origin, "saved");
});

test("a save without a sandbox is kept and reported as not applied", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const store = await import("../lib/rocko-code/file-store");
  const files = await import("../lib/rocko-code/workspace-files");
  const { getCodeWorkspace } = await import("../lib/rocko-code/workspaces");
  const { workspaceId, userId, cleanup } = await seedWorkspace();
  t.after(cleanup);

  const workspace = await getCodeWorkspace(userId, workspaceId);
  assert.ok(workspace);

  const result = await files.writeWorkspaceFile(workspace, "draft.md", "hello");
  assert.equal(result.ok, true);
  assert.equal(result.applied, false);
  assert.equal(result.sandboxOffline, true);
  assert.match(result.message ?? "", /sandbox is offline/i);

  const stored = await store.readStoredWorkspaceFile(workspaceId, "draft.md");
  assert.equal(stored?.content, "hello");
});

test("the file routes answer from the mirror with no sandbox configured", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [{ default: express }, { registerRockoCodeRoutes }, store, { userId, workspaceId, cleanup }] =
    await Promise.all([
      import("express"),
      import("../routes/rocko-code"),
      import("../lib/rocko-code/file-store"),
      seedWorkspace(),
    ]);
  t.after(cleanup);

  await store.saveStoredWorkspaceFile(workspaceId, "index.ts", "export {};", true);
  await store.saveStoredWorkspaceFile(workspaceId, "src/app.ts", "export const x = 1;", true);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = { id: userId };
    next();
  });
  registerRockoCodeRoutes(app);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;

  try {
    const listing = await fetch(`${base}/api/code/workspaces/${workspaceId}/files`);
    assert.equal(listing.status, 200);
    const body = (await listing.json()) as {
      files: { name: string; type: string }[];
      origin: string;
    };
    assert.equal(body.origin, "saved");
    assert.deepEqual(
      body.files.map((entry) => `${entry.type}:${entry.name}`),
      ["directory:src", "file:index.ts"],
    );

    const file = await fetch(
      `${base}/api/code/workspaces/${workspaceId}/file?path=${encodeURIComponent("src/app.ts")}`,
    );
    assert.equal(file.status, 200);
    const content = (await file.json()) as { content: string; origin: string };
    assert.equal(content.content, "export const x = 1;");
    assert.equal(content.origin, "saved");

    // A save still succeeds without a sandbox; the edit is kept and reported.
    const saved = await fetch(`${base}/api/code/workspaces/${workspaceId}/file`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "index.ts", content: "export const y = 2;" }),
    });
    assert.equal(saved.status, 200);
    const saveBody = (await saved.json()) as { ok: boolean; applied: boolean };
    assert.equal(saveBody.ok, true);
    assert.equal(saveBody.applied, false);
    assert.equal(
      (await store.readStoredWorkspaceFile(workspaceId, "index.ts"))?.content,
      "export const y = 2;",
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
