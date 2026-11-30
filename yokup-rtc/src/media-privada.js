// MEDIA PRIVADA · fase 1 (Carlos, 30-11-2026: «Sí, pero que los enlaces antiguos sigan funcionando»).
//
// Las capturas de /media/fleet/* eran públicas para siempre. Con el interruptor ENCENDIDO:
//   · lo subido ANTES de MEDIA_PRIVADA_DESDE sigue abriéndose sin login (enlaces antiguos intactos);
//   · lo subido DESPUÉS solo se abre con un enlace firmado que caduca (?yk_exp=…&yk_firma=…), con la
//     llave del panel en Authorization (servidor a servidor: Win95, bot-inbox) o con sesión de yokup;
//   · el worker firma él mismo todas las URLs /media/fleet/* que devuelve en sus JSON (incluida la
//     lista pública /fleet/missions), así los consumidores actuales siguen pintando las imágenes.
// Con el interruptor APAGADO (por defecto) no cambia NADA: ni el GET /media ni las respuestas.
//
// Variables: MEDIA_PRIVADA="1" (interruptor), MEDIA_PRIVADA_DESDE (ISO o ms: corte de antigüedad),
// MEDIA_FIRMA_TTL (segundos, por defecto 86400) y el secreto MEDIA_FIRMA_KEY (wrangler secret).
// Si falta el secreto o el corte, el interruptor se considera apagado (falla abierto = como hoy).
// Nombres de parámetro sin «sig»/«key»/«token»: el filtro de imágenes de Win95 los rechaza.

const enc = new TextEncoder();
export const PARAM_EXP = "yk_exp";
export const PARAM_FIRMA = "yk_firma";
const KEY_RE = /^fleet\/[A-Za-z0-9._-]+$/;
// URL de media en un JSON: host propio + /media/fleet/<clave>, sin parámetros o solo con una firma
// nuestra previa (yk_exp/yk_firma) que se RENUEVA (revisión de Morfeo #7988: una URL firmada que se
// guardó caducaría y no se volvería a firmar). Con otros parámetros, no se toca.
const URL_RE = /https:\/\/(api\.yokup\.com|yokup-rtc\.[a-z0-9-]+\.workers\.dev)\/media\/(fleet\/[A-Za-z0-9._-]+)(?:\?yk_exp=\d+&yk_firma=[A-Za-z0-9_-]+)?(?![A-Za-z0-9._?&\/-])/g;
/** Respuestas que NO se firman: la de subida (POST /fleet/media) devuelve la URL canónica, que es
 *  la que el cliente guarda como evidencia; se firma al salir cada vez que se lee. */
export function sinFirmaEnSalida(req) {
  try { return req.method === "POST" && new URL(req.url).pathname === "/fleet/media"; } catch (_) { return false; }
}

export function corteMs(env) {
  const raw = String((env && env.MEDIA_PRIVADA_DESDE) || "").trim();
  if (!raw) return 0;
  const n = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function mediaPrivadaActiva(env) {
  return !!(env && String(env.MEDIA_PRIVADA || "") === "1" && String(env.MEDIA_FIRMA_KEY || "").length >= 32 && corteMs(env) > 0);
}

function ttlSeg(env) {
  const n = Number(env && env.MEDIA_FIRMA_TTL);
  return Number.isFinite(n) && n >= 300 && n <= 30 * 86400 ? Math.floor(n) : 86400;
}

function b64u(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(env, texto) {
  const k = await crypto.subtle.importKey("raw", enc.encode("yokup-media-v1\0" + env.MEDIA_FIRMA_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", k, enc.encode(texto))).slice(0, 32);
}

function igual(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Caducidad redondeada a la hora: la misma URL durante un rato (cacheable en el navegador). */
export function caducidad(env, ahora = Date.now()) {
  const hora = 3600;
  return (Math.floor(ahora / 1000 / hora) * hora) + ttlSeg(env) + hora;
}

export async function firmaDe(env, key, exp) {
  return hmac(env, key + "\n" + exp);
}

export async function firmarUrl(env, url, ahora = Date.now()) {
  if (!mediaPrivadaActiva(env)) return url;
  let u;
  try { u = new URL(url); } catch (_) { return url; }
  const key = decodeURIComponent(u.pathname.replace(/^\/media\//, ""));
  if (!KEY_RE.test(key)) return url;
  const exp = caducidad(env, ahora);
  u.searchParams.set(PARAM_EXP, String(exp));
  u.searchParams.set(PARAM_FIRMA, await firmaDe(env, key, exp));
  return u.toString();
}

export async function firmaValida(env, key, params, ahora = Date.now()) {
  const exp = Number(params && params.get(PARAM_EXP));
  const firma = String((params && params.get(PARAM_FIRMA)) || "");
  if (!Number.isFinite(exp) || exp * 1000 < ahora || !firma) return false;
  return igual(firma, await firmaDe(env, key, exp));
}

function llavePanel(env, req) {
  const llave = String((env && env.ADMIRA_TELEGRAM_PANEL_KEY) || "").trim();
  const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.get("authorization") || ""));
  return !!(llave && llave.length >= 16 && m && igual(m[1], llave));
}

/**
 * ¿Se puede servir este objeto? Apagado: siempre (como hoy). Encendido: lo antiguo y lo que no es
 * fleet/ siguen públicos; lo nuevo de fleet/ pide firma, llave del panel o sesión.
 * Devuelve { ok, privado }.
 */
export async function accesoMedia(env, req, key, obj, { requireAuth, ahora = Date.now() } = {}) {
  if (!mediaPrivadaActiva(env) || !KEY_RE.test(key)) return { ok: true, privado: false };
  const subido = obj && obj.uploaded ? new Date(obj.uploaded).getTime() : 0;
  if (subido && subido < corteMs(env)) return { ok: true, privado: false };
  if (obj && obj.customMetadata && obj.customMetadata.retracted_at) return { ok: true, privado: false };
  const params = new URL(req.url).searchParams;
  if (await firmaValida(env, key, params, ahora)) return { ok: true, privado: true };
  if (llavePanel(env, req)) return { ok: true, privado: true };
  if (requireAuth) {
    try { if (await requireAuth(env, req)) return { ok: true, privado: true }; } catch (_) {}
  }
  return { ok: false, privado: true };
}

/** Firma las URLs /media/fleet/* de una respuesta JSON del worker. Apagado o no-JSON: la misma respuesta. */
export async function firmarUrlsEnRespuesta(env, res, ahora = Date.now(), req = null) {
  if (!mediaPrivadaActiva(env) || !res || res.status === 101 || res.webSocket) return res;
  if (req && sinFirmaEnSalida(req)) return res;
  const ct = String(res.headers.get("content-type") || "");
  if (!/application\/json/i.test(ct)) return res;
  const texto = await res.text();
  const claves = new Set();
  for (const m of texto.matchAll(URL_RE)) claves.add(m[2]);
  if (!claves.size) return new Response(texto, { status: res.status, statusText: res.statusText, headers: res.headers });
  const exp = caducidad(env, ahora);
  const firmas = new Map();
  for (const k of claves) firmas.set(k, await firmaDe(env, k, exp));
  const nuevo = texto.replace(URL_RE, (todo, host, key) => `https://${host}/media/${key}?${PARAM_EXP}=${exp}&${PARAM_FIRMA}=${firmas.get(key)}`);
  const h = new Headers(res.headers);
  h.delete("content-length");
  return new Response(nuevo, { status: res.status, statusText: res.statusText, headers: h });
}
