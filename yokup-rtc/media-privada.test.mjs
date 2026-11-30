// MEDIA PRIVADA fase 1 (Carlos 30-11-2026: «Sí, pero que los enlaces antiguos sigan funcionando»).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mediaPrivadaActiva, accesoMedia, firmarUrl, firmarUrlsEnRespuesta, firmaValida, PARAM_EXP, PARAM_FIRMA } from "./src/media-privada.js";

const CORTE = Date.parse("2026-12-01T00:00:00Z");
const ON = { MEDIA_PRIVADA: "1", MEDIA_FIRMA_KEY: "k".repeat(40), MEDIA_PRIVADA_DESDE: "2026-12-01T00:00:00Z", ADMIRA_TELEGRAM_PANEL_KEY: "p".repeat(24) };
const OFF = { ...ON, MEDIA_PRIVADA: "" };
const KEY = "fleet/e0b832ada96e55c6.png";
const URL_M = "https://api.yokup.com/media/" + KEY;
const viejo = { uploaded: new Date(CORTE - 86400000) };
const nuevo = { uploaded: new Date(CORTE + 60000) };
const req = (u, h = {}) => new Request(u, { headers: h });
const AHORA = CORTE + 120000;

test("apagado por defecto: sin variable, sin secreto o sin corte no se activa", () => {
  assert.equal(mediaPrivadaActiva({}), false);
  assert.equal(mediaPrivadaActiva(OFF), false);
  assert.equal(mediaPrivadaActiva({ ...ON, MEDIA_FIRMA_KEY: "corta" }), false);
  assert.equal(mediaPrivadaActiva({ ...ON, MEDIA_PRIVADA_DESDE: "" }), false);
  assert.equal(mediaPrivadaActiva(ON), true);
});

test("apagado: todo se sirve como hoy, nuevo o viejo", async () => {
  assert.deepEqual(await accesoMedia(OFF, req(URL_M), KEY, nuevo, { ahora: AHORA }), { ok: true, privado: false });
});

test("encendido: lo subido antes del corte sigue público (enlaces antiguos)", async () => {
  assert.deepEqual(await accesoMedia(ON, req(URL_M), KEY, viejo, { ahora: AHORA }), { ok: true, privado: false });
});

test("encendido: lo nuevo sin credencial → no", async () => {
  const r = await accesoMedia(ON, req(URL_M), KEY, nuevo, { ahora: AHORA, requireAuth: async () => null });
  assert.equal(r.ok, false);
});

test("encendido: firma válida, llave del panel o sesión → sí", async () => {
  const firmada = await firmarUrl(ON, URL_M, AHORA);
  assert.match(firmada, new RegExp(PARAM_EXP + "=\\d+&" + PARAM_FIRMA + "="));
  assert.ok(!/[?&](sig|signature|key|token)=/i.test(firmada), "no choca con el filtro de Win95");
  assert.equal((await accesoMedia(ON, req(firmada), KEY, nuevo, { ahora: AHORA })).ok, true);
  assert.equal((await accesoMedia(ON, req(URL_M, { authorization: "Bearer " + "p".repeat(24) }), KEY, nuevo, { ahora: AHORA })).ok, true);
  assert.equal((await accesoMedia(ON, req(URL_M), KEY, nuevo, { ahora: AHORA, requireAuth: async () => ({ email: "x" }) })).ok, true);
  assert.equal((await accesoMedia(ON, req(URL_M, { authorization: "Bearer otra-cosa-larga-xx" }), KEY, nuevo, { ahora: AHORA })).ok, false);
});

test("encendido: firma caducada, de otra clave o manipulada → no", async () => {
  const firmada = new URL(await firmarUrl(ON, URL_M, AHORA));
  assert.equal(await firmaValida(ON, KEY, firmada.searchParams, AHORA + 40 * 86400000), false);
  assert.equal(await firmaValida(ON, "fleet/otra.png", firmada.searchParams, AHORA), false);
  firmada.searchParams.set(PARAM_EXP, String(Number(firmada.searchParams.get(PARAM_EXP)) + 3600));
  assert.equal(await firmaValida(ON, KEY, firmada.searchParams, AHORA), false);
});

