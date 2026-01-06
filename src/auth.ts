import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

type AuthResult =
  | { ok: true; payload: JWTPayload }
  | { ok: false; error: string };

const DEFAULT_ISSUER = "http://localhost:8080/realms/ai-poker";

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export function resolveIssuer(): string {
  return process.env.KEYCLOAK_ISSUER ?? DEFAULT_ISSUER;
}

function resolveJwksUrl(issuer: string): string {
  return process.env.KEYCLOAK_JWKS_URL ?? `${issuer}/protocol/openid-connect/certs`;
}

export async function verifyAccessToken(token: string): Promise<AuthResult> {
  const issuer = resolveIssuer();
  const audience = process.env.KEYCLOAK_AUDIENCE;
  const jwksUrl = new URL(resolveJwksUrl(issuer));
  if (!jwks) {
    jwks = createRemoteJWKSet(jwksUrl);
  }

  try {
    const options = audience ? { issuer, audience } : { issuer };
    const { payload } = await jwtVerify(token, jwks, options);
    return { ok: true, payload };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid token.";
    return { ok: false, error: message };
  }
}
