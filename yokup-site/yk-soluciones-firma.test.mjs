// Media privada fase 2: el tablero de soluciones acepta la foto firmada que devuelve la API.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./yk-soluciones.js", import.meta.url), "utf8");
const FOTO = new Function("return " + /const FOTO = (\/.*\/i);/.exec(src)[1])();
const BASE = "https://api.yokup.com/media/fleet/e0b832ada96e55c6.png";

test("la foto canónica y la firmada pasan; otros parámetros u hosts no", () => {
  assert.ok(FOTO.test(BASE));
  assert.ok(FOTO.test(BASE + "?yk_exp=1796090400&yk_firma=FCZmp9ZuivP6orE6RQ10h2Dy4fxrSGef"));
  assert.ok(!FOTO.test(BASE + "?token=x"));
  assert.ok(!FOTO.test(BASE + "?yk_exp=1&yk_firma=abc\"onerror=1"));
  assert.ok(!FOTO.test("https://evil.example/media/fleet/e0b832ada96e55c6.png"));
});

test("supervisor.html rompe la caché del módulo", () => {
  assert.match(readFileSync(new URL("./supervisor.html", import.meta.url), "utf8"), /yk-soluciones\.js\?v=r2-media-firmada/);
});
