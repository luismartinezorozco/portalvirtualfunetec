# Seguridad del portal: fase 1

> **No publiques `firestore.rules` todavía.** El portal actual dejaría de
> funcionar para todos los usuarios. Se publica al final, en la fase 4.

Esta carpeta no cambia el portal: `index.html` no la usa. Contiene las reglas
propuestas y sus pruebas, que corren en un simulador local con datos ficticios.

## Probar las reglas

Requiere Node 22 y Java 21.

```bash
cd seguridad
npm ci
npm test
```

El proyecto `demo-funetec` no existe en Firebase: el prefijo `demo-` hace que el
simulador no se conecte a servicios reales. A propósito no hay `.firebaserc` ni
comando de publicación. No uses `firebase deploy` desde esta carpeta.

## Colecciones nuevas

Todas siguen bajo `artifacts/funetec-lms/public/data`.

| Nueva | Reemplaza a | Motivo |
|---|---|---|
| `profiles/{idUsuario}` | `users` | Mismo ID, sin contraseña |
| `memberships/{idUsuario}_{idCurso}` | `enrollments` | Con ese ID, las reglas comprueban quién pertenece al curso |

`memberships` guarda `studentId`, `courseId`, `studentName` y `studentDocument`.
Las colecciones antiguas quedan bloqueadas, pero no se borran hasta confirmar la
migración. Las demás conservan su nombre y sus campos.

## Lo que hará el servidor (fase 2)

Las reglas bloquean estas acciones desde el navegador:

- Crear, editar, desactivar y eliminar usuarios, y asignar cursos.
- Asignar el curso a un docente cuando lo crea.
- Eliminar cursos con sus notas y certificados.
- Entregar y calificar exámenes y talleres, y registrar intentos.
- Crear el progreso inicial, los certificados y las notificaciones.
- Recibir solicitudes para repetir un examen.
- Marcar el examen como reprobado al rechazar un certificado.

## Lo que debe cambiar en el portal (fase 3)

- Consultar por curso o por usuario; ya no se puede descargar todo.
- Al completar un módulo, enviar solo `completedContentIds`, sin `estadoExamen`.

## Límites de estas pruebas

No cubren Supabase, Cloudinary, el inicio de sesión ni los datos reales. Las
consultas se deben volver a probar en un proyecto Firebase de ensayo antes de
la fase 4, porque el simulador puede diferir de producción.
