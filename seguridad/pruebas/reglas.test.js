import { after, before, beforeEach, describe, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, setLogLevel, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { BASE, DATOS } from './datos.js';

setLogLevel('silent'); // los rechazos son esperados
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-funetec',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
});
after(() => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const lote = writeBatch(ctx.firestore());
    for (const [col, docs] of Object.entries(DATOS))
      for (const [id, datos] of Object.entries(docs)) lote.set(doc(ctx.firestore(), BASE, col, id), datos);
    await lote.commit();
  });
});

// como('ana').lee('courses', 'c1') -> operaciones hechas como ese usuario
function operaciones(db) {
  const ref = (col, id) => doc(db, BASE, col, id);
  return {
    lee: (col, id) => getDoc(ref(col, id)),
    lista: (col, ...filtros) =>
      getDocs(query(collection(db, BASE, col), ...filtros.map(([c, v]) => where(c, '==', v)))),
    crea: (col, datos, id) => (id ? setDoc(ref(col, id), datos) : addDoc(collection(db, BASE, col), datos)),
    cambia: (col, id, datos) => updateDoc(ref(col, id), datos),
    borra: (col, id) => deleteDoc(ref(col, id)),
  };
}
const como = (uid) => operaciones(env.authenticatedContext(uid).firestore());
const sinSesion = () => operaciones(env.unauthenticatedContext().firestore());
const anonimo = () => operaciones(env.authenticatedContext('visitante',
  { firebase: { sign_in_provider: 'anonymous' } }).firestore());

const si = assertSucceeds;
const no = assertFails;
const COLECCIONES = Object.keys(DATOS);

describe('Sin acceso', () => {
  for (const [nombre, quien] of [
    ['sin sesion', sinSesion], ['anonimo', anonimo],
    ['estudiante inactivo', () => como('inactiva')], ['admin inactivo', () => como('adminInactivo')],
  ]) {
    test(`${nombre}: no lee ni escribe ninguna coleccion`, async () => {
      for (const col of COLECCIONES) {
        const id = Object.keys(DATOS[col])[0];
        await no(quien().lee(col, id));
        await no(quien().lista(col));
        await no(quien().crea(col, DATOS[col][id], 'nuevo'));
        await no(quien().cambia(col, id, { x: 1 }));
        await no(quien().borra(col, id));
      }
    });
  }
  test('el inactivo tampoco lee lo que es suyo', async () => {
    await no(como('inactiva').lee('profiles', 'inactiva'));
    await no(como('inactiva').lee('courses', 'c1'));
    await no(como('inactiva').lista('progress', ['studentId', 'inactiva']));
  });
  test('una coleccion desconocida esta bloqueada incluso para el admin', async () => {
    await no(como('admin').lee('otra', 'x'));
    await no(como('admin').crea('otra', { a: 1 }));
  });
});

describe('Contrasenas y roles', () => {
  test('nadie lee la coleccion antigua users', async () => {
    for (const u of ['admin', 'profe', 'ana']) {
      await no(como(u).lee('users', 'ana'));
      await no(como(u).lista('users'));
    }
  });
  test('nadie cambia su rol ni crea perfiles desde el navegador', async () => {
    for (const u of ['ana', 'profe', 'admin']) {
      await no(como(u).cambia('profiles', u, { role: 'admin' }));
      await no(como(u).crea('profiles', { name: 'X', role: 'admin' }, 'intruso'));
    }
  });
  test('nadie se matricula a si mismo', async () => {
    for (const u of ['ana', 'profe'])
      await no(como(u).crea('memberships', { studentId: u, courseId: 'c2' }, `${u}_c2`));
  });
});

