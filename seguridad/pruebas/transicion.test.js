import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, setLogLevel, updateDoc, where } from 'firebase/firestore';
import { BASE, DATOS } from './datos.js';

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

test('las cuentas nuevas: cada quien ve lo suyo y nadie las modifica', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const c of ['profiles', 'memberships'])
      for (const [id, d] of Object.entries(DATOS[c])) await setDoc(doc(ctx.firestore(), BASE, c, id), d);
  });
  const como = (uid) => env.authenticatedContext(uid).firestore();
  const de = (rol) => Object.entries(DATOS.profiles).find(([, p]) => p.role === rol && p.active !== false)[0];
  const [alumno, jefe] = [de('student'), de('admin')];
  await assertSucceeds(getDoc(doc(como(alumno), BASE, 'profiles', alumno)));
  await assertFails(getDoc(doc(como(alumno), BASE, 'profiles', jefe)));
  await assertFails(getDocs(collection(como(alumno), BASE, 'profiles')));
  await assertSucceeds(getDocs(query(collection(como(alumno), BASE, 'memberships'), where('studentId', '==', alumno))));
  await assertFails(getDocs(collection(como(alumno), BASE, 'memberships')));
  await assertSucceeds(getDocs(collection(como(jefe), BASE, 'profiles')));
  await assertSucceeds(getDocs(collection(como(jefe), BASE, 'memberships')));
  for (const uid of ['anonimo', alumno, jefe]) {
    await assertFails(updateDoc(doc(como(uid), BASE, 'profiles', alumno), { role: 'admin' }));
    await assertFails(setDoc(doc(como(uid), BASE, 'profiles', uid), { role: 'admin', active: true }));
    await assertFails(setDoc(doc(como(uid), BASE, 'memberships', 'x'), { studentId: uid, courseId: 'c1' }));
  }
});
