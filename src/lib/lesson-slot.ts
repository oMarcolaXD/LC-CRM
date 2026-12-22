import type { LessonSlot } from "@/app/(colaborador)/colaborador/agenda/agenda-grid"
import { aulaEtec } from "@/lib/constants/student-tags"

/** Aluno de uma aula da agenda, com o responsável que recebe a confirmação. */
export interface ParticipanteSlot {
  id:          string
  nome:        string
  guardianId:  string | null
  responsavel: string | null
}

export function participantesDoSlot(participants: {
  studentId: string
  student:   { name: string; guardian: { id: string; user: { name: string } } | null }
}[]): ParticipanteSlot[] {
  return participants.map(p => ({
    id:          p.studentId,
    nome:        p.student.name,
    guardianId:  p.student.guardian?.id ?? null,
    responsavel: p.student.guardian?.user.name ?? null,
  }))
}

/**
 * A aula vista por aluno: dupla e grupo viram uma linha para cada um, para
 * todos terem confirmação e lugar de assinar. Sem aluno (aulão sem inscritos,
 * compromisso), lista vazia.
 */
export function aulaPorAluno(l: LessonSlot): LessonSlot[] {
  if (!l.participantes) return l.studentId ? [l] : []
  return l.participantes.map(p => ({
    ...l,
    id:           `${l.id}:${p.id}`,
    studentId:    p.id,
    studentName:  p.nome,
    guardianId:   p.guardianId,
    guardianName: p.responsavel,
  }))
}

/** "Ana" · "Ana e Pedro" · "Ana, Pedro e Lia" */
export function listaDeNomes(nomes: string[]): string {
  return nomes.length <= 1 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`
}

/** Como a aula aparece numa lista: a turma, o título ou os nomes de TODOS os alunos. */
export function nomeDaAula(l: LessonSlot): string {
  if (l.lessonType === "AULAO")       return aulaEtec(l)?.titulo ?? l.title ?? "Aulão"
  if (l.lessonType === "COMPROMISSO") return l.title ?? "Compromisso"
  return listaDeNomes([l.studentName, ...(l.groupMates ?? [])].filter(Boolean)) || "Aluno"
}
