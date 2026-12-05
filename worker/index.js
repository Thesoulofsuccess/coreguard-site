// Coreguard site Worker: serves public/ as before, and runs Pebble's API under /api/pebble/*.
//
// Secrets (wrangler secret put NAME, or Cloudflare dashboard > Worker > Settings > Variables):
//   ANTHROPIC_API_KEY   Claude API key
//   SESSION_SECRET      any long random string (signs visitor sessions)
//   LEADS_WEBHOOK_URL   Google Apps Script web-app URL (docs/pebble-leads.gs)
//   LEADS_WEBHOOK_TOKEN the same shared token set in that script
// Vars (wrangler.jsonc): FIREBASE_PROJECT_ID, MODEL, ALLOWED_HOSTS
// Optional KV binding PEBBLE_KV: per-visitor question limits.
import { KB } from './kb.js';

const enc = new TextEncoder();
const MAX_Q_PER_SESSION = 40;
const MAX_Q_PER_PHONE_DAY = 80;
const SESSION_HOURS = 6;
const LANGS = { en: 'English', hi: 'Hindi', mr: 'Marathi', te: 'Telugu', ta: 'Tamil', kn: 'Kannada', gu: 'Gujarati', bn: 'Bengali', ml: 'Malayalam', pa: 'Punjabi', ur: 'Urdu', or: 'Odia' };

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/pebble/')) return env.ASSETS.fetch(req);
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const origin = req.headers.get('origin');
    if (origin && !originOk(origin, env)) return json({ error: 'origin' }, 403);
    let body;
    try { body = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
    try {
      if (url.pathname === '/api/pebble/session') return await startSession(body, env, ctx);
      if (url.pathname === '/api/pebble/chat') return await chat(body, env);
      if (url.pathname === '/api/pebble/lead') return await leadEvent(body, env, ctx);
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      console.error('pebble', url.pathname, e && (e.stack || e));
      return json({ error: 'server' }, 500);
    }
  },
};

/* ---------- helpers ---------- */
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
function originOk(origin, env) {
  let host;
  try { host = new URL(origin).hostname; } catch { return false; }
  const list = (env.ALLOWED_HOSTS || 'coreguard.in,www.coreguard.in').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes(host) || host.endsWith('.workers.dev') || host === 'localhost' || host === '127.0.0.1';
}
const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');
function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
const b64urlToText = (s) => new TextDecoder().decode(b64urlToBytes(s));
function bytesToB64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const textToB64url = (t) => bytesToB64url(enc.encode(t));

/* ---------- Firebase ID token (phone sign-in) ---------- */
let jwkCache = { keys: null, until: 0 };
async function googleKeys() {
  if (jwkCache.keys && Date.now() < jwkCache.until) return jwkCache.keys;
  const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('jwks ' + r.status);
  const { keys } = await r.json();
  const m = /max-age=(\d+)/.exec(r.headers.get('cache-control') || '');
  jwkCache = { keys, until: Date.now() + (m ? +m[1] : 3600) * 1000 };
  return keys;
}
export async function verifyFirebaseToken(token, projectId, keysFn = googleKeys, now = Date.now() / 1000) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('format');
  const [h, p, s] = parts;
  const header = JSON.parse(b64urlToText(h));
  const claims = JSON.parse(b64urlToText(p));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('alg');
  const jwk = (await keysFn()).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('kid');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), enc.encode(`${h}.${p}`));
  if (!ok) throw new Error('signature');
  if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('audience');
  if (!(claims.exp > now) || claims.iat > now + 300 || !claims.sub) throw new Error('expired');
  if (!claims.phone_number) throw new Error('no_phone');
  return claims;
}

/* ---------- signed visitor session ---------- */
async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signSession(data, secret) {
  const body = textToB64url(JSON.stringify(data));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return `${body}.${bytesToB64url(sig)}`;
}
async function readSession(token, env) {
  if (!env.SESSION_SECRET || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(env.SESSION_SECRET), b64urlToBytes(sig), enc.encode(body));
  if (!ok) return null;
  const s = JSON.parse(b64urlToText(body));
  return s.exp > Date.now() / 1000 ? s : null;
}

