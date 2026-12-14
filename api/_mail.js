// Invitation emails through the Gmail API, using the same domain-wide-delegated
// service account as api/_directory.js (GOOGLE_SA_CLIENT_EMAIL / GOOGLE_SA_PRIVATE_KEY).
// Extra configuration (Vercel env, never committed):
//   INVITE_SENDER_EMAIL  mailbox the SA sends as (falls back to GOOGLE_SA_IMPERSONATE)
//   INVITE_SENDER_NAME   display name, e.g. "Jindal Steel Angul · Plate Mill Dashboards"
// The Workspace admin must authorise scope gmail.send for the SA's client ID.
// Pure builders are exported separately so they can be unit-tested.

const SCOPE = 'https://www.googleapis.com/auth/gmail.send';

const b64url = (input) => {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64 = (str) => {
  const bytes = new TextEncoder().encode(str);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const wrap76 = (s) => s.replace(/(.{76})/g, '$1\r\n');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export const pageTitle = (file) => String(file).replace(/\.html$/i, '').replace(/[-_]+/g, ' ').trim();
export const pageUrl = (base, file) => `${String(base).replace(/\/+$/, '')}/${encodeURIComponent(file)}`;

export function buildInvite({ name, pages, baseUrl }) {
  const titles = pages.map(pageTitle);
  const subject = titles.length === 1
    ? `You have been invited to ${titles[0]}`
    : `You have been invited to ${titles.length} Jindal Steel Angul dashboards`;
  const hello = name && !name.includes('@') ? `Hello ${name},` : 'Hello,';
  const rowsHtml = pages.map((p, i) => `<tr><td style="padding:10px 0;border-top:1px solid #e5e7eb">
      <div style="font-size:15px;font-weight:600;color:#111827">${esc(titles[i])}</div>
      <a href="${esc(pageUrl(baseUrl, p))}" style="display:inline-block;margin-top:8px;padding:9px 18px;background:#0b5fff;color:#ffffff;text-decoration:none;border-radius:6px;font-size:13px;font-weight:600">Open ${esc(titles[i])}</a>
    </td></tr>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#f3f4f6;font-family:Segoe UI,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden">
      <tr><td style="background:#0f172a;padding:18px 28px;color:#ffffff;font-size:13px;letter-spacing:.12em;text-transform:uppercase">Jindal Steel &middot; Angul &middot; Plate Mill</td></tr>
      <tr><td style="padding:28px">
        <h1 style="margin:0 0 12px;font-size:20px;color:#111827">${esc(subject)}</h1>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#374151">${esc(hello)}<br>You have been given access to the following ${titles.length === 1 ? 'dashboard' : 'dashboards'}:</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
        <p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#4b5563">Sign in with your company Google account (this email address) when prompted. If you were not expecting this invitation, you can ignore this message.</p>
      </td></tr>
      <tr><td style="padding:14px 28px;background:#f9fafb;font-size:11px;color:#6b7280">This is an automated message. Please do not reply.</td></tr>
    </table></td></tr></table></body></html>`;
  const text = [hello, '', `You have been invited to: ${titles.join(', ')}.`, '',
    ...pages.map((p, i) => `${titles[i]}: ${pageUrl(baseUrl, p)}`), '',
    'Sign in with your company Google account (this email address) when prompted.',
    'If you were not expecting this invitation, you can ignore this message.'].join('\r\n');
  return { subject, html, text };
}

export function buildMime({ fromName, fromEmail, to, subject, html, text }) {
  const boundary = 'b_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  const from = fromName ? `${header(fromName)} <${fromEmail}>` : fromEmail;
  return [
    `From: ${from}`, `To: ${to}`, `Subject: ${header(subject)}`, 'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap76(b64(text)),
    `--${boundary}`, 'Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap76(b64(html)),
    `--${boundary}--`, '',
  ].join('\r\n');
}

function pemToArrayBuffer(pem) {
  const raw = atob(pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, ''));
  const buf = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
  return buf.buffer;
}

export const senderConfig = () => ({
  email: process.env.INVITE_SENDER_EMAIL || process.env.GOOGLE_SA_IMPERSONATE || '',
  name: process.env.INVITE_SENDER_NAME || 'Jindal Steel Angul Dashboards',
});

let tokenCache = null;
async function getToken(sender) {
  if (tokenCache && tokenCache.sender === sender && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  const clientEmail = process.env.GOOGLE_SA_CLIENT_EMAIL;
  const pem = process.env.GOOGLE_SA_PRIVATE_KEY;
  if (!clientEmail || !pem || !sender) throw new Error('Email is not configured (GOOGLE_SA_CLIENT_EMAIL / GOOGLE_SA_PRIVATE_KEY / INVITE_SENDER_EMAIL)');
  const now = Math.floor(Date.now() / 1000) - 30;
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: clientEmail, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600, sub: sender,
  }))}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToArrayBuffer(pem.replace(/\\n/g, '\n')), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(new Uint8Array(sig))}` }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(/unauthorized_client/.test(t)
      ? 'Gmail send is not authorised for the service account (admin must add scope gmail.send under domain-wide delegation)'
      : `Could not get a Gmail token (${res.status})`);
  }
  const j = await res.json();
  tokenCache = { sender, token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return j.access_token;
}

export async function sendInvite({ to, name, pages, baseUrl }) {
  const { email, name: fromName } = senderConfig();
  const token = await getToken(email);
  const mime = buildMime({ fromName, fromEmail: email, to, ...buildInvite({ name, pages, baseUrl }) });
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64url(mime) }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Gmail rejected the message (${res.status}) ${t.slice(0, 160)}`);
  }
}
