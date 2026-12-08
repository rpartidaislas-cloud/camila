import { GMAIL_SEND_SCOPE, normalizeEmail } from "./gmail-core.mjs";

export const GMAIL_CLIENT_ID = (Deno.env.get("GOOGLE_GMAIL_CLIENT_ID") || "").trim();
export const GMAIL_CLIENT_SECRET = (Deno.env.get("GOOGLE_GMAIL_CLIENT_SECRET") || "").trim();
export const GMAIL_ENCRYPTION_KEY = (Deno.env.get("GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY") || "").trim();

function configuredRedirectUri(): string {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "").trim();
  const fallback = `${supabaseUrl.replace(/\/$/, "")}/functions/v1/gmail-oauth-callback`;
  const candidate = (Deno.env.get("GOOGLE_GMAIL_REDIRECT_URI") || fallback).trim();
  try {
    const target = new URL(candidate);
    const project = new URL(supabaseUrl);
    if (target.protocol !== "https:" || target.origin !== project.origin || !target.pathname.endsWith("/functions/v1/gmail-oauth-callback")) return fallback;
    return target.toString();
  } catch (_) {
    return fallback;
  }
}

export const GMAIL_REDIRECT_URI = configuredRedirectUri();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function base64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function randomUrlSafe(size = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(size)));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Url(value: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

async function key(): Promise<CryptoKey> {
  if (!GMAIL_ENCRYPTION_KEY) throw new Error("GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY no configurada.");
  const raw = base64ToBytes(GMAIL_ENCRYPTION_KEY);
  if (raw.length !== 32) throw new Error("GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY debe contener 32 bytes.");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(value));
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

export async function open(envelope: string): Promise<string> {
  const [version, iv, ciphertext] = String(envelope || "").split(".");
  if (version !== "v1" || !iv || !ciphertext) throw new Error("TOKEN_ENVELOPE_INVALID");
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(iv) }, await key(), base64ToBytes(ciphertext));
  return new TextDecoder().decode(clear);
}

export function gmailConfigured(): boolean {
  return Boolean(GMAIL_CLIENT_ID && GMAIL_CLIENT_SECRET && GMAIL_ENCRYPTION_KEY && GMAIL_REDIRECT_URI.startsWith("https://"));
}

export async function googleIdentity(accessToken: string): Promise<{ subject: string; email: string; name: string }> {
  const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  const subject = String(payload.sub || "").trim();
  const email = normalizeEmail(payload.email);
  const name = String(payload.name || "").replace(/[\r\n\0]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!response.ok || !subject || !email || payload.email_verified !== true) throw new Error("GOOGLE_IDENTITY_INVALID");
  return { subject, email, name };
}

export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET, refresh_token: refreshToken, grant_type: "refresh_token" }),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || typeof payload.access_token !== "string") {
    const error = new Error("GOOGLE_REFRESH_FAILED") as Error & { status?: number; payload?: Record<string, unknown> };
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  const scopes = String(payload.scope || GMAIL_SEND_SCOPE).split(/\s+/);
  if (!scopes.includes(GMAIL_SEND_SCOPE)) throw new Error("GMAIL_SCOPE_MISSING");
  return payload.access_token;
}
