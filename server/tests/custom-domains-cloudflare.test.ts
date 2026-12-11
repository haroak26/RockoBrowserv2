import test from "node:test";
import assert from "node:assert/strict";

process.env.CLOUDFLARE_API_TOKEN = "cf_test";
process.env.CLOUDFLARE_ACCOUNT_ID = "account_test";

const { addCustomDomain, getCustomDomain, removeCustomDomain } = await import(
  "../lib/cloudflare-domains"
);

interface CapturedCall {
  url: string;
  method: string;
  body: unknown;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function captureFetch(responder: (call: CapturedCall) => Response) {
  const calls: CapturedCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call: CapturedCall = {
      url,
      method: (init?.method ?? "GET").toUpperCase(),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return responder(call);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

function projectNotFound(): Response {
  return json(
    {
      success: false,
      errors: [
        {
          code: 8000007,
          message:
            "Project not found. The specified project name does not match any of your existing projects.",
        },
      ],
      result: null,
    },
    404,
  );
}

function projectList(): Response {
  return json({
    success: true,
    errors: [],
    result: [
      { name: "waitimo" },
      {
        name: "waitimo-custom-domain",
        deployment_configs: { production: { env_vars: { PAGES_ROLE: { value: "tenant" } } } },
      },
      {
        name: "waitimo-site",
        deployment_configs: { production: { env_vars: { PAGES_ROLE: { value: "tenant" } } } },
      },
    ],
  });
}

function domain(name: string, status = "pending"): Response {
  return json({
    success: true,
    errors: [],
    result: { name, status, validation_data: { status, txt_name: `_cf.${name}`, txt_value: "value" } },
  });
}

test("uses the configured custom-domain project even when it matches the app project env", async () => {
  const previousApp = process.env.CLOUDFLARE_APP_PAGES_PROJECT;
  const previousLegacy = process.env.CLOUDFLARE_PAGES_PROJECT;
  process.env.CLOUDFLARE_APP_PAGES_PROJECT = "waitimo-custom-domain";
  delete process.env.CLOUDFLARE_PAGES_PROJECT;
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-custom-domain";
  const { calls, restore } = captureFetch((call) => {
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      return domain("gamma.example.com");
    }
    return projectNotFound();
  });
  try {
    const result = await addCustomDomain("gamma.example.com");
    assert.equal(result.hostname, "gamma.example.com");
    assert.deepEqual(
      calls.map((call) => `${call.method} ${call.url.replace(/^https:\/\/api\.cloudflare\.com/, "")}`),
      ["POST /client/v4/accounts/account_test/pages/projects/waitimo-custom-domain/domains"],
    );
  } finally {
    restore();
    if (previousApp === undefined) delete process.env.CLOUDFLARE_APP_PAGES_PROJECT;
    else process.env.CLOUDFLARE_APP_PAGES_PROJECT = previousApp;
    if (previousLegacy === undefined) delete process.env.CLOUDFLARE_PAGES_PROJECT;
    else process.env.CLOUDFLARE_PAGES_PROJECT = previousLegacy;
  }
});

test("normalizes a project name pasted from the Pages dashboard", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = ' "waitimo-custom-domain.pages.dev" ';
  const { calls, restore } = captureFetch((call) => {
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      return domain("gamma.example.com");
    }
    return projectNotFound();
  });
  try {
    const result = await addCustomDomain("gamma.example.com");
    assert.equal(result.hostname, "gamma.example.com");
    assert.deepEqual(
      calls.map((call) => `${call.method} ${call.url.replace(/^https:\/\/api\.cloudflare\.com/, "")}`),
      ["POST /client/v4/accounts/account_test/pages/projects/waitimo-custom-domain/domains"],
    );
  } finally {
    restore();
    process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-custom-domain";
  }
});

test("normalizes a project URL copied from the Cloudflare dashboard", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT =
    "https://dash.cloudflare.com/account/pages/view/waitimo-custom-domain";
  const { calls, restore } = captureFetch((call) => {
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      return domain("gamma.example.com");
    }
    return projectNotFound();
  });
  try {
    const result = await addCustomDomain("gamma.example.com");
    assert.equal(result.hostname, "gamma.example.com");
    assert.deepEqual(
      calls.map((call) => `${call.method} ${call.url.replace(/^https:\/\/api\.cloudflare\.com/, "")}`),
      ["POST /client/v4/accounts/account_test/pages/projects/waitimo-custom-domain/domains"],
    );
  } finally {
    restore();
    process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-custom-domain";
  }
});

test("retries the configured project after checking the account project list", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-custom-domain";
  let attempts = 0;
  const { calls, restore } = captureFetch((call) => {
    if (call.method === "GET" && call.url.includes("/pages/projects?")) return projectList();
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      attempts += 1;
      return attempts === 1 ? projectNotFound() : domain("gamma.example.com");
    }
    return projectNotFound();
  });
  try {
    const result = await addCustomDomain("gamma.example.com");
    assert.equal(result.hostname, "gamma.example.com");
    assert.equal(
      calls.filter((call) => call.url.includes("/waitimo-custom-domain/domains")).length,
      2,
    );
  } finally {
    restore();
    process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-custom-domain";
  }
});

