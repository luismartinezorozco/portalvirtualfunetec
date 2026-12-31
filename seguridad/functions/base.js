import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

initializeApp();
export const auth = getAuth();
export const db = getFirestore();

const RAIZ = 'artifacts/funetec-lms/public/data';
export const col = (nombre) => db.collection(`${RAIZ}/${nombre}`);
export const ahora = () => new Date().toISOString();

export function error(codigo, mensaje) {
  return new HttpsError(codigo, mensaje);
}

// Funcion llamable que solo admite usuarios activos con alguno de los roles.
export function funcion(roles, accion) {
  return onCall(async (peticion) => {
    const uid = peticion.auth?.uid;
    if (!uid) throw error('unauthenticated', 'Debes iniciar sesión.');
    const perfil = (await col('profiles').doc(uid).get()).data();
    if (!perfil || perfil.active === false || !roles.includes(perfil.role))
      throw error('permission-denied', 'No tienes permiso para esta acción.');
    return accion(peticion.data ?? {}, { ...perfil, id: uid });
  });
}

export function id(valor, nombre) {
  if (typeof valor !== 'string' || !/^[^/]{1,200}$/.test(valor) || /^\.{1,2}$|^__.*__$/.test(valor))
    throw error('invalid-argument', `Falta un dato válido: ${nombre}.`);
  return valor;
}

export function texto(valor, nombre, maximo = 300) {
  if (typeof valor !== 'string' || !valor.trim() || valor.length > maximo)
    throw error('invalid-argument', `Falta un dato válido: ${nombre}.`);
  return valor.trim();
}

export async function exigeCurso(usuario, courseId) {
  if (usuario.role === 'admin') return;
  const m = await col('memberships').doc(`${usuario.id}_${courseId}`).get();
  if (!m.exists) throw error('permission-denied', 'Este curso no está asignado a tu cuenta.');
}

export const notificacion = (userId, message) => ({ userId, message, read: false, date: ahora() });

// Borra por lotes: Firestore limita cuantas escrituras admite cada uno.
export async function borrar(...consultas) {
  const refs = (await Promise.all(consultas.map((q) => q.get()))).flatMap((s) => s.docs.map((d) => d.ref));
  for (let i = 0; i < refs.length; i += 400) {
    const lote = db.batch();
    refs.slice(i, i + 400).forEach((r) => lote.delete(r));
    await lote.commit();
  }
}
