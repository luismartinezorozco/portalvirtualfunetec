import { borrar, col, db, error, exigeCurso, funcion, id, notificacion, texto } from './base.js';

const PERSONAL = ['admin', 'docente'];

export const crearCurso = funcion(PERSONAL, async (datos, usuario) => {
  const imageUrl = texto(datos.imageUrl, 'imagen de portada', 2000);
  if (!/^https:\/\//.test(imageUrl)) throw error('invalid-argument', 'La imagen de portada no es válida.');
  const ref = col('courses').doc();
  const lote = db.batch();
  lote.create(ref, {
    name: texto(datos.name, 'nombre del curso'),
    description: texto(datos.description, 'descripción', 5000),
    hours: texto(String(datos.hours ?? ''), 'horas', 10),
    imageUrl,
  });
  // Como hoy: el docente que crea un curso queda asignado a el.
  if (usuario.role === 'docente')
    lote.create(col('memberships').doc(`${usuario.id}_${ref.id}`), {
      studentId: usuario.id, courseId: ref.id, studentName: usuario.name, studentDocument: usuario.document ?? '', role: 'docente',
    });
  await lote.commit();
  return { courseId: ref.id };
});

// Como hoy: borra tambien progreso y certificados, y conserva exam_results.
export const eliminarCurso = funcion(PERSONAL, async (datos, usuario) => {
  const courseId = id(datos.courseId, 'curso');
  await exigeCurso(usuario, courseId);
  const de = (c) => col(c).where('courseId', '==', courseId);
  // Las matriculas van al final: si algo falla, el docente puede repetir la operacion.
  await borrar(de('contents'), de('exams'), de('progress'), de('certificates'), de('attempts'));
  await col('courses').doc(courseId).delete();
  await borrar(de('memberships'));
  return { ok: true };
});

export const revisarCertificado = funcion(PERSONAL, async (datos, usuario) => {
  const ref = col('certificates').doc(id(datos.certId, 'certificado'));
  const { status } = datos;
  if (!['approved', 'rejected'].includes(status)) throw error('invalid-argument', 'Estado no válido.');
  const previo = (await ref.get()).data();
  if (!previo) throw error('not-found', 'El certificado no existe.');
  await exigeCurso(usuario, previo.courseId);

  await db.runTransaction(async (t) => {
    const cert = (await t.get(ref)).data();
    if (cert?.status !== 'pending') throw error('failed-precondition', 'Este certificado ya fue revisado.');
    const progreso = await t.get(col('progress')
      .where('studentId', '==', cert.studentId).where('courseId', '==', cert.courseId).limit(1));
    // approvedAt permitira imprimir siempre la misma fecha de emision.
    t.update(ref, status === 'approved' ? { status, approvedAt: new Date().toISOString() } : { status });
    if (status === 'rejected' && !progreso.empty) t.update(progreso.docs[0].ref, { estadoExamen: 'reprobado' });
    t.create(col('notifications').doc(), notificacion(cert.studentId, status === 'approved'
      ? '¡Tu certificado ha sido aprobado y está listo para descargar!'
      : 'Tu solicitud de certificado fue rechazada. Puedes solicitar repetir la evaluación desde el curso o en Mis Certificados.'));
  });
  return { ok: true };
});

export const autorizarRepeticion = funcion(PERSONAL, async (datos, usuario) => {
  const ref = col('progress').doc(id(datos.progressId, 'progreso'));
  const previo = (await ref.get()).data();
  if (!previo) throw error('not-found', 'La solicitud no existe.');
  await exigeCurso(usuario, previo.courseId);
  await db.runTransaction(async (t) => {
    if ((await t.get(ref)).data()?.estadoExamen !== 'solicitado')
      throw error('failed-precondition', 'No hay una solicitud pendiente.');
    t.update(ref, { estadoExamen: 'habilitado' });
    t.create(col('notifications').doc(),
      notificacion(previo.studentId, 'Tu solicitud para repetir examen ha sido autorizada.'));
  });
  return { ok: true };
});