test("a stale tenant project name falls back to the custom-domain project", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-tenant";
  const { calls, restore } = captureFetch((call) => {
    if (call.method === "GET" && call.url.endsWith("/pages/projects")) return projectList();
    if (call.url.includes("/pages/projects/waitimo-tenant/domains")) return projectNotFound();
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      return domain("beta.example.com");
    }
    return json({ success: false, errors: [{ code: 1000, message: "unexpected request" }] }, 500);
  });
  try {
    const result = await addCustomDomain("beta.example.com");
    assert.equal(result.hostname, "beta.example.com");
    assert.equal(result.status, "pending");
    assert.deepEqual(
      calls.map((call) => `${call.method} ${call.url.replace(/^https:\/\/api\.cloudflare\.com/, "")}`),
      [
        "POST /client/v4/accounts/account_test/pages/projects/waitimo-tenant/domains",
        "POST /client/v4/accounts/account_test/pages/projects/waitimo-custom-domain/domains",
      ],
    );
  } finally {
    restore();
  }
});

test("a renamed tenant project is found without listing projects", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-tenant-renamed";
  const { calls, restore } = captureFetch((call) => {
    if (call.method === "GET" && call.url.includes("/pages/projects")) {
      return json({ success: false, errors: [{ code: 1000, message: "listing unavailable" }] }, 500);
    }
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      return domain("beta.example.com");
    }
    return projectNotFound();
  });
  try {
    const result = await addCustomDomain("beta.example.com");
    assert.equal(result.hostname, "beta.example.com");
    assert.deepEqual(
      calls.map((call) => `${call.method} ${call.url.replace(/^https:\/\/api\.cloudflare\.com/, "")}`),
      [
        "POST /client/v4/accounts/account_test/pages/projects/waitimo-tenant-renamed/domains",
        "POST /client/v4/accounts/account_test/pages/projects/waitimo-custom-domain/domains",
      ],
    );
  } finally {
    restore();
  }
});

test("an unknown tenant project name is discovered from the project list", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-tenant-unknown";
  const { calls, restore } = captureFetch((call) => {
    if (call.method === "GET" && call.url.includes("/pages/projects?")) {
      return json({
        success: true,
        errors: [],
        result: [
          { name: "waitimo" },
          {
            name: "waitimo-pages",
            deployment_configs: { production: { env_vars: { PAGES_ROLE: { value: "tenant" } } } },
          },
        ],
      });
    }
    if (call.url.includes("/pages/projects/waitimo-pages/domains")) {
      return domain("beta.example.com");
    }
    return projectNotFound();
  });
  try {
    const result = await addCustomDomain("beta.example.com");
    assert.equal(result.hostname, "beta.example.com");
    assert.ok(calls.some((call) => call.url.includes("/pages/projects?")));
    assert.ok(calls.some((call) => call.url.includes("/pages/projects/waitimo-pages/domains")));
  } finally {
    restore();
  }
});

test("a missing account project returns an actionable error", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-tenant-missing";
  const { restore } = captureFetch((call) => {
    if (call.method === "GET" && call.url.includes("/pages/projects?")) {
      return json({ success: true, errors: [], result: [] });
    }
    return projectNotFound();
  });
  try {
    await assert.rejects(
      () => addCustomDomain("beta.example.com"),
      /CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN/,
    );
  } finally {
    restore();
  }
});

test("domain lookups use the resolved project after a stale name", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-tenant-old";
  const { calls, restore } = captureFetch((call) => {
    if (call.method === "GET" && call.url.endsWith("/pages/projects")) return projectList();
    if (call.url.includes("/pages/projects/waitimo-tenant-old/domains")) return projectNotFound();
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      return domain("beta.example.com", "active");
    }
    return json({ success: false, errors: [{ code: 1000, message: "unexpected request" }] }, 500);
  });
  try {
    const first = await getCustomDomain("beta.example.com");
    assert.equal(first.status, "active");
    const second = await getCustomDomain("beta.example.com");
    assert.equal(second.status, "active");
    assert.equal(
      calls.filter((call) => call.url.includes("/waitimo-tenant-old/")).length,
      1,
    );
    assert.equal(
      calls.filter((call) => call.url.includes("/waitimo-custom-domain/")).length,
      2,
    );
  } finally {
    restore();
  }
});

test("disconnecting a stale project removes the domain from the resolved project", async () => {
  process.env.CLOUDFLARE_TENANT_PAGES_PROJECT = "waitimo-tenant-removed";
  const { calls, restore } = captureFetch((call) => {
    if (call.method === "GET" && call.url.endsWith("/pages/projects")) return projectList();
    if (call.url.includes("/pages/projects/waitimo-tenant-removed/domains")) return projectNotFound();
    if (call.url.includes("/pages/projects/waitimo-custom-domain/domains")) {
      return json({ success: true, errors: [], result: null });
    }
    return json({ success: false, errors: [{ code: 1000, message: "unexpected request" }] }, 500);
  });
  try {
    await removeCustomDomain("beta.example.com");
    assert.deepEqual(
      calls
        .filter((call) => call.method === "DELETE")
        .map((call) => call.url.replace(/^https:\/\/api\.cloudflare\.com/, "")),
      [
        "/client/v4/accounts/account_test/pages/projects/waitimo-tenant-removed/domains/beta.example.com",
        "/client/v4/accounts/account_test/pages/projects/waitimo-custom-domain/domains/beta.example.com",
      ],
    );
  } finally {
    restore();
  }
});
