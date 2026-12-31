// Ensayo completo: datos con el formato actual -> migracion -> portal nuevo en un navegador.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import admin from 'firebase-admin';
import { chromium } from 'playwright';
import { migrar } from '../migracion/migrar.js';
import { arrancaServidor } from './arranque.js';
import { BASE } from './datos.js';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
const servidor = admin.initializeApp({ projectId: 'demo-funetec' });
const db = servidor.firestore();
const col = (c) => db.collection(`${BASE}/${c}`);
const lee = async (c, i) => (await col(c).doc(i).get()).data();
const URL_PORTAL = 'http://127.0.0.1:5999/';
const MALICIOSO = '<img src=x onerror="window.atacado=1">';
const pregunta = (n) => ({ q: `P${n} <b> "x"`, options: [`bien${n}`, `mal${n}a`, `mal${n}b`], correctIdx: 0 });

const ANTIGUOS = {
  users: {
    u1: { name: 'Administrador', document: 'admin@funetec.com', email: 'admin@funetec.com', password: 'clave-admin', role: 'admin', active: true },
    prof: { name: 'Profe Prueba', document: '10', email: '', password: 'clave-profe', role: 'docente' },
    ana: { name: "Ana D'Arco", document: '1.234', email: '', password: 'clave-ana', role: 'student' },
    beto: { name: `Beto ${MALICIOSO}`, document: '2', email: '', password: 'clave-beto', role: 'student' },
    corta: { name: 'Clave Corta', document: '3', email: '', password: '123' },
    inact: { name: 'Inactiva', document: '4', email: '', password: 'clave-inact', role: 'student', active: false },
  },
  enrollments: {
    e1: { studentId: 'prof', courseId: 'c1' }, e2: { studentId: 'ana', courseId: 'c1' },
    e3: { studentId: 'beto', courseId: 'c1' }, e4: { studentId: 'ana', courseId: 'borrado' },
  },
  courses: {
    c1: { name: 'Curso "Avanzado" X', description: 'Descripción', hours: '48', imageUrl: 'https://ejemplo.test/a.png' },
    c2: { name: 'Curso ajeno', description: 'D', hours: '20', imageUrl: 'https://ejemplo.test/b.png' },
  },
  contents: {
    m1: { courseId: 'c1', title: 'Lectura <b>', type: 'pdf', url: 'https://ejemplo.test/a.pdf', order: 0 },
    m2: { courseId: 'c1', title: 'Taller', type: 'taller', url: '', order: 1 },
  },
  exams: {
    x1: { courseId: 'c1', passScore: 60, questions: [1, 2, 3].map(pregunta) },
    x2: { courseId: 'c1', contentId: 'm2', passScore: 60, questions: [pregunta(9)] },
  },
  // Incluye un modulo que ya fue eliminado del curso.
  progress: { p1: { studentId: 'ana', courseId: 'c1', completedContentIds: ['eliminado'], intentos: 0, estadoExamen: 'pendiente' } },
  notifications: { n1: { userId: 'u1', message: MALICIOSO, read: false, date: '2026-01-01T00:00:00Z' } },
};

let navegador, apaga;
const web = createServer((_, r) => r.setHeader('content-type', 'text/html; charset=utf-8')
  .end(readFileSync(new URL('../../index.html', import.meta.url))));
const errores = [];
before(async () => {
  apaga = await arrancaServidor();
  await db.recursiveDelete(db.collection('artifacts'));
  await db.recursiveDelete(db.collection('migracion'));
  const { users } = await servidor.auth().listUsers();
  if (users.length) await servidor.auth().deleteUsers(users.map((u) => u.uid));
  const lote = db.batch();
  for (const [c, docs] of Object.entries(ANTIGUOS)) for (const [i, d] of Object.entries(docs)) lote.set(col(c).doc(i), d);
  await lote.commit();
  await new Promise((listo) => web.listen(5999, '127.0.0.1', listo));
  navegador = await chromium.launch();
});
after(async () => { await navegador?.close(); web.close(); apaga?.(); await servidor.delete(); });

