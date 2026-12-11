import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  allowedOAuthRedirectPrefixes,
  isAllowedOAuthRedirectUri,
  isChatGptCimdClientId,
  isKnownOAuthClientId,
  oauthClientLabelFor,
  pkceChallengeForVerifier,
  verifyPkceS256,
} from "../lib/mcp/oauth-clients";

test("ChatGPT client metadata document ids are recognised", () => {
  assert.equal(isChatGptCimdClientId("https://chatgpt.com/oauth/client.json"), true);
  assert.equal(
    isChatGptCimdClientId("https://chatgpt.com/oauth/callback-123/client.json"),
    true,
  );
  assert.equal(isChatGptCimdClientId("https://chat.openai.com/oauth/client.json"), true);
  assert.equal(isChatGptCimdClientId("http://chatgpt.com/oauth/client.json"), false);
  assert.equal(isChatGptCimdClientId("https://evil.example/oauth/client.json"), false);
  assert.equal(isChatGptCimdClientId("https://chatgpt.com/not-oauth/client.json"), false);
  assert.equal(isChatGptCimdClientId("waitimo-chatgpt"), false);
});

test("both the static client and CIMD clients are labelled ChatGPT", () => {
  assert.equal(isKnownOAuthClientId("waitimo-chatgpt", "waitimo-chatgpt"), true);
  assert.equal(
    isKnownOAuthClientId("https://chatgpt.com/oauth/client.json", "waitimo-chatgpt"),
    true,
  );
  assert.equal(isKnownOAuthClientId("https://evil.example/oauth/x", "waitimo-chatgpt"), false);
  assert.equal(oauthClientLabelFor("waitimo-chatgpt", "waitimo-chatgpt"), "ChatGPT");
  assert.equal(
    oauthClientLabelFor("https://chatgpt.com/oauth/client.json", "waitimo-chatgpt"),
    "ChatGPT",
  );
});

test("redirect allowlist keeps the built-in ChatGPT callbacks", () => {
  const prefixes = allowedOAuthRedirectPrefixes("https://example.com/callback");
  assert.ok(prefixes.includes("https://chatgpt.com/connector/oauth/"));
  assert.ok(prefixes.includes("https://chatgpt.com/connector_platform_oauth_redirect"));
  assert.ok(prefixes.includes("https://example.com/callback"));
  assert.equal(
    isAllowedOAuthRedirectUri("https://chatgpt.com/connector/oauth/abc123"),
    true,
  );
  assert.equal(
    isAllowedOAuthRedirectUri("https://chatgpt.com/connector_platform_oauth_redirect"),
    true,
  );
  assert.equal(isAllowedOAuthRedirectUri("https://evil.example/connector/oauth/abc"), false);
  assert.equal(
    isAllowedOAuthRedirectUri(
      "http://localhost:3000/callback",
      "http://localhost:3000/callback",
      true,
    ),
    true,
  );
  assert.equal(isAllowedOAuthRedirectUri("http://localhost:3000/callback"), false);
});

test("PKCE S256 matches the RFC 7636 vector", () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  assert.equal(pkceChallengeForVerifier(verifier), challenge);
  assert.equal(verifyPkceS256(verifier, challenge), true);
  assert.equal(verifyPkceS256(`${verifier}x`, challenge), false);
  assert.equal(verifyPkceS256("too-short", challenge), false);
});

test("authorization server discovery advertises CIMD and S256", () => {
  const metadata = JSON.parse(
    fs.readFileSync(
      path.resolve("client/public/.well-known/oauth-authorization-server"),
      "utf8",
    ),
  ) as {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    code_challenge_methods_supported: string[];
    token_endpoint_auth_methods_supported: string[];
    client_id_metadata_document_supported: boolean;
    authorization_response_iss_parameter_supported: boolean;
  };
  assert.equal(metadata.issuer, "https://askrocko.com");
  assert.equal(metadata.authorization_endpoint, "https://askrocko.com/oauth/authorize");
  assert.equal(metadata.token_endpoint, "https://askrocko.com/api/oauth/token");
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  assert.ok(metadata.token_endpoint_auth_methods_supported.includes("none"));
  assert.equal(metadata.client_id_metadata_document_supported, true);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
});
