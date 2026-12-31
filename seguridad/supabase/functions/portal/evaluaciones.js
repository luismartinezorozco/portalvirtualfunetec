import { ahora, col, db, error, exigeCurso, funcion, id, notificacion } from './base.js';

// Entero al azar entre 0 y n - 1, sin favorecer ninguno.
function azar(n) {
  const limite = Math.floor(2 ** 32 / n) * n;
  let v;
  do { [v] = crypto.getRandomValues(new Uint32Array(1)); } while (v >= limite);
  return v % n;
}

function mezcla(lista) {
  const r = [...lista];
  for (let i = r.length - 1; i > 0; i--) {
    const j = azar(i + 1);
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

// Lecturas compartidas. Todo ocurre dentro de la transaccion recibida.
async function estado(t, uid, courseId) {
  const mio = (c) => col(c).where('studentId', '==', uid).where('courseId', '==', courseId);
  const [contenidos, examenes, progresos, certificados] = await Promise.all([
    t.get(col('contents').where('courseId', '==', courseId)),
    t.get(col('exams').where('courseId', '==', courseId)),
    t.get(mio('progress').limit(1)),
    t.get(mio('certificates')),
  ]);
  if (progresos.empty) throw error('failed-precondition', 'No hay progreso registrado en este curso.');
  return {
    contenidos: contenidos.docs,
    examenes: examenes.docs,
    progresoRef: progresos.docs[0].ref,
    progreso: progresos.docs[0].data(),
    certificado: certificados.docs[0],
  };
}

function exigePuedePresentar(e, contentId) {
  const hechos = e.progreso.completedContentIds ?? [];
  if (contentId) {
    if (!e.contenidos.some((c) => c.id === contentId && c.data().type === 'taller'))
      throw error('not-found', 'El taller no existe.');
    if (hechos.includes(contentId)) throw error('failed-precondition', 'Ya aprobaste este taller.');
    return;
  }
  if (!e.contenidos.length || !e.contenidos.every((c) => hechos.includes(c.id)))
    throw error('failed-precondition', 'Debes completar todos los módulos antes del examen.');
  if (e.progreso.estadoExamen === 'habilitado') return;
  if ((e.progreso.estadoExamen ?? 'pendiente') !== 'pendiente' || e.certificado)
    throw error('failed-precondition', 'No tienes un intento disponible para este examen.');
}

const clave = (uid, courseId, contentId) => `${uid}_${courseId}_${contentId ?? 'final'}`;
const leeContentId = (v) => (v === undefined || v === null ? null : id(v, 'taller'));

// Entrega las preguntas mezcladas y sin las respuestas. Si el alumno recarga la
// pagina recibe el mismo intento, salvo que el docente haya editado el examen.
export const iniciarEvaluacion = funcion(['student'], async (datos, alumno) => {
  const courseId = id(datos.courseId, 'curso');
  const contentId = leeContentId(datos.contentId);
  await exigeCurso(alumno, courseId);
  const ref = col('attempts').doc(clave(alumno.id, courseId, contentId));

  return db.runTransaction(async (t) => {
    const e = await estado(t, alumno.id, courseId);
    exigePuedePresentar(e, contentId);
    const examen = e.examenes.find((x) => (x.data().contentId ?? null) === contentId);
    const { questions = [], passScore = 60 } = examen?.data() ?? {};
    if (!questions.length) throw error('failed-precondition', 'La evaluación aún no tiene preguntas.');

    const version = `${examen.id}@${examen.updateTime}`;
    let intento = (await t.get(ref)).data();
    if (intento?.version !== version) {
      intento = {
        studentId: alumno.id, courseId, contentId, version, passScore, date: ahora(),
        questions: mezcla(questions).map((q) => {
          const opciones = mezcla(q.options.map((texto, i) => ({ texto, correcta: i === q.correctIdx })));
          return { q: q.q, options: opciones.map((o) => o.texto), correctIdx: opciones.findIndex((o) => o.correcta) };
        }),
      };
      t.set(ref, intento);
    }
    return {
      version, passScore: intento.passScore,
      questions: intento.questions.map(({ q, options }) => ({ q, options })),
    };
  });
});

// Califica. "answers" lleva la posicion elegida en cada pregunta, o null.
export const enviarEvaluacion = funcion(['student'], async (datos, alumno) => {
  const courseId = id(datos.courseId, 'curso');
  const contentId = leeContentId(datos.contentId);
  const { answers } = datos;
  await exigeCurso(alumno, courseId);
  const ref = col('attempts').doc(clave(alumno.id, courseId, contentId));

  return db.runTransaction(async (t) => {
    const e = await estado(t, alumno.id, courseId);
    exigePuedePresentar(e, contentId);
    const intento = (await t.get(ref)).data();
    if (!intento || intento.version !== datos.version)
      throw error('failed-precondition', 'Este intento ya no está vigente. Abre de nuevo la evaluación.');
    const { questions, passScore } = intento;
    if (!Array.isArray(answers) || answers.length !== questions.length
      || !answers.every((a, i) => a === null || (Number.isInteger(a) && a >= 0 && a < questions[i].options.length)))
      throw error('invalid-argument', 'Las respuestas no son válidas.');

    const aciertos = questions.filter((q, i) => answers[i] === q.correctIdx).length;
    const score = Math.round((aciertos / questions.length) * 100);
    const passed = score >= passScore;
    // Como hoy: el aviso va al primer administrador. Se lee antes de escribir.
    const admin = !contentId && passed
      ? (await t.get(col('profiles').where('role', '==', 'admin').limit(1))).docs[0] : null;

    t.delete(ref);
    if (contentId) {
      if (passed) t.update(e.progresoRef,
        { completedContentIds: [...(e.progreso.completedContentIds ?? []), contentId] });
    } else {
      t.update(e.progresoRef,
        { intentos: (e.progreso.intentos ?? 0) + 1, estadoExamen: passed ? 'aprobado' : 'reprobado' });
      t.create(col('exam_results').doc(), {
        studentId: alumno.id, courseId, score, date: ahora(),
        details: questions.map((q, i) => ({
          pregunta: q.q,
          respuestaUsuario: answers[i] === null ? 'Sin responder' : q.options[answers[i]],
          respuestaCorrecta: q.options[q.correctIdx] ?? '',
          esCorrecta: answers[i] === q.correctIdx,
        })),
      });
      if (passed) {
        if (e.certificado) t.update(e.certificado.ref, { status: 'pending', score });
        else t.create(col('certificates').doc(), { studentId: alumno.id, courseId, status: 'pending', score });
        if (admin) t.create(col('notifications').doc(),
          notificacion(admin.id, `${alumno.name} ha aprobado un examen. Certificado pendiente de revisión.`));
      }
    }
    return { score, passed, passScore, correct: aciertos, total: questions.length };
  });
});

export const solicitarRepeticion = funcion(['student'], async (datos, alumno) => {
  const courseId = id(datos.courseId, 'curso');
  await exigeCurso(alumno, courseId);
  return db.runTransaction(async (t) => {
    const e = await estado(t, alumno.id, courseId);
    const actual = e.progreso.estadoExamen;
    const rechazado = e.certificado?.data().status === 'rejected';
    if (['solicitado', 'habilitado'].includes(actual) || (actual !== 'reprobado' && !rechazado))
      throw error('failed-precondition', 'No hay un intento que se pueda repetir.');
    const [curso, admins] = await Promise.all([
      t.get(col('courses').doc(courseId)),
      t.get(col('profiles').where('role', '==', 'admin').limit(1)),
    ]);
    t.update(e.progresoRef, { estadoExamen: 'solicitado' });
    if (!admins.empty) t.create(col('notifications').doc(), notificacion(admins.docs[0].id,
      `${alumno.name} ha solicitado repetir la evaluación del curso "${curso.data()?.name ?? 'Curso'}".`));
    return { ok: true };
  });
});