async function abre() {
  const contexto = await navegador.newContext({ acceptDownloads: true });
  const p = await contexto.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errores.push(e.message));
  if (process.env.VER_CONSOLA) p.on('console', (m) => console.log('[consola]', m.text()));
  await contexto.route('**/*', (ruta) => {
    const u = new URL(ruta.request().url());
    // Firebase se toma de node_modules: la prueba no depende de internet.
    if (u.host === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/12.19.0/'))
      return ruta.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' },
        body: readFileSync(new URL(`../node_modules/firebase/${u.pathname.split('/').pop()}`, import.meta.url)) });
    // Doble de jsPDF: anota los textos del certificado en lugar de dibujarlos.
    if (u.pathname.endsWith('/jspdf.umd.min.js')) return ruta.fulfill({ contentType: 'text/javascript', body: `
      window.textos = [];
      window.jspdf = { jsPDF: function () { return new Proxy({}, { get: (_, m) => (...a) => {
        if (m === 'text') window.textos.push(a[0]); if (m === 'save') window.archivo = a[0]; } }); } };` });
    return u.hostname === '127.0.0.1' ? ruta.continue() : ruta.abort();
  });
  await p.goto(URL_PORTAL);
  return p;
}
async function entra(documento, clave) {
  const p = await abre();
  await p.fill('#login-document', documento);
  await p.fill('#login-password', clave);
  await p.click('#login-form button[type=submit]');
  await p.waitForSelector('#app-view:not(.hidden) #main-content-area > *');
  return p;
}
const ve = (p, texto) => p.getByText(texto).first().waitFor();
async function pulsa(p, nombre) { // si hay una ventana abierta, el boton de la ventana
  const boton = p.getByRole('button', { name: nombre, exact: true });
  await boton.first().waitFor();
  const enVentana = p.locator('.modal-overlay').getByRole('button', { name: nombre, exact: true });
  await ((await enVentana.count()) ? enVentana : boton).first().click();
}
const menu = (p, nombre) => p.locator('#sidebar-nav a', { hasText: nombre }).click();
async function responde(p, bien, selector) {
  await p.waitForSelector(`${selector} button[type=submit]:enabled`);
  const opciones = p.locator(`${selector} input[type=radio]`);
  const textos = await opciones.evaluateAll((els) => els.map((e) => e.parentElement.innerText.trim()));
  const marcadas = new Set();
  const nombres = await opciones.evaluateAll((els) => els.map((e) => e.name));
  for (let i = 0; i < textos.length; i++)
    if (textos[i].startsWith('bien') === bien && !marcadas.has(nombres[i])) { marcadas.add(nombres[i]); await opciones.nth(i).check(); }
}

test('la migracion informa sin escribir y detecta bloqueos', async () => {
  const antes = await migrar(servidor);
  assert.deepEqual([antes.usuarios, antes.matriculas, antes.progresosNuevos, antes.aplicado], [6, 3, 1, false]);
  assert.deepEqual(antes.bloqueos, []);
  assert.equal(antes.lecturasPorVisita, Object.values(ANTIGUOS).flatMap(Object.keys).length);
  assert.equal(antes.avisos.length, 2);
  assert.equal((await col('profiles').get()).size, 0);
  assert.equal((await servidor.auth().listUsers()).users.length, 0);

  await col('users').doc('copia').set({ name: 'X', document: '10', password: 'otra-clave', role: 'student' });
  await col('users').doc('u1').update({ password: 'admin123' });
  const mala = await migrar(servidor, { aplicar: true });
  assert.equal(mala.aplicado, false);
  assert.equal(mala.bloqueos.length, 2);
  assert.equal((await col('profiles').get()).size, 0);
  await col('users').doc('copia').delete();
  await col('users').doc('u1').update({ password: 'clave-admin' });
});

