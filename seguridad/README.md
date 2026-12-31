# Seguridad del portal

Reglas de Firestore, servidor, migración y pruebas del portal (`../index.html`).
Las pruebas corren en un simulador local con datos ficticios.

## Cambio definitivo

Con el portal sin uso, en este orden:

1. Eliminar el curso de prueba y guardar una copia con `migracion/respaldo.js`.
2. `migracion/migrar.js --aplicar --final`.
3. Publicar el `index.html` nuevo y comprobar el acceso con cada rol.
4. Publicar `firestore.rules`.
5. En Authentication, desactivar el acceso anónimo.
6. Aplicar la configuración pendiente de más abajo y pedir a todos que cambien su contraseña.

Para volver atrás: publicar `firestore.transicion.rules`, activar el acceso anónimo y
restaurar la versión anterior de la página en Vercel. Lo que se haya creado en el
portal nuevo (usuarios, matrículas y contraseñas) no aparecerá en el anterior.

## Probar

Requiere Node 22 y Java 21.

```bash
cd seguridad
npm ci
npx playwright install chromium
npm test
npm run test:portal
```

- `npm test`: reglas y servidor, que corre en Deno como en Supabase.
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

## Servidor

Usa planes gratuitos: Firebase Spark para cuentas y datos, y Supabase para el
servidor y los archivos. El código está en `supabase/functions/portal`, no tiene
dependencias y atiende todo en una sola dirección:
`POST { "funcion": "...", "datos": { ... } }`, con el token de Firebase del
usuario en `Authorization`.

| Archivo | Contenido |
|---|---|
| `atender.js` | Recibe la petición y elige la función |
| `base.js` | Sesión, permisos y conexión con Firebase |
| `google.js`, `firestore.js` | Tokens de Google y acceso a Firestore |
| `usuarios.js`, `cursos.js`, `evaluaciones.js`, `archivos.js` | Acciones del portal |

| Función | Quién | Datos que recibe |
|---|---|---|
| `guardarUsuario` | Administrador | `userId` (solo al editar), `name`, `document`, `email`, `password`, `role`, `active`, `courses` |
| `eliminarUsuario` | Administrador | `userId` |
| `crearCurso` | Administrador y docente | `name`, `description`, `hours`, `imageUrl` |
| `eliminarCurso` | Administrador y docente del curso | `courseId` |
| `revisarCertificado` | Administrador y docente del curso | `certId`, `status` (`approved` o `rejected`) |
| `autorizarRepeticion` | Administrador y docente del curso | `progressId` |
| `autorizarSubida` | Administrador y docente (PDF: solo en su curso) | `tipo`, `courseId` (solo PDF) |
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
`cuenta.js`. `index.html` repite esa regla.

## Reglas de transición

`firestore.transicion.rules` permite usar los dos portales hasta terminar el cambio.
Exige sesión de Firebase, permite solo las colecciones que usa hoy y protege los
perfiles y matrículas del portal nuevo, para poder probarlo a la vez
(`npm run test:convivencia`). `firestore.rules` son las definitivas.

## Configuración necesaria al publicar

- **Secreto `FIREBASE_CUENTA` en Supabase:** la clave JSON de una cuenta de
  servicio creada solo para esto, con los roles *Usuario de Cloud Datastore* y
  *Administrador de Firebase Authentication*. No uses la cuenta predeterminada,
  que tiene más permisos. Nunca la guardes en el repositorio ni la envíes por chat.
- **Depósito `cursos`:** quitar la política que permite subir archivos sin sesión,
  y limitar los tipos a PDF, JPG y PNG.
- **Registro de cuentas:** en Authentication, desactivar el acceso anónimo e impedir
  que los visitantes creen o eliminen cuentas. Una cuenta creada así no tiene perfil
  y no ve nada, pero podría ocupar la cédula de otra persona.
- **Cloudinary:** desactivar el *preset* `ml_default_funetec`. Las imágenes nuevas
  van a Supabase; las existentes siguen en Cloudinary, así que no borres esa cuenta.

Supabase pausa los proyectos gratuitos que pasan cerca de una semana sin
actividad. En pausa no funcionarían los exámenes ni la gestión, y tampoco los PDF.

## Desarrollo

Abierto desde `localhost`, el portal usa siempre el simulador.

## Migración

`migracion/migrar.js` crea cuentas, perfiles y matrículas. No borra ni cambia
`users` ni `enrollments`. Añade a los cursos con examen final el campo
`hasFinalExam`, que el portal anterior ignora, y crea los progresos que falten.
Sin `--aplicar` solo informa.

Se detiene si hay cédulas repetidas o vacías, usuarios sin contraseña, ningún
administrador activo o la clave inicial del administrador en uso.

Mientras se use el portal anterior se puede repetir: cuentas, contraseñas, perfiles
y matrículas vuelven a quedar como en él, y se retira a quien ya no exista. El día
del cambio, la última ejecución lleva `--aplicar --final` y bloquea las siguientes,
que borrarían lo hecho en el portal nuevo.

`migracion/respaldo.js` guarda y restaura una copia de la base.

## Límites de estas pruebas

No cubren Supabase real (publicación, límites, secretos y almacenamiento, que aquí
es simulado) ni los datos reales. El simulador tampoco puede
comprobar el acceso con contraseñas de menos de 6 caracteres, que se importan cifradas. Las
consultas se deben volver a probar en un proyecto Firebase de ensayo antes de
publicar, porque el simulador puede diferir de producción.