test("lo que no es fleet/ no cambia aunque esté encendido", async () => {
  assert.deepEqual(await accesoMedia(ON, req("https://api.yokup.com/media/avatars/a.png"), "avatars/a.png", nuevo, { ahora: AHORA }), { ok: true, privado: false });
});

test("respuestas: apagado devuelve el mismo objeto Response", async () => {
  const r = new Response(JSON.stringify({ proof_image: URL_M }), { headers: { "content-type": "application/json" } });
  assert.equal(await firmarUrlsEnRespuesta(OFF, r, AHORA), r);
});

test("respuestas: encendido firma las URLs de media en el JSON y deja lo demás", async () => {
  const cuerpo = { missions: [{ proof_image: URL_M, live_shot: URL_M, otra: "https://evil.example.com/media/fleet/x.png", nota: "ver " + URL_M + " ok" }] };
  const r = await firmarUrlsEnRespuesta(ON, new Response(JSON.stringify(cuerpo), { status: 200, headers: { "content-type": "application/json" } }), AHORA);
  const d = await r.json();
  const m = d.missions[0];
  assert.match(m.proof_image, /\?yk_exp=\d+&yk_firma=[A-Za-z0-9_-]{32}$/);
  assert.equal(m.proof_image, m.live_shot);
  assert.equal(m.otra, cuerpo.missions[0].otra);
  assert.match(m.nota, /^ver https:\/\/api\.yokup\.com\/media\/fleet\/e0b832ada96e55c6\.png\?yk_exp=\d+&yk_firma=\S+ ok$/);
  // Releer en la misma hora da la misma URL (sin doble firma).
  const r2 = await firmarUrlsEnRespuesta(ON, new Response(JSON.stringify(d), { headers: { "content-type": "application/json" } }), AHORA);
  assert.equal((await r2.json()).missions[0].proof_image, m.proof_image);
});

test("respuestas: no-JSON intacto", async () => {
  const r = new Response("<html>" + URL_M, { headers: { "content-type": "text/html" } });
  assert.equal(await firmarUrlsEnRespuesta(ON, r, AHORA), r);
});

test("index.js: el GET /media pasa por accesoMedia y la salida por firmarUrlsEnRespuesta", () => {
  const src = readFileSync(new URL("./src/index.js", import.meta.url), "utf8");
  assert.match(src, /const acceso = await accesoMedia\(env, req, key, obj, \{ requireAuth \}\);/);
  assert.match(src, /acceso\.privado \? "private, max-age=3600" : "public, max-age=31536000, immutable"/);
  assert.match(src, /withCredentialCors\(await firmarUrlsEnRespuesta\(env, await worker_app\.fetch\(req, env, ctx\), Date\.now\(\), req\), req\)/);
});

test("revisión Morfeo #7988: una URL firmada que se guardó y caducó se renueva al salir", async () => {
  const vieja = await firmarUrl(ON, URL_M, AHORA);
  const luego = AHORA + 40 * 86400000;
  const r = await firmarUrlsEnRespuesta(ON, new Response(JSON.stringify({ proof_image: vieja, otra: URL_M + "?w=200" }), { headers: { "content-type": "application/json" } }), luego);
  const d = await r.json();
  assert.notEqual(d.proof_image, vieja);
  assert.equal((d.proof_image.match(/yk_exp=/g) || []).length, 1, "una sola firma");
  assert.equal(await firmaValida(ON, KEY, new URL(d.proof_image).searchParams, luego), true);
  assert.equal(d.otra, URL_M + "?w=200", "con otros parámetros no se toca");
});

test("revisión Morfeo #7988: la respuesta de subida (POST /fleet/media) sale sin firmar", async () => {
  const res = new Response(JSON.stringify({ ok: true, url: URL_M }), { headers: { "content-type": "application/json" } });
  const subida = new Request("https://api.yokup.com/fleet/media", { method: "POST" });
  assert.equal(await firmarUrlsEnRespuesta(ON, res, AHORA, subida), res);
  const lectura = new Request("https://api.yokup.com/fleet/missions");
  const r2 = await firmarUrlsEnRespuesta(ON, new Response(JSON.stringify({ url: URL_M }), { headers: { "content-type": "application/json" } }), AHORA, lectura);
  assert.match((await r2.json()).url, /yk_firma=/);
});
