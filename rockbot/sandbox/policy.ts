import path from "node:path";

export class SandboxPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxPolicyError";
  }
}

const VIRTUAL_ROOTS = ["/workspace", "/home/oai/share"];

/** Map virtual workspace paths onto the backend root and block escapes. */
export function resolveSandboxPath(root: string, input: string): string {
  const raw = input.trim();
  if (!raw) throw new SandboxPolicyError("A path is required.");
  if (raw.includes("\0")) throw new SandboxPolicyError("Invalid path.");
  const rootClean = path.posix.normalize(root).replace(/\/+$/, "");
  let candidate = raw;
  for (const virtual of VIRTUAL_ROOTS) {
    if (candidate === virtual || candidate.startsWith(`${virtual}/`)) {
      candidate = `${rootClean}${candidate.slice(virtual.length)}`;
      break;
    }
  }
  const absolute = candidate.startsWith("/")
    ? path.posix.normalize(candidate)
    : path.posix.normalize(path.posix.join(rootClean, candidate));
  if (absolute !== rootClean && !absolute.startsWith(`${rootClean}/`)) {
    throw new SandboxPolicyError(
      `Path is outside the workspace: ${input}. The workspace is ${rootClean}.`,
    );
  }
  return absolute;
}

export function isInsideWorkspace(root: string, input: string): boolean {
  try {
    resolveSandboxPath(root, input);
    return true;
  } catch {
    return false;
  }
}

const DENIED_HOSTS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(?:1[6-9]|2\d|3[01])\./,
  /^\[::1\]$/,
  /\.internal$/i,
];

function hostAllowed(host: string, allowlist: string[]): boolean {
  const clean = host.toLowerCase().replace(/^www\./, "");
  return allowlist.some((entry) => {
    const allowed = entry.toLowerCase().replace(/^www\./, "");
    return clean === allowed || clean.endsWith(`.${allowed}`);
  });
}

export class NetworkPolicy {
  constructor(private readonly allowlist: string[]) {}

  check(url: string): { ok: true } | { ok: false; reason: string } {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, reason: "Invalid URL." };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, reason: "Only http and https are allowed." };
    }
    if (DENIED_HOSTS.some((pattern) => pattern.test(parsed.hostname))) {
      return { ok: false, reason: "Private and loopback hosts are blocked." };
    }
    if (this.allowlist.length > 0 && !hostAllowed(parsed.hostname, this.allowlist)) {
      return {
        ok: false,
        reason: `${parsed.hostname} is not on the network allowlist.`,
      };
    }
    return { ok: true };
  }
}
