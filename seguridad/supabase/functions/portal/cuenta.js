// Firebase Authentication exige un correo. Los alumnos entran con cedula, asi que
// se deriva uno interno. No existe ni recibe mensajes. El portal debe usar esta misma regla.
export function correoDeAcceso(documento) {
  const doc = String(documento).trim().toLowerCase();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(doc)) return doc; // p. ej. la cuenta admin@...
  const seguro = doc.replace(/[^a-z0-9.-]/g, (c) => `_${c.codePointAt(0).toString(16)}_`);
  return `u-${seguro}@cedula.funetec.invalid`;
}
