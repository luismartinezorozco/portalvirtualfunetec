import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import admin from 'firebase-admin';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
const proyecto = 'demo-funetec-respaldo';
const raiz = 'artifacts/funetec-lms/public/data';

test('la copia guarda todo y permite recuperarlo sin cambios', async (t) => {
  const app = admin.initializeApp({ projectId: proyecto }, 'respaldo');
  const db = app.firestore();
  const carpeta = mkdtempSync(join(tmpdir(), 'respaldo-'));
  t.after(() => { rmSync(carpeta, { recursive: true }); return app.delete(); });
  const corre = (...a) => spawnSync(process.execPath,
    [fileURLToPath(new URL('../migracion/respaldo.js', import.meta.url)), `--proyecto=${proyecto}`, ...a], { cwd: carpeta, encoding: 'utf8' });

  assert.equal(corre().status, 1, 'sin datos no debe crear una copia vacia');
  assert.deepEqual(readdirSync(carpeta), []);

  const ana = { name: "Ana D'Ñandú", nota: 4.5, intentos: 2, active: true, vacio: null, fecha: admin.firestore.Timestamp.fromMillis(1e12),
    lista: [{ a: 1 }, 'b'], mapa: { x: [] } };
  const lote = db.bulkWriter();
  lote.set(db.doc(`${raiz}/users/ana`), ana);
  lote.set(db.doc(`${raiz}/cert_config/k`), { img: 'x'.repeat(900_000) });
  for (let i = 0; i < 650; i++) lote.set(db.doc(`${raiz}/progress/p${i}`), { i }); // mas de dos paginas
  await lote.close();

  const g = corre();
  assert.equal(g.status, 0, g.stderr);
  const [archivo] = readdirSync(carpeta);
  assert.equal(statSync(join(carpeta, archivo)).mode & 0o777, 0o600);
  assert.ok(!g.stdout.includes('Ñandú'), 'no muestra datos personales');

  await db.recursiveDelete(db.collection('artifacts'));
  await db.doc(`${raiz}/users/nuevo`).set({ a: 1 });
  assert.equal(corre(`--restaurar=${archivo}`).status, 0);
  assert.equal((await db.collection(`${raiz}/progress`).get()).size, 0, 'sin --aplicar no escribe');

  const r = corre(`--restaurar=${archivo}`, '--aplicar');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual((await db.doc(`${raiz}/users/ana`).get()).data(), ana);
  assert.equal((await db.collection(`${raiz}/progress`).get()).size, 650);
  assert.equal((await db.doc(`${raiz}/cert_config/k`).get()).data().img.length, 900_000);
  assert.ok((await db.doc(`${raiz}/users/nuevo`).get()).exists);
});