test('la migracion crea lo nuevo, no cambia lo antiguo y se puede repetir', async () => {
  const fotos = async () => JSON.stringify(await Promise.all(['users', 'enrollments', 'exams', 'contents'].map(async (c) => (await col(c).get()).docs.map((d) => [d.id, d.data()]))));
  const antes = await fotos();
  for (let i = 0; i < 2; i++) assert.equal((await migrar(servidor, { aplicar: true })).aplicado, true);
  assert.equal(await fotos(), antes);
  const perfiles = (await col('profiles').get()).docs.map((d) => d.data());
  assert.equal(perfiles.length, 6);
  assert.ok(perfiles.every((p) => !('password' in p)));
  assert.equal((await lee('profiles', 'corta')).role, 'student');
  assert.equal((await lee('courses', 'c1')).hasFinalExam, true);
  assert.equal((await col('progress').get()).size, 2);
  assert.equal((await servidor.auth().listUsers()).users.length, 6);
});

test('repetir la migracion recoge claves cambiadas y usuarios eliminados, hasta la final', async () => {
  const entra = async (uid, clave) => (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: (await servidor.auth().getUser(uid)).email, password: clave }),
  })).ok;
  await col('users').doc('ido').set({ name: 'Ido', document: '77', password: 'clave-ido', role: 'admin' });
  await migrar(servidor, { aplicar: true });
  assert.equal(await entra('ido', 'clave-ido'), true);

  // Se elimina, se registra otra vez con la misma cedula, y Ana cambia su clave.
  await col('users').doc('ido').delete();
  await col('users').doc('ido2').set({ name: 'Ido', document: '77', password: 'clave-ido', role: 'student' });
  await col('users').doc('ana').update({ password: 'clave-ana-2' });
  await migrar(servidor, { aplicar: true });
  await assert.rejects(servidor.auth().getUser('ido'));
  assert.equal(await lee('profiles', 'ido'), undefined);
  assert.deepEqual([await entra('ido2', 'clave-ido'), await entra('ana', 'clave-ana'), await entra('ana', 'clave-ana-2')], [true, false, true]);

  await col('users').doc('ido2').delete();
  await col('users').doc('ana').update({ password: 'clave-ana' });
  assert.equal((await migrar(servidor, { aplicar: true, final: true })).aplicado, true);
  const otra = await migrar(servidor, { aplicar: true });
  assert.deepEqual([otra.aplicado, otra.bloqueos.length], [false, 1]);
});

test('acceso: rechaza claves malas y cuentas inactivas, y limpia la clave guardada', async () => {
  const p = await abre();
  await p.evaluate(() => localStorage.setItem('currentUser', '{"password":"vieja"}'));
  await p.reload();
  for (const [doc, clave, aviso] of [['1.234', 'mala', 'Cédula o contraseña incorrectas.'], ['4', 'clave-inact', 'Usuario inactivo']]) {
    await p.fill('#login-document', doc);
    await p.fill('#login-password', clave);
    await p.click('#login-form button[type=submit]');
    await ve(p, aviso);
  }
  assert.equal(await p.evaluate(() => localStorage.getItem('currentUser')), null);
  await p.context().close();
});

