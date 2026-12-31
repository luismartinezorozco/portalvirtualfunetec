import { auth, borrar, col, db, error, funcion, id, texto } from './base.js';
import { correoDeAcceso } from './cuenta.js';

const ROLES = ['student', 'docente', 'admin'];

function traduce(e) {
  if (e.code === 'auth/email-already-exists') return error('already-exists', 'La cédula ya está registrada.');
  if (e.code === 'auth/user-not-found') return error('not-found', 'El usuario no existe.');
  return e;
}

// Crea o edita un usuario y deja sus cursos exactamente como la lista recibida.
export const guardarUsuario = funcion(['admin'], async (datos, admin) => {
  const esNuevo = !datos.userId;
  const document = texto(datos.document, 'cédula', 100);
  const perfil = {
    name: texto(datos.name, 'nombre'),
    document,
    email: datos.email ? texto(datos.email, 'correo') : '',
    role: datos.role,
    active: datos.active !== false,
  };
  if (!ROLES.includes(perfil.role)) throw error('invalid-argument', 'Rol no válido.');
  if (!Array.isArray(datos.courses) || datos.courses.length > 200)
    throw error('invalid-argument', 'Lista de cursos no válida.');
  const cursos = [...new Set(datos.courses.map((c) => id(c, 'curso')))];
  if (esNuevo || datos.password) {
    if (typeof datos.password !== 'string' || datos.password.length < 6)
      throw error('invalid-argument', 'La contraseña debe tener al menos 6 caracteres.');
  }
  const userId = esNuevo ? col('profiles').doc().id : id(datos.userId, 'usuario');
  if (userId === admin.id && (perfil.role !== 'admin' || !perfil.active))
    throw error('failed-precondition', 'No puedes quitarte tu propio acceso de administrador.');
  if (!esNuevo && !(await col('profiles').doc(userId).get()).exists)
    throw error('not-found', 'El usuario no existe.');
  if (cursos.length) {
    const docs = await db.getAll(...cursos.map((c) => col('courses').doc(c)));
    if (docs.some((d) => !d.exists)) throw error('not-found', 'Uno de los cursos ya no existe.');
  }

  const [actuales, progresos] = await Promise.all([
    col('memberships').where('studentId', '==', userId).get(),
    col('progress').where('studentId', '==', userId).get(),
  ]);

  // Authentication garantiza que no haya dos cuentas con la misma cedula.
  const cuenta = { email: correoDeAcceso(document), displayName: perfil.name, disabled: !perfil.active };
  if (datos.password) cuenta.password = datos.password;
  try {
    if (esNuevo) await auth.createUser({ uid: userId, ...cuenta });
    else await auth.updateUser(userId, cuenta);
  } catch (e) { throw traduce(e); }

  try {
    const lote = db.batch();
    lote.set(col('profiles').doc(userId), perfil, { merge: true });
    actuales.docs.filter((d) => !cursos.includes(d.data().courseId)).forEach((d) => lote.delete(d.ref));
    const conProgreso = new Set(progresos.docs.map((d) => d.data().courseId));
    for (const courseId of cursos) {
      const clave = `${userId}_${courseId}`;
      lote.set(col('memberships').doc(clave),
        { studentId: userId, courseId, studentName: perfil.name, studentDocument: document, role: perfil.role });
      if (perfil.role === 'student' && !conProgreso.has(courseId))
        lote.create(col('progress').doc(clave), {
          studentId: userId, courseId, completedContentIds: [], intentos: 0, estadoExamen: 'pendiente',
        });
    }
    await lote.commit();
  } catch (e) {
    if (esNuevo) await auth.deleteUser(userId); // no dejar una cuenta sin perfil
    throw e;
  }
  return { userId };
});

export const eliminarUsuario = funcion(['admin'], async (datos, admin) => {
  const userId = id(datos.userId, 'usuario');
  if (userId === admin.id) throw error('failed-precondition', 'No puedes eliminar tu propia cuenta.');
  // Primero el acceso: si algo falla despues, se puede repetir la operacion.
  await auth.deleteUser(userId).catch((e) => { if (e.code !== 'auth/user-not-found') throw e; });
  await borrar(
    ...['memberships', 'progress', 'certificates', 'exam_results', 'attempts']
      .map((c) => col(c).where('studentId', '==', userId)),
    col('notifications').where('userId', '==', userId),
  );
  await col('profiles').doc(userId).delete();
  return { ok: true };
});
