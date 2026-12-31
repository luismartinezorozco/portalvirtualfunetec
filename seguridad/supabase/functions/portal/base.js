import { firestore } from './firestore.js';
import { credencial, usuarioDelToken } from './google.js';

const env = (k) => Deno.env.get(k);
// Solo un proyecto "demo-", que no existe en Firebase, puede usar el simulador.
const SIMULADOR = env('SIMULADOR') === 'si';
const cuenta = SIMULADOR ? { project_id: 'demo-funetec' } : JSON.parse(env('FIREBASE_CUENTA') ?? '{}');
const PROYECTO = cuenta.project_id;
if (!PROYECTO) throw new Error('Falta el secreto FIREBASE_CUENTA.');
const obtenerToken = SIMULADOR ? async () => 'owner' : credencial(cuenta);

export const db = firestore({
  proyecto: PROYECTO, raiz: 'artifacts/funetec-lms/public/data', obtenerToken,
  simulador: SIMULADOR ? '127.0.0.1:8080' : null,
});
export const { col } = db;
export const ahora = () => new Date().toISOString();

const URL_CUENTAS = `${SIMULADOR ? 'http://127.0.0.1:9099/identitytoolkit.googleapis.com' : 'https://identitytoolkit.googleapis.com'}/v1/projects/${PROYECTO}/accounts`;
async function cuentas(sufijo, cuerpo) {
  const r = await fetch(URL_CUENTAS + sufijo, {
    method: 'POST',
    headers: { authorization: `Bearer ${await obtenerToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const datos = await r.json();
  if (r.ok) return datos;
  // Llega como "CODIGO" o "CODIGO : detalle".
  const codigo = String(datos.error?.message).split(' ')[0];
  throw Object.assign(new Error(`Authentication: ${datos.error?.message}`), { codigo });
}
export const auth = {
  createUser: ({ uid, ...d }) => cuentas('', { localId: uid, ...d }),
  updateUser: (uid, { disabled, ...d }) => cuentas(':update', { localId: uid, disableUser: disabled, ...d }),
  deleteUser: (uid) => cuentas(':delete', { localId: uid }),
};

// Error con un mensaje que se puede mostrar al usuario.
export class Fallo extends Error {
  constructor(code, mensaje) { super(mensaje); this.code = code; }
}
export const error = (codigo, mensaje) => new Fallo(codigo, mensaje);

// Funcion que solo admite usuarios activos con alguno de los roles.
export function funcion(roles, accion) {
  return async (datos, token) => {
    const uid = await usuarioDelToken(token, PROYECTO, { simulador: SIMULADOR });
    if (!uid) throw error('unauthenticated', 'Debes iniciar sesión.');
    const perfil = (await col('profiles').doc(uid).get()).data();
    if (!perfil || perfil.active === false || !roles.includes(perfil.role))
      throw error('permission-denied', 'No tienes permiso para esta acción.');
    return accion(datos, { ...perfil, id: uid });
  };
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