test('recorrido completo entre estudiante, docente y administrador', async () => {
  const ana = await entra('1.234', 'clave-ana');
  const profe = await entra('10', 'clave-profe');
  const jefe = await entra('admin@funetec.com', 'clave-admin');

  // Cada quien descarga solo lo suyo.
  const cache = (p, c) => p.evaluate((n) => window.DB.get(n), c);
  assert.deepEqual((await cache(ana, 'users')).map((u) => u.id), ['ana']);
  assert.deepEqual(await cache(ana, 'exams'), []);
  assert.deepEqual((await cache(profe, 'courses')).map((c) => c.id), ['c1']);
  assert.equal((await cache(jefe, 'users')).length, 6);

  // Estudiante: lectura, taller fallado, taller aprobado.
  await pulsa(ana, 'Continuar Curso');
  await ve(ana, 'Lectura <b>');
  await pulsa(ana, 'Marcar módulo como completado');
  await pulsa(ana, 'Comenzar Taller');
  await responde(ana, false, '#workshop-form');
  await pulsa(ana, 'Calificar Taller');
  await ve(ana, 'Obtuviste 0%');
  await pulsa(ana, 'Entendido');
  await responde(ana, true, '#workshop-form');
  await pulsa(ana, 'Calificar Taller');
  await ve(ana, 'Aprobaste el taller con 100%');
  await pulsa(ana, 'Entendido');

  // Examen: un cambio ajeno ya no borra las respuestas.
  await pulsa(ana, 'Presentar Examen');
  await ana.waitForSelector('#exam-form');
  assert.equal(await ana.evaluate(() => JSON.stringify(window.tempStudentExam).includes('correct')), false);
  await responde(ana, false, '#exam-form');
  await col('courses').doc('c1').update({ description: 'Cambio durante el examen' });
  await ana.waitForFunction(() => window.DB.get('courses')[0].description.startsWith('Cambio'));
  await ana.waitForTimeout(100);
  assert.equal(await ana.locator('#exam-form input:checked').count(), 3);
  await pulsa(ana, 'Enviar Respuestas');
  await ve(ana, 'No Aprobado');
  await ana.mouse.click(5, 5); // cerrar el aviso ya no permite repetir
  await ana.waitForFunction(() => !document.querySelector('.modal-overlay'));
  assert.equal(await ana.locator('#exam-form').count(), 0);
  await pulsa(ana, 'Solicitar repetir curso / evaluación');
  await ve(ana, 'Se ha enviado la solicitud');
  await pulsa(ana, 'Entendido');

  // Docente autoriza; el estudiante lo ve sin recargar y aprueba.
  await pulsa(profe, 'Autorizar Intento');
  await ve(profe, 'Examen habilitado nuevamente.');
  await pulsa(profe, 'Entendido');
  await pulsa(ana, 'Presentar Examen Nuevamente');
  await ana.waitForSelector('#exam-form');
  await responde(ana, true, '#exam-form');
  await pulsa(ana, 'Enviar Respuestas');
  await ve(ana, 'Calificación: 100%');
  await pulsa(ana, 'Ir a Mis Certificados');
  await ve(ana, 'En espera de aprobación');

  // Docente revisa; el apostrofo del nombre ya no bloquea los botones.
  await menu(profe, 'Certificados');
  await pulsa(profe, 'Detalles');
  await ve(profe, 'Detalle del Examen');
  await profe.getByRole('button', { name: 'Cerrar' }).click();
  await pulsa(profe, 'Aprobar');
  await profe.click('[title="Editar Certificado"]');
  assert.equal(await profe.inputValue('.modal-content [name=name]'), "Ana D'Arco");
  assert.equal(await profe.inputValue('.modal-content [name=course]'), 'Curso "Avanzado" X');
  await pulsa(profe, 'Cancelar');

  // El certificado imprime la fecha de aprobacion, no la de descarga.
  const [cert] = (await col('certificates').get()).docs;
  assert.ok(cert.data().approvedAt);
  await cert.ref.update({ approvedAt: '2025-03-04T15:00:00.000Z' });
  await ana.waitForFunction(() => window.DB.get('certificates')[0]?.approvedAt?.startsWith('2025'));
  await pulsa(ana, 'Descargar Certificado');
  await ana.waitForFunction(() => window.archivo);
  const textos = await ana.evaluate(() => window.textos);
  for (const t of ["ANA D'ARCO", 'CURSO "AVANZADO" X', 'Identificado con CC N.º 1.234', 'Dado en Barranquilla a los 4 días del mes de marzo de 2025.', 'Con una duración de ( 48 horas).'])
    assert.ok(textos.includes(t), t);

  // Administrador: nada del texto malicioso se ejecuta y las comillas se conservan.
  await menu(jefe, 'Usuarios');
  await jefe.locator('#users-table').getByText(MALICIOSO).waitFor();
  await jefe.click('.notification-btn');
  await jefe.locator('#notif-list').getByText(MALICIOSO).waitFor();
  assert.equal(await jefe.evaluate(() => window.atacado), undefined);
  await jefe.click('.notification-btn');

  await pulsa(jefe, 'Nuevo');
  await jefe.fill('.modal-content [name=name]', 'Nuevo Alumno');
  await jefe.fill('.modal-content [name=document]', '10');
  await jefe.fill('.modal-content [name=password]', 'clave-nueva');
  await jefe.locator('.modal-content [name=assign_courses][value=c1]').check();
  await pulsa(jefe, 'Guardar');
  await ve(jefe, 'La cédula ya está registrada.');
  await jefe.fill('.modal-content [name=document]', '77');
  await pulsa(jefe, 'Guardar');
  await jefe.locator('#users-table').getByText('Nuevo Alumno').waitFor();
  const nuevo = await entra('77', 'clave-nueva');
  await ve(nuevo, 'Curso "Avanzado" X');

  // Al eliminarlo pierde la sesion abierta.
  await jefe.locator('#users-table tr', { hasText: 'Nuevo Alumno' }).getByRole('button', { name: 'Eliminar' }).click();
  await jefe.locator('.modal-content').getByRole('button', { name: 'Eliminar' }).click();
  await nuevo.waitForSelector('#login-view:not(.hidden)');

  await menu(jefe, 'Cursos');
  await jefe.locator('.course-card', { hasText: 'Avanzado' }).getByRole('button', { name: 'Editar' }).click();
  assert.equal(await jefe.inputValue('#course-form [name=name]'), 'Curso "Avanzado" X');
  await jefe.setInputFiles('#course-form [name=imageFile]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('imagen') });
  await jefe.fill('#course-form [name=name]', 'Curso "Renovado" X');
  await pulsa(jefe, 'Guardar');
  await ana.waitForFunction(() => window.DB.get('courses')[0].name.includes('Renovado'));
  assert.match((await lee('courses', 'c1')).imageUrl, /\/cursos\/imagenes\/.+\.png$/);

  // Docente: contenido y examen de su curso.
  await menu(profe, 'Cursos');
  await pulsa(profe, 'Contenido');
  await pulsa(profe, 'Agregar Módulo');
  await profe.fill('.modal-content [name=title]', 'Video nuevo');
  await profe.fill('.modal-content [name=url]', 'https://www.youtube.com/watch?v=abcdefghijk');
  await pulsa(profe, 'Guardar');
  await ve(profe, 'Video nuevo');
  await pulsa(profe, 'Agregar Módulo');
  await profe.fill('.modal-content [name=title]', 'Guía nueva');
  await profe.selectOption('.modal-content [name=type]', 'pdf');
  await profe.setInputFiles('#content-file', { name: 'g.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-guia') });
  await pulsa(profe, 'Guardar');
  await ve(profe, 'Guía nueva');
  const guia = (await cache(profe, 'contents')).find((c) => c.title === 'Guía nueva');
  assert.equal(await (await fetch(guia.url)).text(), '%PDF-guia');
  await pulsa(profe, 'Editar Examen');
  assert.equal(await profe.locator('#questions-container input[type=text]').first().inputValue(), 'P1 <b> "x"');
  await profe.fill('#exam-score', '70');
  await pulsa(profe, 'Guardar');
  await profe.waitForFunction(() => window.DB.get('exams').some((e) => e.passScore === 70));
  await profe.waitForTimeout(200);
  assert.equal((await lee('exams', 'x1')).passScore, 70);

  // Cambio de contrasena y nueva entrada.
  await profe.click('#profile-btn-container');
  await profe.fill('[name=currentPassword]', 'equivocada');
  await profe.fill('[name=newPassword]', 'clave-profe-2');
  await profe.locator('.modal-content button[type=submit]').click();
  await ve(profe, 'La contraseña actual es incorrecta.');
  await pulsa(profe, 'Entendido');
  assert.equal(await profe.inputValue('[name=newPassword]'), 'clave-profe-2'); // no hay que escribirla otra vez
  await profe.fill('[name=currentPassword]', 'clave-profe');
  await profe.locator('.modal-content button[type=submit]').click();
  await ve(profe, 'Contraseña actualizada exitosamente.');
  await entra('10', 'clave-profe-2');

  // El estudiante tambien puede cambiar la suya.
  await ana.click('#profile-btn-container');
  await ana.fill('[name=currentPassword]', 'clave-ana');
  await ana.fill('[name=newPassword]', 'clave-ana-2');
  await ana.locator('.modal-content button[type=submit]').click();
  await ve(ana, 'Contraseña actualizada exitosamente.');
  await pulsa(ana, 'Entendido');
  await entra('1.234', 'clave-ana-2');

  // Cerrar sesion borra los datos en memoria; recargar conserva la sesion.
  await ana.reload();
  await ana.waitForSelector('#app-view:not(.hidden) #main-content-area > *');
  await ana.click('#logout-btn-container');
  await ana.waitForSelector('#login-form:not(.hidden)');
  assert.deepEqual(await cache(ana, 'courses'), []);
  assert.deepEqual(errores, []);
});

