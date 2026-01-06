import Keycloak from "keycloak-js";
import type { KeycloakInstance } from "keycloak-js";

type AuthState =
  | { status: "loading" }
  | { status: "authenticated"; token: string; username: string; client: KeycloakInstance }
  | { status: "unauthenticated"; client: KeycloakInstance; error?: string };

const DEFAULT_REALM = "ai-poker";
const DEFAULT_URL = "http://localhost:8080";
const DEFAULT_CLIENT = "poker-player-ui";

let keycloak: KeycloakInstance | null = null;

export async function initAuth(): Promise<AuthState> {
  if (!keycloak) {
    keycloak = new Keycloak({
      url: import.meta.env.VITE_KEYCLOAK_URL ?? DEFAULT_URL,
      realm: import.meta.env.VITE_KEYCLOAK_REALM ?? DEFAULT_REALM,
      clientId: import.meta.env.VITE_KEYCLOAK_CLIENT_ID ?? DEFAULT_CLIENT,
    });
  }

  try {
    const authenticated = await keycloak.init({
      onLoad: "check-sso",
      pkceMethod: "S256",
    });
    if (!authenticated) {
      return { status: "unauthenticated", client: keycloak };
    }
    if (!keycloak.token) {
      return { status: "unauthenticated", client: keycloak, error: "Missing token." };
    }
    const username =
      keycloak.tokenParsed?.preferred_username ??
      keycloak.tokenParsed?.name ??
      "Player";
    return { status: "authenticated", token: keycloak.token, username, client: keycloak };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Authentication failed.";
    return { status: "unauthenticated", client: keycloak, error: message };
  }
}
