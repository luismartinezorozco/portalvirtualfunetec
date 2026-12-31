import { error, exigeCurso, funcion, id } from './base.js';

const DEPOSITO = 'cursos';
const TIPOS = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

// Entrega una direccion de un solo uso para subir un archivo. La clave que permite
// firmarla la pone Supabase en el servidor y nunca llega al navegador.
export const autorizarSubida = funcion(['admin', 'docente'], async (datos, usuario) => {
  const extension = Object.hasOwn(TIPOS, datos.tipo) ? TIPOS[datos.tipo] : null;
  if (!extension) throw error('invalid-argument', 'Solo se permiten archivos PDF, JPG o PNG.');
  let carpeta = 'imagenes';
  if (extension === 'pdf') {
    carpeta = id(datos.courseId, 'curso');
    if (!/^[\w-]+$/.test(carpeta)) throw error('invalid-argument', 'El curso no es válido.');
    await exigeCurso(usuario, carpeta);
  }
  const ruta = `${DEPOSITO}/${carpeta}/${crypto.randomUUID()}.${extension}`;
  const base = `${Deno.env.get('SUPABASE_URL')}/storage/v1`;
  // Supabase esta reemplazando la clave antigua (service_role) por las nuevas.
  const clave = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${base}/object/upload/sign/${ruta}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${clave}`, apikey: clave, 'content-type': 'application/json' },
    body: '{}',
  });
  if (!r.ok) throw new Error(`Supabase Storage: ${r.status} ${await r.text()}`);
  return { subirA: base + (await r.json()).url, url: `${base}/object/public/${ruta}` };
});