describe('Estudiante', () => {
  test('ve lo suyo', async () => {
    const ana = como('ana');
    await si(ana.lee('profiles', 'ana'));
    await si(ana.lista('memberships', ['studentId', 'ana']));
    await si(ana.lee('courses', 'c1'));
    await si(ana.lista('contents', ['courseId', 'c1']));
    await si(ana.lista('progress', ['studentId', 'ana']));
    await si(ana.lista('certificates', ['studentId', 'ana']));
    await si(ana.lista('notifications', ['userId', 'ana']));
    await si(ana.lista('cert_config'));
  });
  test('no ve lo de otros', async () => {
    const ana = como('ana');
    await no(ana.lee('profiles', 'beto'));
    await no(ana.lista('profiles'));
    await no(ana.lista('memberships', ['courseId', 'c1']));
    await no(ana.lee('courses', 'c2'));
    await no(ana.lista('courses'));
    await no(ana.lista('contents', ['courseId', 'c2']));
    await no(ana.lista('progress', ['studentId', 'beto']));
    await no(ana.lee('certificates', 'deBeto'));
    await no(ana.lee('notifications', 'nBeto'));
  });
  test('no ve respuestas de examenes, ni siquiera de su curso', async () => {
    await no(como('ana').lee('exams', 'ex1'));
    await no(como('ana').lista('exams', ['courseId', 'c1']));
    await no(como('ana').lee('exam_results', 'r1'));
  });
  test('completa modulos de lectura y video, uno por uno', async () => {
    const ana = como('ana');
    await si(ana.cambia('progress', 'pAna', { completedContentIds: ['pdf1'] }));
    await si(ana.cambia('progress', 'pAna', { completedContentIds: ['pdf1', 'video1'] }));
  });
  test('no hace trampa con el progreso', async () => {
    const ana = como('ana');
    const intenta = (datos) => no(ana.cambia('progress', 'pAna', datos));
    await intenta({ completedContentIds: ['taller1'] });
    await intenta({ completedContentIds: ['pdf2'] });
    await intenta({ completedContentIds: ['noexiste'] });
    await intenta({ completedContentIds: ['pdf1', 'video1'] });
    await intenta({ completedContentIds: 'pdf1' });
    await intenta({ completedContentIds: ['pdf1'], estadoExamen: 'aprobado' });
    await intenta({ estadoExamen: 'habilitado' });
    await intenta({ intentos: 0, studentId: 'beto' });
    await no(ana.crea('progress', DATOS.progress.pAna));
    await no(ana.cambia('progress', 'pBeto', { completedContentIds: ['pdf2'] }));
    await si(ana.cambia('progress', 'pAna', { completedContentIds: ['pdf1'] }));
    await intenta({ completedContentIds: ['pdf1', 'pdf1'] });
    await intenta({ completedContentIds: ['video1', 'video1'] });
    await intenta({ completedContentIds: [] });
  });
  test('no fabrica notas ni certificados', async () => {
    const ana = como('ana');
    await no(ana.crea('exam_results', { studentId: 'ana', courseId: 'c1', score: 100 }));
    await no(ana.crea('certificates', { studentId: 'ana', courseId: 'c1', status: 'approved', score: 100 }));
    await no(ana.cambia('certificates', 'pendiente', { status: 'approved' }));
    await no(ana.cambia('certificates', 'aprobado', { overrideName: 'Otra Persona' }));
  });
  test('no edita cursos, contenidos ni el diseno del certificado', async () => {
    const ana = como('ana');
    await no(ana.cambia('courses', 'c1', { name: 'X' }));
    await no(ana.cambia('contents', 'pdf1', { title: 'X' }));
    await no(ana.borra('contents', 'pdf1'));
    await no(ana.cambia('cert_config', 'cfg', { h1: 'X' }));
  });
  test('solo marca como leidas sus notificaciones', async () => {
    const ana = como('ana');
    await si(ana.cambia('notifications', 'nAna', { read: true }));
    await no(ana.cambia('notifications', 'nAna', { message: 'X' }));
    await no(ana.cambia('notifications', 'nBeto', { read: true }));
    await no(ana.crea('notifications', { userId: 'admin', message: '<img onerror=...>', read: false }));
  });
});

