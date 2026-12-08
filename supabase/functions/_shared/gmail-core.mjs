export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const GMAIL_IDENTITY_SCOPES = ["openid", "email"];
export const GMAIL_OAUTH_SCOPE = [...GMAIL_IDENTITY_SCOPES, GMAIL_SEND_SCOPE].join(" ");
// Alias conservado mientras se despliegan juntas las funciones nuevas.
export const GMAIL_SCOPE = GMAIL_SEND_SCOPE;

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalizeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return email.length >= 3 && email.length <= 254 && !/[\r\n]/.test(email) && EMAIL_RE.test(email) ? email : "";
}

export function safeLine(value, fallback = "") {
  const clean = String(value || "").replace(/[\r\n\0]+/g, " ").replace(/\s+/g, " ").trim();
  return (clean || fallback).slice(0, 160);
}

export function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function encodedWord(value) {
  return `=?UTF-8?B?${bytesToBase64(new TextEncoder().encode(String(value)))}?=`;
}

function base64Url(value) {
  return bytesToBase64(new TextEncoder().encode(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function proposalMessage({ from, to, clinicName, patientName, portalUrl }) {
  const sender = normalizeEmail(from);
  const recipient = normalizeEmail(to);
  if (!sender) throw new Error("INVALID_SENDER");
  if (!recipient) throw new Error("INVALID_RECIPIENT");
  const clinic = safeLine(clinicName, "Tu clínica dental");
  const patient = safeLine(patientName, "paciente");
  const url = new URL(String(portalUrl));
  if (url.protocol !== "https:" || !url.hash.startsWith("#access=")) throw new Error("INVALID_PORTAL_URL");

  const subject = `${clinic}: tu propuesta está lista`;
  const text = [
    `Hola ${patient},`,
    "",
    `${clinic} preparó una propuesta privada para ti.`,
    "Ábrela con el siguiente enlace:",
    url.toString(),
    "",
    "Por seguridad, solicita a la clínica el código de acceso por separado.",
    "Este mensaje no contiene un diagnóstico ni sustituye la explicación de tu dentista.",
    "",
    "SMYL · Comunicación enviada por tu clínica",
  ].join("\r\n");
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f7fb;font-family:Arial,sans-serif;color:#10243a"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f7fb;padding:28px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #dce4ec;border-radius:16px;overflow:hidden"><tr><td style="padding:26px 30px 18px;background:#0d2238;color:#fff"><div style="font-size:12px;letter-spacing:1.4px;color:#77d6c9;font-weight:700">SMYL · PROPUESTA PRIVADA</div><h1 style="margin:10px 0 0;font-size:24px;line-height:1.25">Tu propuesta está lista</h1></td></tr><tr><td style="padding:28px 30px"><p style="margin:0 0 14px;line-height:1.6">Hola ${escapeHtml(patient)},</p><p style="margin:0 0 20px;line-height:1.6"><strong>${escapeHtml(clinic)}</strong> preparó una propuesta privada para ti.</p><p style="margin:0 0 24px"><a href="${escapeHtml(url.toString())}" style="display:inline-block;padding:13px 20px;border-radius:9px;background:#0d2238;color:#fff;text-decoration:none;font-weight:700">Abrir mi propuesta</a></p><div style="padding:14px 16px;border-radius:10px;background:#eff8f6;color:#294b49;font-size:13px;line-height:1.55">Por seguridad, el código de acceso se entrega por separado. Si no esperabas este mensaje, comunícate con la clínica.</div><p style="margin:22px 0 0;color:#667789;font-size:12px;line-height:1.55">Este correo sólo entrega el acceso privado. No contiene un diagnóstico ni sustituye la explicación de tu dentista.</p></td></tr></table></td></tr></table></body></html>`;
  const boundary = `smyl_${crypto.randomUUID().replace(/-/g, "")}`;
  const headers = [
    `From: ${encodedWord(clinic)} <${sender}>`,
    `To: ${recipient}`,
    `Subject: ${encodedWord(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "Auto-Submitted: auto-generated",
    "X-Auto-Response-Suppress: All",
  ];
  const mime = [
    ...headers, "", `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: 8bit", "", text,
    `--${boundary}`, 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: 8bit", "", html,
    `--${boundary}--`, "",
  ].join("\r\n");
  return { raw: base64Url(mime), subject, recipient };
}

export function testMessage(from, displayName = "SMYL") {
  const sender = normalizeEmail(from);
  if (!sender) throw new Error("INVALID_SENDER");
  const label = safeLine(displayName, "SMYL");
  const subject = `Prueba de correo SMYL · ${new Date().toISOString().slice(0, 10)}`;
  const text = "La conexión de correo de SMYL funciona correctamente. Esta prueba no contiene datos de pacientes.";
  const mime = [
    `From: ${encodedWord(label)} <${sender}>`,
    `To: ${sender}`,
    `Subject: ${encodedWord(subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "Auto-Submitted: auto-generated",
    "", text, "",
  ].join("\r\n");
  return { raw: base64Url(mime), subject };
}

export function providerFailure(status, payload = {}) {
  const message = String(payload?.error?.message || payload?.error_description || "").toLowerCase();
  if (status === 401 || status === 403) return { errorCode: "oauth_revoked", connectionError: "oauth_revoked", httpStatus: 412 };
  if (status === 429 || message.includes("rate limit") || message.includes("quota")) return { errorCode: "gmail_rate_limited", connectionError: null, httpStatus: 429 };
  if (status >= 500) return { errorCode: "request_uncertain", connectionError: "provider_unavailable", httpStatus: 503 };
  if (status === 400 && message.includes("recipient")) return { errorCode: "invalid_recipient", connectionError: null, httpStatus: 422 };
  return { errorCode: "gmail_rejected", connectionError: null, httpStatus: 422 };
}
