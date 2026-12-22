import type { LessonSlot } from "@/app/(colaborador)/colaborador/agenda/agenda-grid"

/**
 * Aula ETEC da agenda vista como aula de UM aluno da turma, no formato das
 * particulares: assim a confirmação sai no mesmo modelo dos outros alunos.
 */
export function aulaEtecDoAluno(
  aula: LessonSlot,
  aluno: { id: string; nome: string; guardianId: string | null; responsavel: string | null },
): LessonSlot {
  return {
    ...aula,
    id:            `${aula.id}:${aluno.id}`,
    lessonType:    "INDIVIDUAL",
    studentId:     aluno.id,
    studentName:   aluno.nome,
    guardianId:    aluno.guardianId,
    guardianName:  aluno.responsavel,
    subjectName:   `${aula.subjectName} (Cursinho ETEC)`,
    isGroupLesson: false,
    groupSize:     null,
    groupMates:    [],
  }
}
