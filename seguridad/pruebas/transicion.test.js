import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDocs, setDoc, setLogLevel, updateDoc } from 'firebase/firestore';
import { BASE } from './datos.js';

setLogLevel('silent');
let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-funetec-transicion',
    firestore: { rules: readFileSync(new URL('../firestore.transicion.rules', import.meta.url), 'utf8') },
  });
});
after(() => env?.cleanup());

// Las colecciones se leen del portal en uso, para que no se olvide ninguna.
const portal = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const bloque = portal.match(/const cache = \{([^}]*)\}/)[1];
const ACTUALES = [...bloque.matchAll(/(\w+)\s*:/g)].map((m) => m[1]);
const operaciones = (db, ruta) => [
  () => setDoc(doc(db, ruta, 'x'), { a: 1 }), () => getDocs(collection(db, ruta)),
  () => updateDoc(doc(db, ruta, 'x'), { a: 2 }), () => deleteDoc(doc(db, ruta, 'x')),
];

test('el portal actual conserva todas sus operaciones', async () => {
  if (ACTUALES.length !== 10) throw new Error(`Se esperaban 10 colecciones: ${ACTUALES}`);
  const db = env.authenticatedContext('anonimo').firestore();
  for (const c of ACTUALES) for (const op of operaciones(db, `${BASE}/${c}`)) await assertSucceeds(op());
});

test('sin sesion no se puede leer ni escribir nada', async () => {
  const db = env.unauthenticatedContext().firestore();
  for (const c of ACTUALES) for (const op of operaciones(db, `${BASE}/${c}`)) await assertFails(op());
});

test('lo demas queda cerrado, incluidas las colecciones del portal nuevo', async () => {
  const db = env.authenticatedContext('anonimo').firestore();
  for (const ruta of [`${BASE}/profiles`, `${BASE}/memberships`, `${BASE}/attempts`, 'otra', 'artifacts/otra/public/data/users'])
    for (const op of operaciones(db, ruta)) await assertFails(op());
});
