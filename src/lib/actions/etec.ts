"use server"

import { prisma } from "@/lib/prisma"
import { requireCollaboratorOrAdmin } from "@/lib/guards"
import { ETEC_AULAS, ETEC_TAG, lerEtec } from "@/lib/constants/student-tags"
import { formatBR, toBrazilDate } from "@/lib/datetime"
import type { LessonSlot } from "@/app/(colaborador)/colaborador/agenda/agenda-grid"

export interface AlunoEtec {
  id:          string
  nome:        string
  /** Turma em que ele vem; "" enquanto não foi definida. */
  turmaId:     string
  /** Ano do cursinho: a aula de 2027 só chama os alunos de 2027. */
  ano:         number | null
  guardianId:  string | null
  responsavel: string | null
}

/** Alunos ativos do cursinho ETEC presencial, para as confirmações do dia. */
export async function buscarAlunosEtecAction(): Promise<AlunoEtec[]> {
  await requireCollaboratorOrAdmin()
  const alunos = await prisma.student.findMany({
    where:   { status: "ACTIVE", grade: ETEC_TAG, OR: [{ userId: null }, { user: { active: true } }] },
    select:  {
      id: true, name: true, tags: true, guardianId: true,
      guardian: { select: { user: { select: { name: true } } } },
    },
    orderBy: { name: "asc" },
  })
  return alunos.map((a) => ({
    id: a.id, nome: a.name, ...lerEtec(a.tags),
    guardianId: a.guardianId, responsavel: a.guardian?.user.name ?? null,
  }))
}

export interface ProximaAulaEtec {
  turmaId:  string
  /** Dia da próxima aula da turma ("yyyy-MM-dd"). */
  dia:      string
  aulas:    LessonSlot[]
  teachers: { id: string; name: string }[]
}

/** Próximo dia de aula presencial de cada turma ETEC lançado na agenda. */
export async function buscarProximasAulasEtecAction(): Promise<ProximaAulaEtec[]> {
  await requireCollaboratorOrAdmin()
  const agora = new Date()
  const proximas = await Promise.all(ETEC_AULAS.filter((a) => a.turmaId).map(async (a) => {
    // O dia da turma pode ter mais de uma aula: poucas linhas bastam para cobri-lo.
    const aulas = await prisma.lesson.findMany({
      where:   {
        lessonType: "AULAO", title: a.titulo, scheduledAt: { gte: agora },
        status: { in: ["SCHEDULED", "CONFIRMED"] },
      },
      include: { subject: { select: { name: true } }, teacher: { select: { user: { select: { name: true } } } } },
      orderBy: { scheduledAt: "asc" },
      take:    12,
    })
    if (aulas.length === 0) return null
    const dia   = formatBR(aulas[0].scheduledAt, "yyyy-MM-dd")
    const doDia = aulas.filter((l) => formatBR(l.scheduledAt, "yyyy-MM-dd") === dia)
    return {
      turmaId:  a.turmaId!,
      dia,
      teachers: doDia.map((l) => ({ id: l.teacherId, name: l.teacher.user.name })),
      aulas:    doDia.map((l): LessonSlot => {
        const br = toBrazilDate(l.scheduledAt)
        return {
          id: l.id, teacherId: l.teacherId, studentId: "",
          startMin: br.getHours() * 60 + br.getMinutes(), duration: l.duration,
          status: l.status as LessonSlot["status"], modality: l.modality, teacherOnsite: l.teacherOnsite,
          time: formatBR(l.scheduledAt, "HH:mm"), studentName: "", subjectName: l.subject?.name ?? "–",
          guardianName: null, isGroupLesson: false, groupSize: null, groupMates: [],
          packageStatus: "pago", lessonType: "AULAO", blocksAgenda: true, title: l.title, capacity: null,
        }
      }),
    }
  }))
  return proximas.filter((p) => p !== null)
}