describe('Docente', () => {
  test('ve sus cursos y alumnos', async () => {
    const profe = como('profe');
    await si(profe.lee('courses', 'c1'));
    for (const col of ['memberships', 'contents', 'exams', 'progress', 'exam_results', 'certificates'])
      await si(profe.lista(col, ['courseId', 'c1']));
  });
  test('no ve los de otros docentes', async () => {
    const profe = como('profe');
    await no(profe.lee('courses', 'c2'));
    for (const col of ['memberships', 'contents', 'exams', 'progress', 'exam_results', 'certificates']) {
      await no(profe.lista(col, ['courseId', 'c2']));
      await no(profe.lista(col));
    }
    await no(profe.lista('profiles'));
    await no(profe.lee('profiles', 'ana'));
  });
  test('gestiona el contenido y los examenes de su curso', async () => {
    const profe = como('profe');
    await si(profe.cambia('courses', 'c1', { name: 'Nuevo nombre' }));
    await si(profe.crea('contents', { courseId: 'c1', title: 'T', type: 'taller', url: '', order: 3 }));
    await si(profe.cambia('contents', 'pdf1', { order: 5 }));
    await si(profe.borra('contents', 'pdf1'));
    await si(profe.cambia('exams', 'ex1', { passScore: 80 }));
    await si(profe.crea('exams', { ...DATOS.exams.ex1, contentId: 'taller1' }));
    await si(profe.borra('exams', 'ex1'));
  });
  test('no toca cursos ajenos ni mueve contenido entre cursos', async () => {
    const profe = como('profe');
    await no(profe.cambia('courses', 'c2', { name: 'X' }));
    await no(profe.crea('contents', { courseId: 'c2', title: 'T', type: 'taller', url: '' }));
    await no(profe.cambia('contents', 'pdf1', { courseId: 'c2' }));
    await no(profe.cambia('contents', 'pdf2', { courseId: 'c1' }));
    await no(profe.cambia('exams', 'ex2', { passScore: 1 }));
    await no(profe.borra('exams', 'ex2'));
  });
  test('no guarda datos invalidos', async () => {
    const profe = como('profe');
    await no(profe.cambia('contents', 'pdf1', { url: 'javascript:alert(1)' }));
    await no(profe.cambia('contents', 'pdf1', { type: 'otro' }));
    await no(profe.cambia('contents', 'pdf1', { title: '' }));
    await no(profe.cambia('exams', 'ex1', { passScore: 0 }));
    await no(profe.cambia('exams', 'ex1', { questions: [] }));
  });
  test('revisa certificados de su curso, sin alterar la nota', async () => {
    const profe = como('profe');
    await si(profe.cambia('certificates', 'pendiente', { status: 'approved' }));
    await si(profe.cambia('certificates', 'aprobado', { overrideName: 'Ana P.', overrideDate: '2026-01-01' }));
    await no(profe.cambia('certificates', 'aprobado', { score: 100 }));
    await no(profe.cambia('certificates', 'aprobado', { studentId: 'beto' }));
    await no(profe.cambia('certificates', 'deBeto', { overrideName: 'X' }));
    await no(profe.borra('certificates', 'aprobado'));
  });
  test('autoriza repetir examen solo si fue solicitado y en su curso', async () => {
    await si(como('profe').cambia('progress', 'pInactiva', { estadoExamen: 'habilitado' }));
    await no(como('profe').cambia('progress', 'pAna', { estadoExamen: 'habilitado' }));
    await no(como('profe').cambia('progress', 'pBeto', { estadoExamen: 'habilitado' }));
    await no(como('otroProfe').cambia('progress', 'pBeto', { estadoExamen: 'aprobado' }));
  });
});

describe('Administrador', () => {
  test('ve todo, salvo las contrasenas y notificaciones ajenas', async () => {
    const admin = como('admin');
    for (const col of COLECCIONES.filter((c) => !['users', 'enrollments', 'notifications'].includes(c)))
      await si(admin.lista(col));
    await no(admin.lista('notifications'));
  });
  test('gestiona cursos, examenes, certificados y configuracion', async () => {
    const admin = como('admin');
    await si(admin.crea('courses', { name: 'Nuevo', hours: '10' }));
    await si(admin.cambia('courses', 'c2', { name: 'X' }));
    await si(admin.cambia('exams', 'ex2', { passScore: 70 }));
    await si(admin.cambia('certificates', 'pendiente', { status: 'rejected' }));
    await si(admin.cambia('progress', 'pBeto', { estadoExamen: 'habilitado' }));
    await si(admin.cambia('cert_config', 'cfg', { h1: 'Nuevo' }));
  });
  test('no altera notas ni borra historial desde el navegador', async () => {
    const admin = como('admin');
    await no(admin.cambia('exam_results', 'r1', { score: 100 }));
    await no(admin.cambia('certificates', 'aprobado', { score: 100 }));
    await no(admin.borra('certificates', 'aprobado'));
    await no(admin.borra('courses', 'c1'));
  });
});
