// Crea las cuentas, perfiles y matriculas nuevas a partir de los datos actuales.
// No borra ni cambia "users" ni "enrollments": el portal anterior sigue funcionando.
// Se puede repetir mientras se use el portal anterior: cuentas, claves y perfiles
// vuelven a quedar como en el. La ultima vez, el dia del cambio, se agrega --final:
// desde entonces no se puede repetir, porque borraria lo hecho en el portal nuevo.
//
//   node migracion/migrar.js --proyecto=ID              solo informa, no escribe
//   node migracion/migrar.js --proyecto=ID --aplicar    escribe
//   node migracion/migrar.js --proyecto=ID --aplicar --final
import { randomBytes, scryptSync } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import admin from 'firebase-admin';
import { correoDeAcceso } from '../supabase/functions/portal/cuenta.js';

const RAIZ = 'artifacts/funetec-lms/public/data';
const SCRYPT = { N: 16384, r: 8, p: 1 };

export async function migrar(app, { aplicar = false, final = false } = {}) {
  const db = app.firestore();
  const auth = app.auth();
  const col = (c) => db.collection(`${RAIZ}/${c}`);
  const lee = async (c) => (await col(c).get()).docs.map((d) => ({ ...d.data(), id: d.id }));
  const [usuarios, matriculas, cursos, examenes, progresos, certificados] = await Promise.all(
    ['users', 'enrollments', 'courses', 'exams', 'progress', 'certificates'].map(lee));

  const cierre = db.doc('migracion/estado'); // las reglas no permiten verlo ni cambiarlo
  // Los informes usan ID, no nombres ni cedulas.
  const bloqueos = [];
  if ((await cierre.get()).exists) bloqueos.push('la migración final ya se hizo: repetirla borraría lo hecho en el portal nuevo');
  const avisos = [];
  const porCorreo = new Map();
  for (const u of usuarios) {
    if (typeof u.document !== 'string' || !u.document.trim()) { bloqueos.push(`${u.id}: no tiene cédula`); continue; }
    if (typeof u.password !== 'string' || !u.password) bloqueos.push(`${u.id}: no tiene una contraseña válida`);
    const correo = correoDeAcceso(u.document);
    if (porCorreo.has(correo)) bloqueos.push(`${u.id} y ${porCorreo.get(correo)}: tienen la misma cédula`);
    porCorreo.set(correo, u.id);
    if (typeof u.password === 'string' && u.password.length < 6)
      avisos.push(`${u.id}: contraseña de menos de 6 caracteres; se conserva, conviene cambiarla`);
    if (u.document === 'admin@funetec.com' && u.password === 'admin123')
      bloqueos.push(`${u.id}: el administrador aún usa la clave inicial, que es pública. Cámbiala antes de migrar`);
  }
  if (!usuarios.some((u) => u.role === 'admin' && u.active !== false)) bloqueos.push('no hay ningún administrador activo');

  const usuarioPorId = new Map(usuarios.map((u) => [u.id, u]));
  const cursoIds = new Set(cursos.map((c) => c.id));
  const validas = new Map();
  let huerfanas = 0;
  for (const m of matriculas) {
    const [studentId, courseId] = [String(m.studentId), String(m.courseId)];
    if (!usuarioPorId.has(studentId) || !cursoIds.has(courseId)) huerfanas++;
    else validas.set(`${studentId}_${courseId}`, { studentId, courseId });
  }
  if (huerfanas) avisos.push(`${huerfanas} matrículas apuntan a usuarios o cursos que ya no existen; se omiten`);
  for (const [nombre, docs] of [['progresos', progresos], ['certificados', certificados]]) {
    const vistos = new Set();
    const repetidos = new Set();
    for (const d of docs) {
      const k = `${d.studentId}_${d.courseId}`;
      if (vistos.has(k)) repetidos.add(k);
      vistos.add(k);
    }
    if (repetidos.size) avisos.push(`${nombre} repetidos (usuario_curso): ${[...repetidos].join(', ')}`);
  }

  const rol = (u) => (['admin', 'docente'].includes(u.role) ? u.role : 'student'); // como hace hoy el portal
  const conProgreso = new Set(progresos.map((p) => `${p.studentId}_${p.courseId}`));
  const progresosNuevos = [...validas].filter(([k, m]) => rol(usuarioPorId.get(m.studentId)) === 'student' && !conProgreso.has(k));
  const conExamen = [...new Set(examenes.filter((e) => !e.contentId && cursoIds.has(e.courseId)).map((e) => e.courseId))];
  // El portal anterior descarga todo esto en cada visita. El plan gratuito incluye 50.000 lecturas al dia.
  const cuentas = await Promise.all(['users', 'courses', 'contents', 'exams', 'enrollments', 'progress', 'certificates',
    'exam_results', 'notifications', 'cert_config'].map(async (c) => (await col(c).count().get()).data().count));
  const lecturasPorVisita = cuentas.reduce((a, b) => a + b, 0);
  const informe = {
    usuarios: usuarios.length, matriculas: validas.size, progresosNuevos: progresosNuevos.length,
    cursosConExamen: conExamen.length, lecturasPorVisita, avisos, bloqueos, aplicado: false,
  };
  if (!aplicar || bloqueos.length) return informe;
  await auth.listUsers(1); // si falta permiso para gestionar cuentas, falla antes de escribir

  // Quien fue eliminado del portal anterior pierde tambien la cuenta nueva. Va primero,
  // para liberar su cedula por si se volvio a registrar.
  for (const p of await lee('profiles')) if (!usuarioPorId.has(p.id)) {
    await auth.deleteUser(p.id).catch((e) => { if (e.code !== 'auth/user-not-found') throw e; });
    await col('profiles').doc(p.id).delete();
  }

  for (const u of usuarios) {
    const cuenta = { email: correoDeAcceso(u.document), displayName: u.name || '', disabled: u.active === false };
    const existe = await auth.getUser(u.id).catch((e) => { if (e.code === 'auth/user-not-found') return null; throw e; });
    if (u.password.length >= 6) {
      if (existe) await auth.updateUser(u.id, { ...cuenta, password: u.password });
      else await auth.createUser({ uid: u.id, ...cuenta, password: u.password });
    }
    else {
      // createUser rechaza claves cortas; importar su resumen cifrado si se permite.
      if (existe) await auth.deleteUser(u.id); // importar no reemplaza una cuenta
      const salt = randomBytes(16);
      const r = await auth.importUsers([{
        uid: u.id, ...cuenta, passwordSalt: salt, passwordHash: scryptSync(u.password, salt, 64, SCRYPT),
      }], { hash: { algorithm: 'STANDARD_SCRYPT', memoryCost: SCRYPT.N, blockSize: SCRYPT.r, parallelization: SCRYPT.p, derivedKeyLength: 64 } });
      if (r.failureCount) throw new Error(`${u.id}: ${r.errors[0].error.message}`);
    }
  }

  const escritor = db.bulkWriter();
  const pendientes = [];
  const escribe = (p) => pendientes.push(p);
  for (const u of usuarios) escribe(escritor.set(col('profiles').doc(u.id), {
    name: u.name || '', document: u.document.trim(), email: u.email || '', role: rol(u), active: u.active !== false,
  }));
  for (const [k, m] of validas) {
    const u = usuarioPorId.get(m.studentId);
    escribe(escritor.set(col('memberships').doc(k),
      { ...m, studentName: u.name || '', studentDocument: u.document.trim(), role: rol(u) }));
  }
  for (const [k, m] of progresosNuevos) escribe(escritor.set(col('progress').doc(k),
    { ...m, completedContentIds: [], intentos: 0, estadoExamen: 'pendiente' }));
  for (const c of conExamen) escribe(escritor.update(col('courses').doc(c), { hasFinalExam: true }));
  await Promise.all([...pendientes, escritor.close()]);

  // Retira matriculas de una migracion anterior que ya no existan.
  for (const m of await lee('memberships')) if (!validas.has(m.id)) await col('memberships').doc(m.id).delete();
  if (final) await cierre.set({ final: new Date().toISOString() });
  return { ...informe, aplicado: true };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const projectId = process.argv.find((a) => a.startsWith('--proyecto='))?.split('=')[1];
  if (!projectId) { console.error('Indica el proyecto: --proyecto=ID'); process.exit(1); }
  process.env.GOOGLE_CLOUD_QUOTA_PROJECT ??= projectId; // Cloud Shell usa la cuenta de la persona
  const app = admin.initializeApp({ projectId, credential: admin.credential.applicationDefault() });
  const informe = await migrar(app, {
    aplicar: process.argv.includes('--aplicar'), final: process.argv.includes('--final'),
  });
  console.log(JSON.stringify(informe, null, 2));
  console.log(informe.aplicado ? 'Migración aplicada.' : 'No se escribió nada.');
  if (informe.bloqueos.length) process.exitCode = 1;
}
