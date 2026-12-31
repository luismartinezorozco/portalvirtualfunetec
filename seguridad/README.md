# Seguridad del portal: fases 1 a 3

> **No publiques `firestore.rules` todavía.** El portal actual dejaría de
> funcionar para todos los usuarios. Se publica al final, en la fase 4.

Esta carpeta no cambia el portal: `index.html` no la usa. Contiene las reglas
propuestas, las funciones del servidor, la migración, el portal nuevo y sus pruebas, que corren en un simulador local con datos ficticios.

## Probar

Requiere Node 22 y Java 21.

```bash
cd seguridad
npm ci
npm --prefix functions ci
npx playwright install chromium
npm test
npm run test:portal
```

- `npm test`: reglas y funciones.
- `npm run test:portal`: migra datos de ejemplo con el formato actual y recorre el
  portal nuevo en un navegador, con cada rol.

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

Se entra solo con la cédula, convertida en un correo interno por
`functions/cuenta.js`. `portal/index.html` repite esa regla.

## Pendiente

- Subida de PDF (Supabase) e imágenes (Cloudinary) solo para docentes y
  administradores. Requiere guardar claves privadas en el servidor.
- Elegir la región de las funciones según la ubicación de Firestore.

## Portal nuevo (fase 3)

`portal/index.html` es una copia del portal conectada a todo lo anterior.
**El portal en uso sigue siendo el `index.html` de la raíz.** Si cambias uno
antes de la fase 4, repite el cambio en el otro.

Abierto desde `localhost`, el portal nuevo usa siempre el simulador.

## Migración

`migracion/migrar.js` crea cuentas, perfiles y matrículas. No borra ni cambia
`users` ni `enrollments`. Añade a los cursos con examen final el campo
`hasFinalExam`, que el portal actual ignora, y crea los progresos que falten.
Sin `--aplicar` solo informa.

Se detiene si hay cédulas repetidas o vacías, usuarios sin contraseña, ningún
administrador activo o la clave inicial del administrador en uso.

Si se repite, conserva la contraseña de las cuentas ya creadas y reemplaza
perfiles y matrículas por los datos antiguos: no la repitas después de abrir el
portal nuevo.

## Límites de estas pruebas

No cubren Supabase, Cloudinary ni los datos reales. El simulador tampoco puede
comprobar el acceso con contraseñas de menos de 6 caracteres, que se importan cifradas. Las
consultas se deben volver a probar en un proyecto Firebase de ensayo antes de
la fase 4, porque el simulador puede diferir de producción.
