# Seguridad del portal: fases 1 y 2

> **No publiques `firestore.rules` todavía.** El portal actual dejaría de
> funcionar para todos los usuarios. Se publica al final, en la fase 4.

Esta carpeta no cambia el portal: `index.html` no la usa. Contiene las reglas
propuestas, las funciones del servidor y sus pruebas, que corren en un simulador local con datos ficticios.

## Probar

Requiere Node 22 y Java 21.

```bash
cd seguridad
npm ci
npm --prefix functions ci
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

`attempts` guarda las evaluaciones en curso, con sus respuestas. Solo la usa el servidor.

## Funciones del servidor (fase 2)

| Función | Quién | Datos que recibe |
|---|---|---|
| `guardarUsuario` | Administrador | `userId` (solo al editar), `name`, `document`, `email`, `password`, `role`, `active`, `courses` |
| `eliminarUsuario` | Administrador | `userId` |
| `crearCurso` | Administrador y docente | `name`, `description`, `hours`, `imageUrl` |
| `eliminarCurso` | Administrador y docente del curso | `courseId` |
| `revisarCertificado` | Administrador y docente del curso | `certId`, `status` (`approved` o `rejected`) |
| `autorizarRepeticion` | Administrador y docente del curso | `progressId` |
| `iniciarEvaluacion` | Estudiante del curso | `courseId`, `contentId` (solo talleres) |
| `enviarEvaluacion` | Estudiante del curso | `courseId`, `contentId`, `version`, `answers` |
| `solicitarRepeticion` | Estudiante del curso | `courseId` |

Se mantiene lo que hace hoy el portal, incluido que el docente cree y elimine
sus cursos con el progreso y los certificados. Cambia lo siguiente:

- Tras reprobar, no se puede repetir el examen sin autorización.
- Si el docente edita un examen, los intentos abiertos se deben iniciar de nuevo.
- Las contraseñas nuevas deben tener al menos 6 caracteres.
- Un administrador no puede desactivar, eliminar ni quitar el rol a su propia cuenta.
- Al aprobar un certificado se guarda `approvedAt`, para que la fecha impresa no cambie.
- Eliminar un usuario borra también su cuenta de acceso.

El inicio de sesión usa la cédula, convertida en un correo interno por
`functions/cuenta.js`. Falta decidir si también se podrá entrar con el correo.

## Pendiente

- Subida de PDF (Supabase) e imágenes (Cloudinary) solo para docentes y
  administradores. Requiere guardar claves privadas en el servidor.
- Elegir la región de las funciones según la ubicación de Firestore.

## Lo que debe cambiar en el portal (fase 3)

- Consultar por curso o por usuario; ya no se puede descargar todo.
- Al completar un módulo, enviar solo `completedContentIds`, sin `estadoExamen`.
- Llamar a las funciones anteriores en lugar de escribir directamente.
- Mostrar como texto, nunca como HTML, los nombres y las notificaciones.

## Límites de estas pruebas

No cubren Supabase, Cloudinary, la migración ni los datos reales. Las
consultas se deben volver a probar en un proyecto Firebase de ensayo antes de
la fase 4, porque el simulador puede diferir de producción.