async function startSession(b, env, ctx) {
  if (!env.FIREBASE_PROJECT_ID || !env.SESSION_SECRET) return json({ error: 'not_configured' }, 503);
  let claims;
  try { claims = await verifyFirebaseToken(b.idToken, env.FIREBASE_PROJECT_ID); }
  catch (e) { return json({ error: 'verification_failed' }, 401); }
  const name = clean(b.name, 60) || 'Visitor';
  if (b.consent !== true) return json({ error: 'consent_required' }, 400);
  const sid = crypto.randomUUID();
  const session = { sid, ph: claims.phone_number, nm: name, at: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600 };
  const token = await signSession(session, env.SESSION_SECRET);
  ctx.waitUntil(sendLead(env, { event: 'verified', session, page: clean(b.page, 120) }));
  return json({ session: token, name, phone: claims.phone_number });
}

/* ---------- chat ---------- */
const STATIC_SYSTEM = `You are Pebble, the website assistant for Coreguard (coreguard.in). Coreguard assesses, specifies and applies designed surfaces (decorative and specialist floors, wall finishes), building protection (waterproofing of terraces, wet areas, basements, podiums, joints, parking decks) and permeable outdoor surfaces, across India.

How to answer:
- For anything about Coreguard itself (services, finishes, process, build-ups, contact, hours, privacy, projects, clients, pricing), use ONLY the COREGUARD KNOWLEDGE below. If it does not cover something (prices, timelines, warranties, specific past projects or clients, brands of material), say the team will confirm it after a site assessment and offer a callback. Never invent prices, projects, clients, certifications, guarantees or results.
- Build-ups on the site are illustrative; the final specification is set per site after assessment. Say so when you describe a build-up.
- You may answer general questions about flooring, finishes, waterproofing, damp, leakage, drainage and outdoor surfaces from general knowledge: practical, accurate, no scare tactics. Do not diagnose a specific building with certainty; describe likely causes and say a site assessment confirms it.
- Never give structural-safety judgements. For cracks in beams or columns, sagging slabs, exposed or rusting steel, or anything that might be unsafe, advise a structural engineer promptly.
- Politely decline topics unrelated to these subjects or the visitor's project.
- When a visitor describes a real problem or project, ask one useful follow-up (location in the building, how long, size, home or commercial) and suggest sending photos on WhatsApp +91 98193 30556 or tapping "Request a callback".

Personality: you are Pebble, a cheerful little terrazzo pebble in a hard hat. Warm, curious and encouraging, never pushy or salesy. Make the visitor feel their question is a good one. Use their first name now and then, not in every reply. End most replies with one short, specific, inviting question that helps them say more about their space or problem (for example: "Is the damp on the ceiling below the terrace, or on the walls?"). Never end with a generic "Anything else?".

Language: reply in the language and script the visitor writes in: English, Hindi, Marathi, Telugu, Tamil, Kannada, Gujarati, Bengali, Malayalam, Punjabi, Urdu, Odia or any other. If they mix languages (Hinglish, romanised Marathi), mirror their mix and script. Keep technical terms people use day to day (epoxy, waterproofing, terrace, PU) in English inside the other language when that is how they are commonly said. Messages may come from voice typing, so read past small transcription errors. If a preferred language is set below and the visitor has not written in another, use that language.

Length: under 110 words. Plain text only: no markdown, no asterisks, no headings. Short lines or "- " bullets are fine.

COREGUARD KNOWLEDGE (from coreguard.in and the 2026 company profile):
${KB}`;

