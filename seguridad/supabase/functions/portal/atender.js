import { Fallo } from './base.js';
import * as archivos from './archivos.js';
import * as cursos from './cursos.js';
import * as evaluaciones from './evaluaciones.js';
import * as usuarios from './usuarios.js';

const FUNCIONES = new Map(Object.entries({ ...usuarios, ...cursos, ...evaluaciones, ...archivos }));
const ESTADOS = {
  'invalid-argument': 400, unauthenticated: 401, 'permission-denied': 403,
  'not-found': 404, 'already-exists': 409, 'failed-precondition': 412,
};
// Cualquier origen puede llamar: el acceso depende del token, no de cookies.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const responde = (estado, cuerpo) => Response.json(cuerpo, { status: estado, headers: CORS });

export async function atender(peticion) {
  if (peticion.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (peticion.method !== 'POST') return responde(405, { error: { code: 'invalid-argument', message: 'Método no permitido.' } });
  let nombre;
  try {
    const cuerpo = await peticion.json().catch(() => null);
    nombre = cuerpo?.funcion;
    const accion = FUNCIONES.get(nombre);
    if (!accion) throw new Fallo('not-found', 'La función no existe.');
    const token = peticion.headers.get('authorization')?.replace(/^Bearer /i, '');
    return responde(200, { data: await accion(cuerpo.datos ?? {}, token) });
  } catch (e) {
    if (e instanceof Fallo) return responde(ESTADOS[e.code], { error: { code: e.code, message: e.message } });
    console.error(nombre, e); // el detalle queda en el registro, no llega al navegador
    return responde(500, { error: { code: 'internal', message: 'Error interno.' } });
  }
}
