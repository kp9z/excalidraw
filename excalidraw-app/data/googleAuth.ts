import { STORAGE_KEYS } from "../app_constants";

import type { DriveAuth } from "../app-jotai";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const SCOPE = "https://www.googleapis.com/auth/drive.file openid email";
const SESSION_KEY_VERIFIER = "gdrive_code_verifier";

function base64urlEncode(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

export async function generateCodeVerifier(): Promise<string> {
  const array = crypto.getRandomValues(new Uint8Array(32));
  return base64urlEncode(array.buffer);
}

export async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64urlEncode(digest);
}

let _refreshPromise: Promise<string> | null = null;

export const GoogleAuthService = {
  getClientId(): string {
    const id = import.meta.env.VITE_APP_GOOGLE_CLIENT_ID;
    if (!id) {
      throw new Error("VITE_APP_GOOGLE_CLIENT_ID is not configured");
    }
    return id;
  },

  getClientSecret(): string | undefined {
    return import.meta.env.VITE_APP_GOOGLE_CLIENT_SECRET || undefined;
  },

  getStoredAuth(): DriveAuth | null {
    const accessToken = localStorage.getItem(STORAGE_KEYS.GDRIVE_ACCESS_TOKEN);
    const email = localStorage.getItem(STORAGE_KEYS.GDRIVE_EMAIL);
    const expiresAt = localStorage.getItem(STORAGE_KEYS.GDRIVE_TOKEN_EXPIRY);
    if (!accessToken || !email || !expiresAt) {
      return null;
    }
    return { accessToken, email, expiresAt: parseInt(expiresAt, 10) };
  },

  isTokenExpired(): boolean {
    const stored = this.getStoredAuth();
    if (!stored) {
      return true;
    }
    return Date.now() >= stored.expiresAt - 60_000; // 1-min buffer
  },

  storeTokens(tokens: {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    email: string;
  }): void {
    localStorage.setItem(STORAGE_KEYS.GDRIVE_ACCESS_TOKEN, tokens.access_token);
    if (tokens.refresh_token) {
      localStorage.setItem(
        STORAGE_KEYS.GDRIVE_REFRESH_TOKEN,
        tokens.refresh_token,
      );
    }
    localStorage.setItem(
      STORAGE_KEYS.GDRIVE_TOKEN_EXPIRY,
      String(Date.now() + tokens.expires_in * 1000),
    );
    localStorage.setItem(STORAGE_KEYS.GDRIVE_EMAIL, tokens.email);
  },

  clearTokens(): void {
    localStorage.removeItem(STORAGE_KEYS.GDRIVE_ACCESS_TOKEN);
    localStorage.removeItem(STORAGE_KEYS.GDRIVE_REFRESH_TOKEN);
    localStorage.removeItem(STORAGE_KEYS.GDRIVE_TOKEN_EXPIRY);
    localStorage.removeItem(STORAGE_KEYS.GDRIVE_EMAIL);
  },

  signOut(): void {
    this.clearTokens();
  },

  async getAccessToken(): Promise<string> {
    if (!this.isTokenExpired()) {
      return this.getStoredAuth()!.accessToken;
    }
    if (!_refreshPromise) {
      _refreshPromise = this.refreshAccessToken().finally(() => {
        _refreshPromise = null;
      });
    }
    return _refreshPromise;
  },

  async refreshAccessToken(): Promise<string> {
    const refreshToken = localStorage.getItem(
      STORAGE_KEYS.GDRIVE_REFRESH_TOKEN,
    );
    if (!refreshToken) {
      throw new Error("REFRESH_TOKEN_REVOKED");
    }

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.getClientId(),
        ...(this.getClientSecret() && {
          client_secret: this.getClientSecret()!,
        }),
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });

    if (res.status === 401 || res.status === 400) {
      this.clearTokens();
      throw new Error("REFRESH_TOKEN_REVOKED");
    }
    if (!res.ok) {
      throw new Error(`Token refresh failed: ${res.status}`);
    }

    const data = await res.json();
    const stored = this.getStoredAuth();
    this.storeTokens({
      access_token: data.access_token,
      expires_in: data.expires_in,
      email: stored?.email ?? "",
    });
    return data.access_token;
  },

  async signIn(): Promise<string> {
    const verifier = await generateCodeVerifier();
    const challenge = await generateCodeChallenge(verifier);

    const params = new URLSearchParams({
      client_id: this.getClientId(),
      redirect_uri: window.location.origin,
      response_type: "code",
      scope: SCOPE,
      code_challenge: challenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
    });

    return new Promise((resolve, reject) => {
      const popup = window.open(
        `${GOOGLE_AUTH_URL}?${params}`,
        "gdrive-auth",
        "width=500,height=620,left=300,top=100",
      );

      if (!popup) {
        reject(new Error("Popup blocked. Please allow popups for this site."));
        return;
      }

      sessionStorage.setItem(SESSION_KEY_VERIFIER, verifier);

      const onMessage = async (event: MessageEvent) => {
        if (event.origin !== window.location.origin) {
          return;
        }
        // H5: handle auth errors from the popup
        if (event.data?.type === "gdrive-auth-error") {
          window.removeEventListener("message", onMessage);
          clearInterval(pollTimer);
          popup?.close();
          reject(
            new Error(
              event.data.description ?? event.data.error ?? "Sign-in failed",
            ),
          );
          return;
        }
        if (event.data?.type !== "gdrive-auth-code") {
          return;
        }
        window.removeEventListener("message", onMessage);
        clearInterval(pollTimer);
        popup?.close();

        try {
          const email = await this.exchangeCode(event.data.code);
          resolve(email);
        } catch (err) {
          console.error("[Drive] exchangeCode error:", err);
          reject(err);
        }
      };

      window.addEventListener("message", onMessage);

      const pollTimer = setInterval(() => {
        if (popup?.closed) {
          clearInterval(pollTimer);
          window.removeEventListener("message", onMessage);
          reject(new Error("Sign-in cancelled"));
        }
      }, 500);
    });
  },

  async exchangeCode(code: string): Promise<string> {
    const verifier = sessionStorage.getItem(SESSION_KEY_VERIFIER);
    if (!verifier) {
      throw new Error("No PKCE code verifier found");
    }
    sessionStorage.removeItem(SESSION_KEY_VERIFIER);

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.getClientId(),
        ...(this.getClientSecret() && {
          client_secret: this.getClientSecret()!,
        }),
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: window.location.origin,
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(
        `Token exchange failed: ${res.status} – ${body.error ?? "unknown"}: ${
          body.error_description ?? ""
        }`,
      );
    }
    const tokens = await res.json();

    const userInfoRes = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!userInfoRes.ok) {
      throw new Error(`Failed to fetch user info: ${userInfoRes.status}`);
    }
    const userInfo = await userInfoRes.json();
    if (typeof userInfo.email !== "string" || !userInfo.email) {
      throw new Error("Could not retrieve email from Google account");
    }

    this.storeTokens({ ...tokens, email: userInfo.email });
    return userInfo.email;
  },

  handleOAuthCallback(): void {
    if (!window.opener) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    if (error) {
      window.opener.postMessage(
        {
          type: "gdrive-auth-error",
          error,
          description: params.get("error_description"),
        },
        window.location.origin,
      );
      window.close();
      return;
    }
    const code = params.get("code");
    if (!code) {
      return;
    }
    window.opener.postMessage(
      { type: "gdrive-auth-code", code },
      window.location.origin,
    );
    window.close();
  },
};
