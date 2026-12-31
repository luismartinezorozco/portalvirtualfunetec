// Datos FICTICIOS. Nunca pongas aqui datos reales de estudiantes.
export const BASE = 'artifacts/funetec-lms/public/data';

const matricula = (studentId, courseId, studentName) =>
  ({ studentId, courseId, studentName, studentDocument: `doc-${studentId}` });
const progreso = (studentId, courseId, extra = {}) =>
  ({ studentId, courseId, completedContentIds: [], intentos: 0, estadoExamen: 'pendiente', ...extra });
const preguntas = [{ q: 'Pregunta de prueba', options: ['a', 'b', 'c'], correctIdx: 1 }];

export const DATOS = {
  users: { ana: { name: 'Ana Prueba', document: 'doc-ana', password: 'ficticia', role: 'student' } },
  enrollments: { e1: { studentId: 'ana', courseId: 'c1' } },
  profiles: {
    admin: { name: 'Admin Prueba', role: 'admin', active: true },
    // Sin "active": asi estan los usuarios creados hoy desde el portal.
    profe: { name: 'Profe Prueba', role: 'docente' },
    otroProfe: { name: 'Otro Profe', role: 'docente', active: true },
    ana: { name: 'Ana Prueba', role: 'student' },
    beto: { name: 'Beto Prueba', role: 'student', active: true },
    inactiva: { name: 'Ina Prueba', role: 'student', active: false },
    adminInactivo: { name: 'Ex Admin', role: 'admin', active: false },
  },
  memberships: {
    profe_c1: matricula('profe', 'c1', 'Profe Prueba'),
    otroProfe_c2: matricula('otroProfe', 'c2', 'Otro Profe'),
    ana_c1: matricula('ana', 'c1', 'Ana Prueba'),
    beto_c2: matricula('beto', 'c2', 'Beto Prueba'),
    inactiva_c1: matricula('inactiva', 'c1', 'Ina Prueba'),
  },
  courses: { c1: { name: 'Curso Uno', hours: '48' }, c2: { name: 'Curso Dos', hours: '48' } },
  contents: {
    pdf1: { courseId: 'c1', title: 'Lectura', type: 'pdf', url: 'https://ejemplo.test/a.pdf', order: 0 },
    video1: { courseId: 'c1', title: 'Video', type: 'video', url: 'https://ejemplo.test/v', order: 1 },
    taller1: { courseId: 'c1', title: 'Taller', type: 'taller', url: '', order: 2 },
    pdf2: { courseId: 'c2', title: 'Otra lectura', type: 'pdf', url: 'https://ejemplo.test/b.pdf', order: 0 },
  },
  exams: {
    ex1: { courseId: 'c1', passScore: 60, questions: preguntas },
    ex2: { courseId: 'c2', passScore: 60, questions: preguntas },
  },
  progress: {
    pAna: progreso('ana', 'c1'),
    pBeto: progreso('beto', 'c2', { estadoExamen: 'solicitado', intentos: 1 }),
    pInactiva: progreso('inactiva', 'c1', { estadoExamen: 'solicitado', intentos: 1 }),
  },
  exam_results: { r1: { studentId: 'ana', courseId: 'c1', score: 40, details: [] } },
  certificates: {
    pendiente: { studentId: 'ana', courseId: 'c1', status: 'pending', score: 80 },
    aprobado: { studentId: 'ana', courseId: 'c1', status: 'approved', score: 90 },
    deBeto: { studentId: 'beto', courseId: 'c2', status: 'approved', score: 90 },
  },
  notifications: {
    nAna: { userId: 'ana', message: 'Hola', read: false },
    nBeto: { userId: 'beto', message: 'Hola', read: false },
  },
  cert_config: { cfg: { h1: 'Titulo' } },
};