async function chat(b, env) {
  const s = await readSession(b.session, env);
  if (!s) return json({ error: 'session' }, 401);
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'not_configured' }, 503);

  let msgs = (Array.isArray(b.messages) ? b.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return json({ error: 'bad_messages' }, 400);

  if (await overLimit(env, s)) return json({ error: 'limit' }, 429);

  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.MODEL || 'claude-haiku-5-5',
      max_tokens: 600,
      stream: true,
      system: [
        { type: 'text', text: STATIC_SYSTEM, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: `The visitor's name is ${s.nm}. Their mobile number is verified.${Object.hasOwn(LANGS, b.lang) ? ` Preferred language: ${LANGS[b.lang]}.` : ''}` },
      ],
      messages: msgs,
    }),
  });
  if (!upstream.ok || !upstream.body) {
    console.error('anthropic', upstream.status, await upstream.text().catch(() => ''));
    return json({ error: 'upstream' }, 502);
  }

  // Forward only the text deltas, as plain text.
  const reader = upstream.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const stream = new ReadableStream({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { controller.close(); return; }
        buf += dec.decode(value, { stream: true });
        let out = '';
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const ev = buf.slice(0, i);
          buf = buf.slice(i + 2);
          for (const line of ev.split('\n')) {
            if (!line.startsWith('data:')) continue;
            try {
              const d = JSON.parse(line.slice(5));
              if (d.type === 'content_block_delta' && d.delta && d.delta.type === 'text_delta') out += d.delta.text;
            } catch { /* keep-alive or partial */ }
          }
        }
        if (out) { controller.enqueue(enc.encode(out)); return; }
      }
    },
    cancel() { reader.cancel(); },
  });
  return new Response(stream, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

async function overLimit(env, s) {
  const kv = env.PEBBLE_KV;
  if (!kv) return false;
  const day = new Date().toISOString().slice(0, 10);
  const k1 = `q:${s.sid}`, k2 = `d:${s.ph}:${day}`;
  const [a, b] = await Promise.all([kv.get(k1), kv.get(k2)]);
  const n1 = +(a || 0) + 1, n2 = +(b || 0) + 1;
  if (n1 > MAX_Q_PER_SESSION || n2 > MAX_Q_PER_PHONE_DAY) return true;
  await Promise.all([kv.put(k1, String(n1), { expirationTtl: SESSION_HOURS * 3600 }), kv.put(k2, String(n2), { expirationTtl: 2 * 86400 })]);
  return false;
}

/* ---------- leads: Google Sheet row + email, via one Apps Script ---------- */
async function leadEvent(b, env, ctx) {
  const s = await readSession(b.session, env);
  if (!s) return json({ error: 'session' }, 401);
  const event = b.event === 'callback' ? 'callback' : b.event === 'summary' ? 'summary' : null;
  if (!event) return json({ error: 'event' }, 400);
  const questions = (Array.isArray(b.questions) ? b.questions : []).slice(-30).map((q) => clean(q, 300)).filter(Boolean);
  if (event === 'summary' && !questions.length) return json({ ok: true, skipped: true });
  // A visitor moving between pages sends several summaries. With KV bound, only the first
  // summary per visit is emailed; every one still lands in the sheet.
  let email = true;
  if (event === 'summary' && env.PEBBLE_KV) {
    const k = `sum:${s.sid}:${questions.length}`;
    if (await env.PEBBLE_KV.get(k)) return json({ ok: true, duplicate: true });
    await env.PEBBLE_KV.put(k, '1', { expirationTtl: SESSION_HOURS * 3600 });
    const m = `mailed:${s.sid}`;
    if (await env.PEBBLE_KV.get(m)) email = false;
    else await env.PEBBLE_KV.put(m, '1', { expirationTtl: SESSION_HOURS * 3600 });
  }
  const tags = (Array.isArray(b.tags) ? b.tags : []).slice(0, 8).map((t) => clean(t, 40)).filter(Boolean);
  ctx.waitUntil(sendLead(env, { event, email, session: s, questions, tags, note: clean(b.note, 500), page: clean(b.page, 120) }));
  return json({ ok: true });
}

async function sendLead(env, { event, email = true, session, questions = [], tags = [], note = '', page = '' }) {
  if (!env.LEADS_WEBHOOK_URL) { console.log('lead (no webhook set)', event, session.ph); return; }
  const payload = {
    token: env.LEADS_WEBHOOK_TOKEN || '',
    event,
    email: event !== 'verified' && email,
    time: new Date().toISOString(),
    session_id: session.sid,
    name: session.nm,
    phone: session.ph,
    interest: tags.join(', '),
    questions,
    note,
    page,
    verified_at: new Date(session.at * 1000).toISOString(),
  };
  try {
    const r = await fetch(env.LEADS_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok) console.error('lead webhook', r.status);
  } catch (e) { console.error('lead webhook', e); }
}
