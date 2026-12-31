// Recorridos completos: inicio de sesion, funciones y reglas reales, en el simulador.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import admin from 'firebase-admin';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { correoDeAcceso } from '../supabase/functions/portal/cuenta.js';
import { arrancaServidor, URL_SERVIDOR } from './arranque.js';
import { BASE } from './datos.js';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
const PROYECTO = 'demo-funetec';
const CLAVE = 'ficticia1';
const servidor = admin.initializeApp({ projectId: PROYECTO });
const db = servidor.firestore();
const col = (c) => db.collection(`${BASE}/${c}`);
const lee = async (c, i) => (await col(c).doc(i).get()).data();
const busca = async (c, filtros) => {
  let q = col(c);
  for (const [k, v] of Object.entries(filtros)) q = q.where(k, '==', v);
  return (await q.get()).docs.map((d) => ({ id: d.id, ...d.data() }));
};

const apps = [];
async function entra(documento, clave = CLAVE) {
  const app = initializeApp({ projectId: PROYECTO, apiKey: 'falsa' }, `app${apps.length}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  if (documento) await signInWithEmailAndPassword(auth, correoDeAcceso(documento), clave);
  return async (funcion, datos) => {
    const r = await fetch(URL_SERVIDOR, {
      method: 'POST',
      headers: auth.currentUser ? { authorization: `Bearer ${await auth.currentUser.getIdToken()}` } : {},
      body: JSON.stringify({ funcion, datos }),
    });
    const cuerpo = await r.json();
    if (cuerpo.error) throw Object.assign(new Error(cuerpo.error.message), { ...cuerpo.error, estado: r.status });
    return cuerpo.data;
  };
}
const falla = (promesa, codigo) => assert.rejects(promesa, { code: codigo });

let apaga, jefe, profe, otroProfe, ana, beto;

before(async () => {
  apaga = await arrancaServidor();
  for (const [uid, documento, role] of [
    ['admin', 'admin@funetec.com', 'admin'], ['profe', '10', 'docente'], ['otroProfe', '11', 'docente'],
    ['ana', '1', 'student'], ['beto', '2', 'student'],
  ]) await servidor.auth().createUser({ uid, email: correoDeAcceso(documento), password: CLAVE });
  [jefe, profe, otroProfe, ana, beto] = await Promise.all(
    ['admin@funetec.com', '10', '11', '1', '2'].map((d) => entra(d)));
});
after(async () => { apaga(); await Promise.all([...apps.map(deleteApp), servidor.delete()]); });

const pregunta = (n) => ({ q: `P${n}`, options: [`bien${n}`, `mal${n}a`, `mal${n}b`], correctIdx: 0 });
beforeEach(async () => {
  await db.recursiveDelete(db.collection('artifacts'));
  const p = (name, role, document) => ({ name, role, document, active: true });
  const m = (studentId, courseId) => ({ studentId, courseId, studentName: studentId, studentDocument: 'x' });
  const datos = {
    profiles: {
      admin: p('Admin', 'admin', 'admin@funetec.com'), profe: p('Profe', 'docente', '10'),
      otroProfe: p('Otro', 'docente', '11'), ana: p('Ana', 'student', '1'), beto: p('Beto', 'student', '2'),
    },
    memberships: { profe_c1: m('profe', 'c1'), ana_c1: m('ana', 'c1'), otroProfe_c2: m('otroProfe', 'c2') },
    courses: { c1: { name: 'Uno' }, c2: { name: 'Dos' } },
    contents: { pdf: { courseId: 'c1', type: 'pdf' }, taller: { courseId: 'c1', type: 'taller' } },
    exams: {
      final: { courseId: 'c1', passScore: 60, questions: [1, 2, 3].map(pregunta) },
      deTaller: { courseId: 'c1', contentId: 'taller', passScore: 60, questions: [pregunta(9)] },
    },
    // ID distinto al nuevo formato: asi son los registros existentes.
    progress: { viejo: { studentId: 'ana', courseId: 'c1', completedContentIds: ['pdf', 'taller'], intentos: 0, estadoExamen: 'pendiente' } },
  };
  const lote = db.batch();
  for (const [c, docs] of Object.entries(datos))
    for (const [i, d] of Object.entries(docs)) lote.set(col(c).doc(i), d);
  await lote.commit();
});

const responde = (ev, bien) => ev.questions.map((q) => q.options.findIndex((o) => o.startsWith('bien') === bien));
async function presenta(quien, bien, extra = {}) {
  const ev = await quien('iniciarEvaluacion', { courseId: 'c1', ...extra });
  return quien('enviarEvaluacion', { courseId: 'c1', ...extra, version: ev.version, answers: responde(ev, bien) });
}
const nuevo = (extra = {}) =>
  ({ name: 'Nueva', document: '555', email: '', password: 'secreta', role: 'student', courses: ['c1'], ...extra });

describe('Permisos', () => {
  test('sin sesion o con otro rol, ninguna funcion responde', async () => {
    const nadie = await entra(null);
    const soloAdmin = ['guardarUsuario', 'eliminarUsuario'];
    const personal = ['crearCurso', 'eliminarCurso', 'revisarCertificado', 'autorizarRepeticion', 'autorizarSubida'];
    const alumno = ['iniciarEvaluacion', 'enviarEvaluacion', 'solicitarRepeticion'];
    for (const f of [...soloAdmin, ...personal, ...alumno]) await falla(nadie(f, {}), 'unauthenticated');
    for (const f of [...soloAdmin, ...personal]) await falla(ana(f, {}), 'permission-denied');
    for (const f of [...soloAdmin, ...alumno]) await falla(profe(f, {}), 'permission-denied');
  });
  test('una cuenta desactivada pierde el acceso aunque tenga la sesion abierta', async () => {
    await col('profiles').doc('ana').update({ active: false });
    await falla(ana('iniciarEvaluacion', { courseId: 'c1' }), 'permission-denied');
  });
});

describe('Archivos', () => {
  test('el docente sube PDF solo a su curso, e imagenes', async () => {
    const pdf = { tipo: 'application/pdf', courseId: 'c1' };
    const { subirA, url } = await profe('autorizarSubida', pdf);
    assert.match(url, /\/object\/public\/cursos\/c1\/[\w-]+\.pdf$/);
    const subida = await fetch(subirA, { method: 'PUT', headers: { 'content-type': pdf.tipo }, body: 'contenido' });
    assert.equal(subida.status, 200);
    assert.equal(await (await fetch(url)).text(), 'contenido');
    assert.match((await profe('autorizarSubida', { tipo: 'image/png' })).url, /cursos\/imagenes\/[\w-]+\.png$/);
    await falla(otroProfe('autorizarSubida', pdf), 'permission-denied');
    await falla(jefe('autorizarSubida', { ...pdf, courseId: '..%2Fx' }), 'invalid-argument');
    for (const tipo of ['text/html', 'image/svg+xml', 'constructor', undefined])
      await falla(profe('autorizarSubida', { tipo, courseId: 'c1' }), 'invalid-argument');
  });
});

describe('Peticiones', () => {
  test('rechaza funciones desconocidas, tokens falsos y cuerpos ilegibles', async () => {
    for (const f of ['noExiste', '__proto__', 'constructor']) await falla(jefe(f, {}), 'not-found');
    const pide = (body, headers) => fetch(URL_SERVIDOR, { method: 'POST', body, headers });
    assert.equal((await pide('{', {})).status, 404);
    assert.equal((await pide('{"funcion":"crearCurso"}', { authorization: 'Bearer a.b.c' })).status, 401);
    const previa = await fetch(URL_SERVIDOR, { method: 'OPTIONS' });
    assert.equal(previa.status, 204);
    assert.match(previa.headers.get('access-control-allow-headers'), /authorization/);
  });
});

describe('Usuarios', () => {
  test('crear, entrar, editar, desactivar y eliminar', async () => {
    const { userId } = await jefe('guardarUsuario', nuevo());
    try {
      assert.equal(JSON.stringify(await lee('profiles', userId)).includes('secreta'), false);
      assert.equal((await lee('memberships', `${userId}_c1`)).studentName, 'Nueva');
      assert.equal((await lee('progress', `${userId}_c1`)).estadoExamen, 'pendiente');
      await entra('555', 'secreta');

      await jefe('guardarUsuario', nuevo({ userId, name: 'Renombrada', document: '556', password: '', courses: ['c2'] }));
      assert.equal(await lee('memberships', `${userId}_c1`), undefined);
      assert.equal((await lee('memberships', `${userId}_c2`)).studentName, 'Renombrada');
      assert.ok(await lee('progress', `${userId}_c1`), 'conserva el progreso del curso retirado');
      await entra('556', 'secreta');
      await assert.rejects(entra('555', 'secreta'));

      await jefe('guardarUsuario', nuevo({ userId, document: '556', password: '', active: false }));
      await assert.rejects(entra('556', 'secreta'), { code: 'auth/user-disabled' });
    } finally {
      await jefe('eliminarUsuario', { userId });
    }
    for (const c of ['memberships', 'progress']) assert.equal((await busca(c, { studentId: userId })).length, 0);
    assert.equal(await lee('profiles', userId), undefined);
    await assert.rejects(entra('556', 'secreta'));
  });
  test('rechaza cedula repetida, clave corta, rol y curso inexistentes', async () => {
    await falla(jefe('guardarUsuario', nuevo({ document: '1' })), 'already-exists');
    await falla(jefe('guardarUsuario', nuevo({ password: '123' })), 'invalid-argument');
    await falla(jefe('guardarUsuario', nuevo({ role: 'jefe' })), 'invalid-argument');
    await falla(jefe('guardarUsuario', nuevo({ courses: ['nada'] })), 'not-found');
    assert.equal((await col('profiles').get()).size, 5);
  });
  test('no duplica un progreso existente', async () => {
    await jefe('guardarUsuario', nuevo({ userId: 'ana', document: '1', password: '' }));
    assert.equal((await busca('progress', { studentId: 'ana' })).length, 1);
  });
  test('el administrador no se bloquea a si mismo', async () => {
    const yo = nuevo({ userId: 'admin', document: 'admin@funetec.com', password: '', courses: [] });
    await falla(jefe('guardarUsuario', yo), 'failed-precondition');
    await falla(jefe('guardarUsuario', { ...yo, role: 'admin', active: false }), 'failed-precondition');
    await falla(jefe('eliminarUsuario', { userId: 'admin' }), 'failed-precondition');
  });
});

describe('Cursos', () => {
  const curso = { name: 'Nuevo', description: 'D', hours: '20', imageUrl: 'https://ejemplo.test/a.png' };
  test('el docente crea un curso, queda asignado y puede eliminarlo', async () => {
    const { courseId } = await profe('crearCurso', curso);
    assert.ok(await lee('memberships', `profe_${courseId}`));
    await profe('eliminarCurso', { courseId });
    assert.equal(await lee('courses', courseId), undefined);
  });
  test('eliminar borra lo del curso, conserva resultados y no toca otros cursos', async () => {
    await col('exam_results').doc('r').set({ studentId: 'ana', courseId: 'c1' });
    await col('certificates').doc('k').set({ studentId: 'ana', courseId: 'c1' });
    await falla(otroProfe('eliminarCurso', { courseId: 'c1' }), 'permission-denied');
    assert.ok(await lee('courses', 'c1'));
    await profe('eliminarCurso', { courseId: 'c1' });
    for (const c of ['contents', 'exams', 'memberships', 'progress', 'certificates'])
      assert.equal((await busca(c, { courseId: 'c1' })).length, 0, c);
    assert.ok(await lee('exam_results', 'r'));
    assert.ok(await lee('courses', 'c2'));
    assert.ok(await lee('memberships', 'otroProfe_c2'));
  });
});

describe('Evaluaciones', () => {
  test('las preguntas llegan sin respuestas y no cambian al recargar', async () => {
    const a = await ana('iniciarEvaluacion', { courseId: 'c1' });
    assert.deepEqual(Object.keys(a.questions[0]).sort(), ['options', 'q']);
    assert.equal(JSON.stringify(a).includes('correct'), false);
    assert.deepEqual(await ana('iniciarEvaluacion', { courseId: 'c1' }), a);
  });
  test('si el docente edita el examen, el intento anterior deja de valer', async () => {
    const a = await ana('iniciarEvaluacion', { courseId: 'c1' });
    await col('exams').doc('final').update({ questions: [pregunta(7)] });
    assert.equal((await ana('iniciarEvaluacion', { courseId: 'c1' })).questions[0].q, 'P7');
    await falla(ana('enviarEvaluacion', { courseId: 'c1', version: a.version, answers: responde(a, true) }), 'failed-precondition');
  });
  test('aprobar: nota, certificado pendiente, aviso, revision y un solo intento', async () => {
    const r = await presenta(ana, true);
    assert.deepEqual(r, { score: 100, passed: true, passScore: 60, correct: 3, total: 3 });
    const [cert] = await busca('certificates', { studentId: 'ana' });
    assert.equal(cert.status, 'pending');
    assert.equal((await busca('notifications', { userId: 'admin' })).length, 1);
    assert.equal((await busca('exam_results', { studentId: 'ana' }))[0].details.length, 3);
    await falla(ana('iniciarEvaluacion', { courseId: 'c1' }), 'failed-precondition');

    await falla(otroProfe('revisarCertificado', { certId: cert.id, status: 'approved' }), 'permission-denied');
    await profe('revisarCertificado', { certId: cert.id, status: 'approved' });
    assert.ok((await lee('certificates', cert.id)).approvedAt);
    await falla(profe('revisarCertificado', { certId: cert.id, status: 'rejected' }), 'failed-precondition');
  });
  test('calificacion parcial: 1 de 3 da 33 y las vacias cuentan como error', async () => {
    const ev = await ana('iniciarEvaluacion', { courseId: 'c1' });
    const answers = responde(ev, true).map((a, i) => (i === 0 ? a : null));
    const r = await ana('enviarEvaluacion', { courseId: 'c1', version: ev.version, answers });
    assert.deepEqual([r.score, r.passed, r.correct], [33, false, 1]);
  });
  test('reprobar exige solicitar y recibir autorizacion para repetir', async () => {
    assert.equal((await presenta(ana, false)).passed, false);
    await falla(ana('iniciarEvaluacion', { courseId: 'c1' }), 'failed-precondition');
    await falla(profe('autorizarRepeticion', { progressId: 'viejo' }), 'failed-precondition');
    await ana('solicitarRepeticion', { courseId: 'c1' });
    await falla(ana('solicitarRepeticion', { courseId: 'c1' }), 'failed-precondition');
    await falla(ana('iniciarEvaluacion', { courseId: 'c1' }), 'failed-precondition');
    await falla(otroProfe('autorizarRepeticion', { progressId: 'viejo' }), 'permission-denied');
    await profe('autorizarRepeticion', { progressId: 'viejo' });
    assert.equal((await presenta(ana, true)).passed, true);
    assert.equal((await lee('progress', 'viejo')).intentos, 2);
  });
  test('certificado rechazado: repite y reutiliza el mismo certificado', async () => {
    await presenta(ana, true);
    const [cert] = await busca('certificates', { studentId: 'ana' });
    await jefe('revisarCertificado', { certId: cert.id, status: 'rejected' });
    assert.equal((await lee('progress', 'viejo')).estadoExamen, 'reprobado');
    await ana('solicitarRepeticion', { courseId: 'c1' });
    await jefe('autorizarRepeticion', { progressId: 'viejo' });
    await presenta(ana, true);
    const certs = await busca('certificates', { studentId: 'ana' });
    assert.deepEqual(certs.map((c) => [c.id, c.status]), [[cert.id, 'pending']]);
  });
  test('dos envios simultaneos cuentan como uno', async () => {
    const ev = await ana('iniciarEvaluacion', { courseId: 'c1' });
    const envio = { courseId: 'c1', version: ev.version, answers: responde(ev, true) };
    const r = await Promise.allSettled([ana('enviarEvaluacion', envio), ana('enviarEvaluacion', envio)]);
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal((await busca('certificates', { studentId: 'ana' })).length, 1);
    assert.equal((await lee('progress', 'viejo')).intentos, 1);
  });
  test('exige completar los modulos y estar matriculado', async () => {
    await col('progress').doc('viejo').update({ completedContentIds: ['pdf'] });
    await falla(ana('iniciarEvaluacion', { courseId: 'c1' }), 'failed-precondition');
    await falla(beto('iniciarEvaluacion', { courseId: 'c1' }), 'permission-denied');
  });
  test('taller: se repite hasta aprobar y completa el modulo', async () => {
    await col('progress').doc('viejo').update({ completedContentIds: ['pdf'] });
    const contentId = 'taller';
    assert.equal((await presenta(ana, false, { contentId })).passed, false);
    assert.equal((await presenta(ana, true, { contentId })).passed, true);
    const p = await lee('progress', 'viejo');
    assert.deepEqual([p.completedContentIds, p.intentos], [['pdf', 'taller'], 0]);
    await falla(ana('iniciarEvaluacion', { courseId: 'c1', contentId }), 'failed-precondition');
    await falla(ana('iniciarEvaluacion', { courseId: 'c1', contentId: 'pdf' }), 'not-found');
  });
  test('rechaza respuestas mal formadas sin gastar el intento', async () => {
    const { version } = await ana('iniciarEvaluacion', { courseId: 'c1' });
    for (const answers of [undefined, [0], [0, 0, 9], ['0', '0', '0'], [0, 0, 0, 0]])
      await falla(ana('enviarEvaluacion', { courseId: 'c1', version, answers }), 'invalid-argument');
    assert.equal((await lee('progress', 'viejo')).intentos, 0);
  });
});
