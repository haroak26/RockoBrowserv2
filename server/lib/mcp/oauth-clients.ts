import { createHash, timingSafeEqual } from "crypto";

const CHATGPT_CIMD_HOSTS = new Set(["chatgpt.com", "www.chatgpt.com", "chat.openai.com"]);

export const DEFAULT_OAUTH_REDIRECT_PREFIXES = [
  "https://chat.openai.com/aip/",
  "https://chatgpt.com/aip/",
  "https://chatgpt.com/connector/oauth/",
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "https://chat.openai.com/connector/oauth/",
  "https://chat.openai.com/connector_platform_oauth_redirect",
];

export function isChatGptCimdClientId(clientId: string): boolean {
  try {
    const url = new URL(clientId);
    return (
      url.protocol === "https:" &&
      CHATGPT_CIMD_HOSTS.has(url.hostname.toLowerCase()) &&
      url.pathname.startsWith("/oauth/")
    );
  } catch {
    return false;
  }
}

export function isKnownOAuthClientId(clientId: string, configuredClientId: string): boolean {
  return clientId === configuredClientId || isChatGptCimdClientId(clientId);
}

export function oauthClientLabelFor(clientId: string, configuredClientId: string): string {
  return isKnownOAuthClientId(clientId, configuredClientId) ? "ChatGPT" : clientId;
}

export function allowedOAuthRedirectPrefixes(extraPrefixes?: string): string[] {
  const configured = (extraPrefixes ?? "")
    .split(",")
    .map((prefix) => prefix.trim())
    .filter(Boolean);
  return [...new Set([...DEFAULT_OAUTH_REDIRECT_PREFIXES, ...configured])];
}

export function isAllowedOAuthRedirectUri(
  uri: string,
  extraPrefixes?: string,
  allowLocalhost = false,
): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") {
    if (!(allowLocalhost && url.hostname === "localhost")) return false;
  }
  return allowedOAuthRedirectPrefixes(extraPrefixes).some((prefix) => uri.startsWith(prefix));
}

export function pkceChallengeForVerifier(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function isPkceCodeVerifier(value: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(value);
}

export function isPkceCodeChallenge(value: string): boolean {
  return /^[A-Za-z0-9_-]{43,128}$/.test(value);
}

export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!isPkceCodeVerifier(verifier)) return false;
  const computed = Buffer.from(pkceChallengeForVerifier(verifier));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}