test('un toque fuera o un aviso no borran lo escrito en un formulario', async () => {
  const p = await entra('admin@funetec.com', 'clave-admin');
  const fuera = () => p.mouse.click(5, 300);
  const ventanas = () => p.locator('.modal-overlay').count();

  await menu(p, 'Usuarios');
  await pulsa(p, 'Nuevo');
  await p.fill('.modal-content [name=name]', 'Persona a medias');
  await fuera();
  assert.equal(await p.inputValue('.modal-content [name=name]'), 'Persona a medias');
  await pulsa(p, 'Cancelar');
  assert.equal(await ventanas(), 0);

  // Un aviso, por ejemplo por una imagen de otro formato, queda encima del curso.
  await menu(p, 'Cursos');
  await pulsa(p, 'Crear Curso');
  await p.fill('#course-form [name=name]', 'Curso a medias');
  await p.fill('#course-form [name=desc]', 'Texto largo');
  await p.setInputFiles('#course-form [name=imageFile]', { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('x') });
  await ve(p, 'Solo se permiten formatos JPG y PNG.');
  assert.equal(await ventanas(), 2);
  await fuera(); // cierra solo el aviso
  assert.equal(await ventanas(), 1);
  await fuera();
  assert.equal(await p.inputValue('#course-form [name=desc]'), 'Texto largo');

  // Si falla el servidor tambien se conserva, con la imagen elegida, y se puede reintentar.
  await p.setInputFiles('#course-form [name=imageFile]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('imagen') });
  await p.route('http://127.0.0.1:8000/**', (r) => r.abort());
  await pulsa(p, 'Guardar');
  await p.locator('.aviso').waitFor();
  await p.unroute('http://127.0.0.1:8000/**');
  await pulsa(p, 'Entendido');
  assert.equal(await p.inputValue('#course-form [name=name]'), 'Curso a medias');
  // Al reintentar se envia todo. El servidor rechaza la portada porque el almacen simulado no usa https.
  const envio = p.waitForRequest((r) => (r.postData() || '').includes('crearCurso'));
  await pulsa(p, 'Guardar');
  assert.match((await envio).postData(), /Curso a medias.*Texto largo/);
  await ve(p, 'La imagen de portada no es válida.');
  await pulsa(p, 'Entendido');
  assert.equal(await p.inputValue('#course-form [name=desc]'), 'Texto largo');
  await pulsa(p, 'Cancelar');
  assert.equal(await ventanas(), 0);

  // Agregar una pregunta conserva el puntaje; una ventana sin formulario si se cierra al tocar fuera.
  await p.locator('.course-card', { hasText: 'Renovado' }).getByRole('button', { name: 'Contenido' }).click();
  await pulsa(p, 'Editar Examen');
  await p.fill('#exam-score', '85');
  await pulsa(p, 'Agregar Pregunta');
  assert.equal(await p.inputValue('#exam-score'), '85');
  await pulsa(p, 'Cancelar');
  await menu(p, 'Cursos');
  await p.locator('.course-card', { hasText: 'Renovado' }).getByRole('button', { name: 'Eliminar' }).click();
  assert.equal(await ventanas(), 1);
  await fuera();
  assert.equal(await ventanas(), 0);
  assert.deepEqual(errores, []);
});
