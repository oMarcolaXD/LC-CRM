"use server"

import { prisma }              from "@/lib/prisma"
import { auth }                from "@/lib/auth"
import { revalidatePath }      from "next/cache"
import {
  notify, notifyLessonScheduled, notifyLessonConfirmedToTeacher, notifyLowBalance,
} from "@/lib/notifications"
import {
  assertTeacherFree,
  assertTeacherAvailable,
  availabilityProblem,
  assertRoomFree,
  assertWithinOperationalHours,
  countOverlapsIn,
  describeLesson,
  findConflictIn,
  loadRoomAgendaFor,
  loadTeacherAgendaFor,
  findSeriesConflicts,
  seriesConflictMessage,
  occupiesRoom,
  overlaps,
  DEFAULT_DURATION,
} from "@/lib/scheduling"
import { getRoomCount, getOperationalConfig } from "@/lib/config"
import {
  sortSlots, isCreatable, isConflict, daysBetween, shiftDay, MAX_OCCURRENCES,
  type SlotRef, type SlotVerdict, type RecurringPreview,
} from "@/lib/recurrence"
import { comResultado, type ActionResult } from "@/lib/action-result"
import { mensagemDeErro }       from "@/lib/error-message"
import { addDays, addWeeks, addMonths, isAfter } from "date-fns"
import { format }              from "date-fns"
import { ptBR }                from "date-fns/locale"
import { parseBrazilDateTime, formatBR, toBrazilDate } from "@/lib/datetime"
import { aulasDe }             from "@/lib/lessons"
import { operacoesDeDevolucao } from "@/lib/package-refund"
import {
  consomePacote, saldosDosAlunos, operacoesDeDebito, operacoesDeDebitoComSaldo, operacoesDeDebitoNoPacote,
} from "@/lib/package-ledger"
import type { Availability }   from "@/lib/availability"
import { requireCollaboratorOrAdmin } from "@/lib/guards"

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Uma aula de 2h custa 2 aulas do pacote — ver src/lib/lessons.ts. */
const lessonCost = aulasDe

// ─── Aprovar solicitação de aula ──────────────────────────────────────────────

/**
 * Implementação: lança em caso de regra violada. Os invólucros exportados
 * traduzem isso em `ActionResult` para a mensagem sobreviver à produção; os
 * chamadores internos (aprovação em lote, reagendar) usam esta direto.
 */
async function aprovarSolicitacao(
  requestId: string,
  modalityOverride?: "PRESENCIAL" | "ONLINE",
  teacherOnsiteOverride?: boolean,
) {
  const session = await requireCollaboratorOrAdmin()

  const request = await prisma.lessonRequest.findUnique({
    where:   { id: requestId },
    include: {
      student: {
        include: {
          user:     true,
          guardian: { include: { user: true } },
        },
      },
      teacher: { include: { user: true } },
      subject: true,
    },
  })
  if (!request) throw new Error("Solicitação não encontrada")

  // Sai do pacote utilizável mais antigo (ver package-ledger.ts); lança se não cobre
  const debito = await operacoesDeDebito(request.studentId, lessonCost(DEFAULT_DURATION))

  // Modalidade final: override do colaborador > modality do request > PRESENCIAL
  const finalModality = modalityOverride ?? request.modality ?? "PRESENCIAL"

  // Localização do professor:
  // - Presencial → sempre na sede
  // - Online + ONLINE_ONLY → sempre em casa
  // - Online + PRESENCIAL/HYBRID → usa override do colaborador (padrão: em casa)
  let teacherOnsite: boolean
  if (finalModality === "PRESENCIAL") {
    teacherOnsite = true
  } else if (request.teacher.teachingMode === "ONLINE_ONLY") {
    teacherOnsite = false
  } else {
    teacherOnsite = teacherOnsiteOverride ?? false
  }

  const isHistorical = request.preferredAt < new Date()

  // ── Validação da agenda (aulas passadas são registro histórico) ──────────────
  // A aula é criada sem `duration`, portanto vale o padrão do schema.
  const slot = { scheduledAt: request.preferredAt, duration: DEFAULT_DURATION }

  if (!isHistorical) {
    await assertWithinOperationalHours(request.preferredAt)
    if (occupiesRoom(finalModality, teacherOnsite)) await assertRoomFree(slot)
    await assertTeacherAvailable({ ...slot, teacherId: request.teacherId }, request.teacher.user.name)
  }
  await assertTeacherFree({ ...slot, teacherId: request.teacherId }, request.teacher.user.name)

  await prisma.$transaction([
    prisma.lesson.create({
      data: {
        teacherId:    request.teacherId,
        subjectId:    request.subjectId ?? "",
        scheduledAt:  request.preferredAt,
        modality:     finalModality,
        // Aprovar a solicitação agenda a aula; a confirmação é ação manual do
        // atendente (confirmLessonAction), que dispara as notificações.
        status:       isHistorical ? "COMPLETED" : "SCHEDULED",
        teacherOnsite,
        participants: { create: { studentId: request.studentId } },
      },
    }),
    ...debito,
    prisma.lessonRequest.update({
      where: { id: requestId },
      data:  { status: "APPROVED", approvedBy: session.user.id },
    }),
  ])

  if (!isHistorical) {
    // Destinatário: aluno (se tiver login próprio) ou o responsável
    const recipientId    = request.student.userId ?? request.student.guardian?.userId
    const recipientEmail = request.student.user?.email ?? request.student.guardian?.user?.email ?? null
    const recipientPhone = request.student.user?.phone ?? request.student.guardian?.user?.phone ?? null

    if (recipientId) {
      const scheduledAtFmt = formatBR(request.preferredAt, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
      await notifyLessonScheduled({
        studentUserId: recipientId,
        studentEmail:  recipientEmail,
        studentPhone:  recipientPhone,
        teacherName:   request.teacher.user.name,
        subject:       request.subject?.name ?? "–",
        scheduledAt:   scheduledAtFmt,
        modality:      finalModality === "PRESENCIAL" ? "Presencial" : "Online",
      })

      const remaining = (await saldosDosAlunos([request.studentId])).get(request.studentId)?.total ?? 0
      if (remaining <= 2 && remaining > 0) {
        await notifyLowBalance({
          studentUserId: recipientId,
          studentEmail:  recipientEmail,
          studentPhone:  recipientPhone,
          remaining,
        })
      }
    }
  }

  revalidatePath("/colaborador/dashboard")
  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}

export async function approveRequestAction(
  requestId: string,
  modalityOverride?: "PRESENCIAL" | "ONLINE",
  teacherOnsiteOverride?: boolean,
): Promise<ActionResult> {
  return comResultado(async () => {
    await aprovarSolicitacao(requestId, modalityOverride, teacherOnsiteOverride)
    return undefined
  })
}

// ─── Rejeitar solicitação de aula ─────────────────────────────────────────────

export async function rejectRequestAction(requestId: string, reason?: string) {
  const session = await requireCollaboratorOrAdmin()

  const request = await prisma.lessonRequest.findUnique({
    where:   { id: requestId },
    include: { student: { include: { user: true, guardian: { include: { user: true } } } }, subject: true },
  })
  if (!request) throw new Error("Solicitação não encontrada")

  await prisma.lessonRequest.update({
    where: { id: requestId },
    data:  { status: "REJECTED", reason, approvedBy: session.user.id },
  })

  const recipientId    = request.student.userId ?? request.student.guardian?.userId
  const recipientEmail = request.student.user?.email ?? request.student.guardian?.user?.email ?? undefined
  const recipientPhone = request.student.user?.phone ?? request.student.guardian?.user?.phone ?? undefined

  if (recipientId) {
    await notify({
      userId:  recipientId,
      type:    "LESSON_CANCELLED",
      title:   "Solicitação de aula recusada",
      message: `Sua solicitação de aula de ${request.subject?.name ?? "–"} não pôde ser aprovada.${reason ? ` Motivo: ${reason}` : ""}`,
      email:   recipientEmail,
      phone:   recipientPhone,
    })
  }

  revalidatePath("/colaborador/dashboard")
  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}

// ─── Atualizar status da aula ─────────────────────────────────────────────────

export async function updateLessonStatusAction(
  lessonId:      string,
  status:        "COMPLETED" | "CANCELLED" | "MISSED",
  topicsCovered?: string,
  teacherNotes?:  string,
) {
  const session = await auth()
  if (!session?.user) throw new Error("Sem permissão")
  if (!["ADMIN", "COLLABORATOR"].includes(session.user.role)) throw new Error("Sem permissão")

  const lesson = await prisma.lesson.findUnique({
    where:   { id: lessonId },
    include: {
      participants: { include: { student: { include: { user: true, guardian: { include: { user: true } } } } } },
      teacher: { include: { user: true } },
      subject: true,
    },
  })
  if (!lesson) throw new Error("Aula não encontrada")

  if (["CANCELLED", "COMPLETED", "MISSED"].includes(lesson.status)) {
    throw new Error("Esta aula já foi finalizada e não pode ser alterada")
  }

  // Aula realizada sem aluno entra no custo do professor e não tem a quem
  // cobrar — é a origem das "aulas sem receita" da aba Qualidade. Cancelar e
  // marcar falta continuam livres: aí é justamente o caso de não ter aluno.
  if (status === "COMPLETED" && lesson.participants.length === 0
      && lesson.lessonType !== "COMPROMISSO") {
    throw new Error("Vincule pelo menos um aluno antes de marcar a aula como realizada")
  }

  const isGroup = lesson.participants.length > 1

  // Aula em grupo cancelada: cancela esta aula (já contém todos os alunos) e,
  // se for aula de pacote (dupla), devolve a aula ao pacote de CADA aluno.
  // Antes não devolvia a ninguém.
  if (status === "CANCELLED" && isGroup) {
    const devolucoes = consomePacote(lesson)
      ? (await Promise.all(lesson.participants.map((p) => operacoesDeDevolucao(p.studentId, lessonCost(lesson.duration))))).flat()
      : []
    await prisma.$transaction([
      prisma.lesson.update({ where: { id: lessonId }, data: { status: "CANCELLED", topicsCovered, teacherNotes } }),
      ...devolucoes,
    ])
    for (const p of lesson.participants) {
      const rid   = p.student.userId ?? p.student.guardian?.userId
      const email = p.student.user?.email ?? p.student.guardian?.user?.email ?? undefined
      const phone = p.student.user?.phone ?? p.student.guardian?.user?.phone ?? undefined
      if (!rid) continue
      await notify({
        userId:  rid,
        type:    "LESSON_CANCELLED",
        title:   "Aula em grupo cancelada",
        message: `Sua aula em grupo de ${lesson.subject?.name ?? "–"} foi cancelada.`,
        email,
        phone,
      })
    }
    revalidatePath("/professor/agenda")
    revalidatePath("/admin/agenda")
    revalidatePath("/colaborador/agenda")
    return
  }

  // Cancelamento de aula individual: devolve a aula ao pacote do aluno
  if (status === "CANCELLED" && !isGroup) {
    const studentId = lesson.participants[0]?.studentId
    // Devolve sem estourar o total de nenhum pacote (ver package-refund.ts)
    // Aula de turma / avulsa não saiu do pacote: não devolve (criaria aula do nada)
    const devolucao = studentId && consomePacote(lesson)
      ? await operacoesDeDevolucao(studentId, lessonCost(lesson.duration))
      : []
    await prisma.$transaction([
      prisma.lesson.update({ where: { id: lessonId }, data: { status, topicsCovered, teacherNotes } }),
      ...devolucao,
    ])
  } else {
    await prisma.lesson.update({ where: { id: lessonId }, data: { status, topicsCovered, teacherNotes } })
  }

  const cancelMsg = isGroup
    ? `Sua aula em grupo de ${lesson.subject?.name ?? "–"} foi cancelada.`
    : `Sua aula de ${lesson.subject?.name ?? "–"} foi cancelada. O saldo foi devolvido ao seu pacote.`

  const messages: Record<string, { title: string; message: string }> = {
    COMPLETED: {
      title:   "Aula realizada!",
      message: `Sua aula de ${lesson.subject?.name ?? "–"} foi concluída.${topicsCovered ? ` Conteúdo: ${topicsCovered}` : ""}`,
    },
    CANCELLED: {
      title:   "Aula cancelada",
      message: cancelMsg,
    },
    MISSED: {
      title:   "Falta registrada",
      message: `Você não compareceu à aula de ${lesson.subject?.name ?? "–"}. Entre em contato para remarcar.`,
    },
  }
  const msg = messages[status]
  if (msg) {
    for (const p of lesson.participants) {
      const rid   = p.student.userId ?? p.student.guardian?.userId
      const email = p.student.user?.email ?? p.student.guardian?.user?.email ?? undefined
      const phone = p.student.user?.phone ?? p.student.guardian?.user?.phone ?? undefined
      if (!rid) continue
      await notify({
        userId:  rid,
        type:    status === "COMPLETED" ? "LESSON_COMPLETED" : status === "CANCELLED" ? "LESSON_CANCELLED" : "LESSON_MISSED",
        title:   msg.title,
        message: msg.message,
        email,
        phone,
      })
    }
  }

  revalidatePath("/professor/agenda")
  revalidatePath("/admin/agenda")
}

// ─── Criar aula diretamente (sem solicitação) ─────────────────────────────────

export interface CreateLessonDirectInput {
  teacherId:      string
  studentId:      string
  subjectId:      string
  date:           string  // "YYYY-MM-DD"
  time:           string  // "HH:mm"
  modality:       "PRESENCIAL" | "ONLINE"
  duration?:      number
  teacherOnsite?: boolean  // override explícito para aulas online
  statusOverride?: "COMPLETED" | "MISSED"  // forçar status em aulas passadas
  topicsCovered?: string
  packageId?:     string   // pacote específico a debitar (senão usa o ativo mais recente)
  /**
   * O atendente já acertou o horário com o responsável (tipicamente na conversa
   * do WhatsApp em que a aula foi pedida). Nasce Confirmada e o aviso vai só para
   * o professor — quem de fato ainda não sabe. Evita disparar uma mensagem
   * automática para quem acabou de combinar por escrito.
   */
  alreadyAgreed?: boolean
}

export async function createLessonDirectAction(
  data: CreateLessonDirectInput,
): Promise<ActionResult> {
  return comResultado(async () => { await criarAulaDireta(data); return undefined })
}

async function criarAulaDireta(data: CreateLessonDirectInput) {
  await requireCollaboratorOrAdmin()

  const duration    = data.duration ?? 60
  const scheduledAt = parseBrazilDateTime(data.date, data.time)
  const isHistorical = scheduledAt < new Date()

  const student = await prisma.student.findUnique({
    where:   { id: data.studentId },
    include: { user: true },
  })
  if (!student) throw new Error("Aluno não encontrado")

  // Pacote escolhido: sai só dele. Senão, do pacote utilizável mais antigo
  // (e do seguinte, se um só não cobrir) — ver package-ledger.ts.
  const cost   = lessonCost(duration)
  const debito = data.packageId
    ? await operacoesDeDebitoNoPacote(data.packageId, cost)
    : await operacoesDeDebito(data.studentId, cost)

  const [teacher, subject] = await Promise.all([
    prisma.teacher.findUnique({ where: { id: data.teacherId }, include: { user: true } }),
    prisma.subject.findUnique({ where: { id: data.subjectId } }),
  ])

  let teacherOnsiteDirect: boolean
  if (data.modality === "PRESENCIAL") {
    teacherOnsiteDirect = true
  } else if (teacher?.teachingMode === "ONLINE_ONLY") {
    teacherOnsiteDirect = false
  } else {
    teacherOnsiteDirect = data.teacherOnsite ?? false
  }

  // ── Validação da agenda ──────────────────────────────────────────────────────
  // Sala e disponibilidade só valem para o futuro: registrar o que já aconteceu
  // não disputa sala nem pede permissão de horário. O conflito do professor, ao
  // contrário, vale sempre — duas aulas na mesma hora não existiram, e o repasse
  // pagaria a hora duas vezes.
  const slot = { scheduledAt, duration }
  if (!isHistorical) {
    if (occupiesRoom(data.modality, teacherOnsiteDirect)) await assertRoomFree(slot)
    await assertTeacherAvailable({ ...slot, teacherId: data.teacherId }, teacher?.user.name)
  }
  await assertTeacherFree({ ...slot, teacherId: data.teacherId }, teacher?.user.name)

  await prisma.$transaction([
    prisma.lesson.create({
      data: {
        teacherId:    data.teacherId,
        subjectId:    data.subjectId,
        scheduledAt,
        duration,
        modality:     data.modality,
        status:        isHistorical ? (data.statusOverride ?? "COMPLETED")
                     : data.alreadyAgreed ? "CONFIRMED" : "SCHEDULED",
        teacherOnsite: teacherOnsiteDirect,
        topicsCovered: data.topicsCovered ?? null,
        participants: { create: { studentId: data.studentId } },
      },
    }),
    ...debito,
  ])

  if (!isHistorical) {
    const scheduledAtFormatted = formatBR(scheduledAt, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
    const modalityLabel        = data.modality === "PRESENCIAL" ? "Presencial" : "Online"

    if (data.alreadyAgreed) {
      // Responsável já foi acertado à mão; avisa apenas o professor.
      if (teacher) {
        await notifyLessonConfirmedToTeacher({
          teacherUserId: teacher.userId,
          teacherEmail:  teacher.user.email,
          teacherPhone:  teacher.user.phone,
          subject:       subject?.name ?? "–",
          scheduledAt:   scheduledAtFormatted,
          modality:      modalityLabel,
        })
      }
    } else {
      await notifyLessonScheduled({
        studentUserId: student.userId ?? "",
        studentEmail:  student.user?.email ?? null,
        studentPhone:  student.user?.phone ?? null,
        teacherName:   teacher?.user.name ?? "–",
        subject:       subject?.name ?? "–",
        scheduledAt:   scheduledAtFormatted,
        modality:      modalityLabel,
      })
    }

    const remaining = (await saldosDosAlunos([data.studentId])).get(data.studentId)?.total ?? 0
    if (remaining <= 2 && remaining > 0) {
      await notifyLowBalance({
        studentUserId: student.userId ?? "",
        studentEmail:  student.user?.email ?? null,
        studentPhone:  student.user?.phone ?? null,
        remaining,
      })
    }
  }

  revalidatePath("/colaborador/agenda")
  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}

// ─── Série recorrente: avaliação, pré-visualização e criação ──────────────────
// Uma aula por ocorrência. Serve tanto para AGENDAR (futuras → CONFIRMED) quanto
// para REGISTRAR (passadas → COMPLETED).
//
// A secretaria não deve descobrir na 47ª aula que houve choque: a avaliação
// abaixo é a MESMA usada pela pré-visualização (`previewRecurringLessonsAction`,
// que alimenta o modal de exceções) e pela criação — assim o que o modal mostra
// é exatamente o que será criado.

interface EvaluatedSlot {
  date:    string
  time:    string
  at:      Date
  label:   string
  verdict: SlotVerdict
  reason:  string
}

/**
 * Avalia cada ocorrência na ordem, consumindo o saldo do pacote conforme decide
 * criar. As consultas são sequenciais de propósito: as aulas da série ainda não
 * estão no banco, então cada ocorrência precisa ser comparada também contra as
 * anteriores já aceitas — senão duas exceções editadas para o mesmo horário
 * passariam as duas e a série colidiria consigo mesma.
 */
async function evaluateRecurringSlots(opts: {
  slots:            SlotRef[]
  teacherId:        string
  teacherFirstName: string
  teacherAvailability: Availability
  duration:         number
  needsRoom:        boolean
  balance:          number
}): Promise<EvaluatedSlot[]> {
  const cost      = lessonCost(opts.duration)
  const now       = new Date()
  const ordered   = sortSlots(opts.slots)
  const candidates = ordered.map((s) => ({
    scheduledAt: parseBrazilDateTime(s.date, s.time),
    duration:    opts.duration,
  }))

  // Agenda carregada de uma vez para toda a série (2 consultas, não 2 por aula)
  const [teacherAgenda, roomAgenda, roomCount] = await Promise.all([
    loadTeacherAgendaFor(opts.teacherId, candidates),
    opts.needsRoom ? loadRoomAgendaFor(candidates) : Promise.resolve([]),
    opts.needsRoom ? getRoomCount() : Promise.resolve(0),
  ])

  let   remaining = opts.balance
  const result: EvaluatedSlot[] = []
  const accepted: { scheduledAt: Date; duration: number }[] = []

  for (const [i, { date, time }] of ordered.entries()) {
    const at    = candidates[i].scheduledAt
    const label = formatBR(at, "EEE, dd/MM 'às' HH:mm", { locale: ptBR })
    const slot  = candidates[i]
    const push  = (verdict: SlotVerdict, reason = "") =>
      result.push({ date, time, at, label, verdict, reason })

    if (remaining < cost) {
      push("NO_BALANCE", "saldo do pacote esgotado")
      continue
    }

    // Choque com outra ocorrência da própria série (o banco ainda não as tem)
    if (accepted.some((a) => overlaps(slot, a))) {
      push("TEACHER_CONFLICT", "choca com outra ocorrência desta mesma série")
      continue
    }

    // Choque com a agenda do professor vale sempre, inclusive no passado: uma
    // ocorrência retroativa em cima de outra aula não aconteceu, e o repasse
    // pagaria a mesma hora duas vezes.
    const clash = findConflictIn(slot, teacherAgenda)
    if (clash) {
      push("TEACHER_CONFLICT", `${opts.teacherFirstName} já tem ${describeLesson(clash)}`)
      continue
    }

    // Sala só vale para o futuro — registro histórico não disputa sala.
    if (at < now) {
      push("PAST", "data já passou — será registrada como realizada")
      accepted.push(slot)
      remaining -= cost
      continue
    }

    if (opts.needsRoom && countOverlapsIn(slot, roomAgenda) >= roomCount) {
      push("ROOM_CONFLICT", `todas as ${roomCount} sala${roomCount !== 1 ? "s" : ""} estão ocupadas`)
      continue
    }

    const foraDaAgenda = availabilityProblem(slot, opts.teacherAvailability, opts.teacherFirstName)
    if (foraDaAgenda) {
      push("UNAVAILABLE", foraDaAgenda)
      continue
    }

    push("OK")
    accepted.push(slot)
    remaining -= cost
  }

  return result
}

/**
 * Carrega pacotes + professor e resolve a ocupação de sala da série.
 *
 * A série aceita de 1 a 4 alunos: com um só é uma aula individual recorrente,
 * com mais de um é uma aula em grupo pelo pacote (uma única aula por ocorrência,
 * com todos como participantes — os gêmeos que estudam juntos, por exemplo).
 * Cada ocorrência debita o pacote de TODOS, então o saldo que limita a série é
 * o menor da turma.
 */
async function loadRecurringContext(data: {
  teacherId:      string
  studentIds:     string[]
  modality:       "PRESENCIAL" | "ONLINE"
  teacherOnsite?: boolean
  packageId?:     string
}) {
  const ids = [...new Set(data.studentIds)]
  if (ids.length === 0) throw new Error("Selecione ao menos um aluno para a série")
  if (ids.length > 4)   throw new Error("Uma série em grupo aceita no máximo 4 alunos")

  // `packageId` só faz sentido quando há um único aluno — em grupo cada um
  // debita do seu próprio saldo (pacote mais antigo primeiro, ver package-ledger.ts).
  const pacoteEscolhido = data.packageId && ids.length === 1 ? data.packageId : null

  const students = await prisma.student.findMany({
    where:   { id: { in: ids } },
    include: { user: true },
  })
  if (students.length !== ids.length) throw new Error("Um ou mais alunos não encontrados")

  const saldos = await saldosDosAlunos(ids)
  const emGrupo = ids.length > 1
  const escolhido = pacoteEscolhido
    ? await prisma.lessonPackage.findUnique({ where: { id: pacoteEscolhido } })
    : null
  if (pacoteEscolhido && !escolhido) throw new Error("Pacote não encontrado")

  const alunos  = students.map((student) => {
    const balance = escolhido ? Number(escolhido.remainingLessons) : saldos.get(student.id)?.total ?? 0
    if (balance <= 0) {
      throw new Error(
        escolhido  ? "Esse pacote não tem saldo"
      : emGrupo    ? `${student.name} está sem saldo de aulas disponível`
      :              "Aluno sem saldo de aulas disponível"
      )
    }
    return { student, packageId: escolhido?.id ?? null, balance }
  })

  const teacher = await prisma.teacher.findUnique({
    where:   { id: data.teacherId },
    include: { user: true },
  })
  if (!teacher) throw new Error("Professor não encontrado")

  let teacherOnsite: boolean
  if (data.modality === "PRESENCIAL")               teacherOnsite = true
  else if (teacher.teachingMode === "ONLINE_ONLY")  teacherOnsite = false
  else                                              teacherOnsite = data.teacherOnsite ?? false

  return {
    alunos,
    /** Menor saldo da turma — é ele quem limita quantas ocorrências cabem. */
    balance: Math.min(...alunos.map((a) => a.balance)),
    teacher,
    teacherOnsite,
    needsRoom: occupiesRoom(data.modality, teacherOnsite),
  }
}

// ─── Pré-visualização da série (alimenta o modal de exceções) ─────────────────

/**
 * Valida a série SEM gravar nada. Aceita a lista explícita de ocorrências para
 * que o usuário possa reavaliar depois de ajustar só as exceções.
 */
export interface RecurringInput {
  teacherId:      string
  /** 1 aluno = série individual; 2 a 4 = aula em grupo pelo pacote. */
  studentIds:     string[]
  slots:          SlotRef[]
  modality:       "PRESENCIAL" | "ONLINE"
  duration?:      number
  teacherOnsite?: boolean
  /** Pacote específico a debitar — só vale para série de um aluno só. */
  packageId?:     string
}

export async function previewRecurringLessonsAction(
  data: RecurringInput,
): Promise<ActionResult<RecurringPreview>> {
  return comResultado(() => preverSerie(data))
}

async function preverSerie(data: RecurringInput): Promise<RecurringPreview> {
  await requireCollaboratorOrAdmin()

  if (data.slots.length === 0) throw new Error("Nenhuma ocorrência para verificar")
  if (data.slots.length > MAX_OCCURRENCES) {
    throw new Error(`Uma série pode ter no máximo ${MAX_OCCURRENCES} ocorrências`)
  }

  const duration = data.duration ?? 60
  const cost     = lessonCost(duration)
  const ctx      = await loadRecurringContext(data)
  const balance  = ctx.balance

  const evaluated = await evaluateRecurringSlots({
    slots:            data.slots,
    teacherId:        data.teacherId,
    teacherFirstName: ctx.teacher.user.name.split(" ")[0],
    teacherAvailability: (ctx.teacher.availability ?? {}) as unknown as Availability,
    duration,
    needsRoom:        ctx.needsRoom,
    balance,
  })

  const creatable = evaluated.filter((s) => isCreatable(s.verdict))

  return {
    slots: evaluated.map(({ date, time, label, verdict, reason }) => ({ date, time, label, verdict, reason })),
    creatableCount:   creatable.length,
    blockedCount:     evaluated.length - creatable.length,
    costPerLesson:    cost,
    balanceRemaining: balance,
    balanceAfter:     balance - creatable.length * cost,
    students:         ctx.alunos.map((a) => ({ name: a.student.name, balance: a.balance })),
  }
}

// ─── Criar a série a partir das ocorrências já revisadas ──────────────────────

export interface CreateRecurringResult {
  created:          number
  conflicts:        { date: string; reason: string }[]
  skippedNoBalance: number
}

export async function createRecurringLessonsAction(
  data: RecurringInput & { subjectId: string },
): Promise<ActionResult<CreateRecurringResult>> {
  return comResultado(() => criarSerie(data))
}

async function criarSerie(
  data: RecurringInput & { subjectId: string },
): Promise<CreateRecurringResult> {
  await requireCollaboratorOrAdmin()

  if (data.slots.length === 0) throw new Error("Nenhuma ocorrência selecionada")
  if (data.slots.length > MAX_OCCURRENCES) {
    throw new Error(`Uma série pode ter no máximo ${MAX_OCCURRENCES} ocorrências`)
  }

  const duration = data.duration ?? 60
  const cost     = lessonCost(duration)
  const ctx      = await loadRecurringContext(data)
  const { alunos, teacher, teacherOnsite } = ctx
  const emGrupo  = alunos.length > 1

  const subject = await prisma.subject.findUnique({ where: { id: data.subjectId } })

  // Revalida na hora de gravar: algo pode ter sido agendado entre a
  // pré-visualização e a confirmação.
  const evaluated = await evaluateRecurringSlots({
    slots:            data.slots,
    teacherId:        data.teacherId,
    teacherFirstName: teacher.user.name.split(" ")[0],
    teacherAvailability: (teacher.availability ?? {}) as unknown as Availability,
    duration,
    needsRoom:        ctx.needsRoom,
    balance:          ctx.balance,
  })

  const toCreate         = evaluated.filter((s) => isCreatable(s.verdict))
  const conflicts        = evaluated
    .filter((s) => isConflict(s.verdict))
    .map((s) => ({ date: s.label, reason: s.reason }))
  const skippedNoBalance = evaluated.filter((s) => s.verdict === "NO_BALANCE").length

  if (toCreate.length === 0) {
    throw new Error(
      conflicts.length > 0
        ? "Todos os horários da série têm conflito. Nenhuma aula foi criada."
      : emGrupo
        ? "Nenhum dos alunos tem saldo suficiente para agendar a série."
        : "Aluno sem saldo suficiente para agendar a série.",
    )
  }

  const totalCost = toCreate.length * cost

  // Cria o grupo de recorrência primeiro (fora da transação em lote) para que o
  // id possa ser referenciado por todas as aulas. A criação das aulas + baixa no
  // pacote roda numa única transação em lote (array-form) — evita o timeout da
  // transação interativa que ocorria com muitas aulas sobre o pooler do Supabase.
  // Cada aluno paga a série do seu saldo (pacote mais antigo primeiro). Calculado
  // antes de criar o grupo: se faltar saldo, nada é gravado.
  const debitos = (await Promise.all(alunos.map((a) =>
    a.packageId
      ? operacoesDeDebitoNoPacote(a.packageId, totalCost)
      : operacoesDeDebito(a.student.id, totalCost, emGrupo ? a.student.name : undefined),
  ))).flat()

  let recurrenceGroupId: string | null = null
  if (toCreate.length > 1) {
    const group = await prisma.recurrenceGroup.create({
      data: {
        rule:     "WEEKLY",
        startsAt: toCreate[0].at,
        endsAt:   toCreate[toCreate.length - 1].at,
      },
    })
    recurrenceGroupId = group.id
  }

  await prisma.$transaction([
    ...toCreate.map(({ at, verdict }) =>
      prisma.lesson.create({
        data: {
          teacherId:    data.teacherId,
          subjectId:    data.subjectId,
          scheduledAt:  at,
          duration,
          modality:     data.modality,
          status:       verdict === "PAST" ? "COMPLETED" : "SCHEDULED",
          lessonType:   emGrupo ? "GROUP" : "INDIVIDUAL",
          teacherOnsite,
          recurrenceGroupId,
          participants: { create: alunos.map((a) => ({ studentId: a.student.id })) },
        },
      }),
    ),
    ...debitos,
  ])

  // Notifica cada aluno de cada aula futura agendada (uma por ocorrência).
  // Aulas passadas (registro histórico) não geram notificação.
  for (const { at, verdict } of toCreate) {
    if (verdict === "PAST") continue
    for (const { student } of alunos) {
      try {
        await notifyLessonScheduled({
          studentUserId: student.userId ?? "",
          studentEmail:  student.user?.email ?? null,
          studentPhone:  student.user?.phone ?? null,
          teacherName:   teacher.user.name ?? "–",
          subject:       subject?.name ?? "–",
          scheduledAt:   formatBR(at, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR }),
          modality:      data.modality === "PRESENCIAL" ? "Presencial" : "Online",
        })
      } catch {
        // Notificação falha silenciosamente — as aulas já foram criadas
      }
    }
  }

  revalidatePath("/colaborador/agenda")
  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
  for (const { student } of alunos) revalidatePath(`/colaborador/alunos/${student.id}`)

  return { created: toCreate.length, conflicts, skippedNoBalance }
}

// ─── Criar aula em grupo ──────────────────────────────────────────────────────

export interface CreateGroupLessonInput {
  teacherId:        string
  subjectId:        string
  studentIds:       string[]      // 2–4 alunos
  date:             string        // "YYYY-MM-DD"
  time:             string        // "HH:mm"
  modality:         "PRESENCIAL" | "ONLINE"
  pricePerStudent?: number        // valor uniforme por aluno (omita se usar studentPrices)
  studentPrices?:   { studentId: string; price: number }[]   // preços individuais — sobrescreve pricePerStudent
  studentPayments?: { studentId: string; paid: boolean }[]   // status de pagamento por aluno
  statusOverride?:  "COMPLETED" | "MISSED"  // para registro de aulas passadas em grupo
  duration?:        number
  teacherOnsite?:   boolean
}

export async function createGroupLessonAction(
  data: CreateGroupLessonInput,
): Promise<ActionResult> {
  return comResultado(async () => { await criarAulaEmGrupo(data); return undefined })
}

async function criarAulaEmGrupo(data: CreateGroupLessonInput) {
  await requireCollaboratorOrAdmin()

  if (data.studentIds.length < 2 || data.studentIds.length > 4) {
    throw new Error("Uma aula em grupo deve ter entre 2 e 4 alunos")
  }

  const duration    = data.duration ?? 60
  const scheduledAt = parseBrazilDateTime(data.date, data.time)
  const isHistorical = scheduledAt < new Date()

  const [teacher, subject] = await Promise.all([
    prisma.teacher.findUnique({ where: { id: data.teacherId }, include: { user: true } }),
    prisma.subject.findUnique({ where: { id: data.subjectId } }),
  ])
  if (!teacher) throw new Error("Professor não encontrado")
  if (!subject) throw new Error("Matéria não encontrada")

  let teacherOnsite: boolean
  if (data.modality === "PRESENCIAL") {
    teacherOnsite = true
  } else if (teacher.teachingMode === "ONLINE_ONLY") {
    teacherOnsite = false
  } else {
    teacherOnsite = data.teacherOnsite ?? false
  }

  // ── Validação da agenda (ver criarAulaDireta) ────────────────────────────────
  const slot = { scheduledAt, duration }
  if (!isHistorical) {
    if (occupiesRoom(data.modality, teacherOnsite)) {
      await assertRoomFree(slot, { suggestOnline: false })
    }
    await assertTeacherAvailable({ ...slot, teacherId: data.teacherId }, teacher.user.name)
  }
  await assertTeacherFree({ ...slot, teacherId: data.teacherId }, teacher.user.name)

  // Buscar todos os alunos
  const students = await prisma.student.findMany({
    where:   { id: { in: data.studentIds } },
    include: { user: true },
  })
  if (students.length !== data.studentIds.length) throw new Error("Um ou mais alunos não encontrados")

  const scheduledAtFmt = format(scheduledAt, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })

  await prisma.$transaction([
    // Uma única aula com todos os participantes
    prisma.lesson.create({
      data: {
        teacherId:     data.teacherId,
        subjectId:     data.subjectId,
        scheduledAt,
        duration,
        modality:      data.modality,
        status:        isHistorical ? (data.statusOverride ?? "COMPLETED") : "SCHEDULED",
        lessonType:    "GROUP",
        teacherOnsite,
        priceOverride: data.pricePerStudent ?? null,
        participants: { create: students.map((s) => ({ studentId: s.id })) },
      },
    }),
    // Criar um pagamento por aluno — valor e status individuais
    ...students.map((student) => {
      const payInfo = data.studentPayments?.find(sp => sp.studentId === student.id)
      const isPaid  = payInfo?.paid ?? false
      return prisma.payment.create({
        data: {
          studentId:   student.id,
          amount:      data.studentPrices?.find(sp => sp.studentId === student.id)?.price
                       ?? data.pricePerStudent
                       ?? 0,
          dueDate:     scheduledAt,
          paidAt:      isPaid ? scheduledAt : undefined,
          description: `Aula em grupo – ${subject.name} (${scheduledAtFmt})`,
          status:      isPaid ? "PAID" : "PENDING",
        },
      })
    }),
  ])

  if (!isHistorical) {
    for (const student of students) {
      await notifyLessonScheduled({
        studentUserId: student.userId ?? "",
        studentEmail:  student.user?.email ?? null,
        studentPhone:  student.user?.phone ?? null,
        teacherName:   teacher.user.name,
        subject:       subject.name,
        scheduledAt:   scheduledAtFmt,
        modality:      data.modality === "PRESENCIAL" ? "Presencial" : "Online",
      })
    }
  }

  revalidatePath("/colaborador/agenda")
  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}

// ─── Criar aula em dupla/grupo debitando o pacote de cada aluno ───────────────
// Diferente de createGroupLessonAction (que cobra valor avulso), aqui cada aluno
// tem 1 aula descontada do seu próprio pacote — como uma aula individual.

export interface CreateDuoLessonInput {
  teacherId:      string
  subjectId:      string
  studentIds:     string[]      // 2–4 alunos
  date:           string        // "YYYY-MM-DD"
  time:           string        // "HH:mm"
  modality:       "PRESENCIAL" | "ONLINE"
  duration?:      number
  teacherOnsite?: boolean
}

export async function createDuoLessonAction(
  data: CreateDuoLessonInput,
): Promise<ActionResult> {
  return comResultado(async () => { await criarAulaEmDupla(data); return undefined })
}

async function criarAulaEmDupla(data: CreateDuoLessonInput) {
  await requireCollaboratorOrAdmin()

  const uniqueIds = [...new Set(data.studentIds)]
  if (uniqueIds.length !== data.studentIds.length) {
    throw new Error("Há alunos duplicados na seleção")
  }
  if (uniqueIds.length < 2 || uniqueIds.length > 4) {
    throw new Error("Uma aula em dupla deve ter entre 2 e 4 alunos")
  }

  const duration     = data.duration ?? 60
  const cost         = lessonCost(duration)
  const scheduledAt  = parseBrazilDateTime(data.date, data.time)
  const isHistorical = scheduledAt < new Date()

  const [teacher, subject] = await Promise.all([
    prisma.teacher.findUnique({ where: { id: data.teacherId }, include: { user: true } }),
    prisma.subject.findUnique({ where: { id: data.subjectId } }),
  ])
  if (!teacher) throw new Error("Professor não encontrado")
  if (!subject) throw new Error("Matéria não encontrada")

  let teacherOnsite: boolean
  if (data.modality === "PRESENCIAL") {
    teacherOnsite = true
  } else if (teacher.teachingMode === "ONLINE_ONLY") {
    teacherOnsite = false
  } else {
    teacherOnsite = data.teacherOnsite ?? false
  }

  // ── Validação da agenda (ver criarAulaDireta) ────────────────────────────────
  // Os alunos entram como participantes de UMA aula, então há um único slot a
  // validar — é justamente a sobreposição autorizada para o professor.
  const slot = { scheduledAt, duration }
  if (!isHistorical) {
    if (occupiesRoom(data.modality, teacherOnsite)) await assertRoomFree(slot)
    await assertTeacherAvailable({ ...slot, teacherId: data.teacherId }, teacher.user.name)
  }
  await assertTeacherFree({ ...slot, teacherId: data.teacherId }, teacher.user.name)

  // Buscar alunos com o pacote ativo mais recente que tenha saldo
  const students = await prisma.student.findMany({
    where:   { id: { in: uniqueIds } },
    include: { user: true },
  })
  if (students.length !== uniqueIds.length) throw new Error("Um ou mais alunos não encontrados")

  // Valida e calcula o débito de cada aluno antes de criar qualquer coisa
  // (pacote mais antigo primeiro — ver package-ledger.ts)
  const saldos  = await saldosDosAlunos(uniqueIds)
  const debitos = students.flatMap((s) => operacoesDeDebitoComSaldo(saldos.get(s.id)!, cost, s.name))
  const withPkg = students.map((s) => ({ student: s }))

  const scheduledAtFmt = format(scheduledAt, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })

  await prisma.$transaction([
    // Uma única aula com todos os participantes
    prisma.lesson.create({
      data: {
        teacherId:     data.teacherId,
        subjectId:     data.subjectId,
        scheduledAt,
        duration,
        modality:      data.modality,
        status:        isHistorical ? "COMPLETED" : "SCHEDULED",
        lessonType:    "GROUP",
        teacherOnsite,
        participants:  { create: withPkg.map((w) => ({ studentId: w.student.id })) },
      },
    }),
    // Debita a aula do saldo de cada aluno
    ...debitos,
  ])

  if (!isHistorical) {
    for (const { student } of withPkg) {
      await notifyLessonScheduled({
        studentUserId: student.userId ?? "",
        studentEmail:  student.user?.email ?? null,
        studentPhone:  student.user?.phone ?? null,
        teacherName:   teacher.user.name,
        subject:       subject.name,
        scheduledAt:   scheduledAtFmt,
        modality:      data.modality === "PRESENCIAL" ? "Presencial" : "Online",
      })
    }
  }

  revalidatePath("/colaborador/agenda")
  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}

// ─── Registrar aulas passadas em lote (para pacotes retroativos) ─────────────

/**
 * Nenhuma aula do lote pode cair sobre outra do mesmo professor — nem contra o
 * que já está no banco, nem contra as outras linhas do próprio lote (que ainda
 * não foram gravadas e por isso o banco não acusa).
 */
async function assertLoteSemConflito(
  lessons: { date: string; time: string; teacherId: string; duration: number }[],
) {
  const porProfessor = new Map<string, { scheduledAt: Date; duration: number }[]>()
  for (const l of lessons) {
    const slot = { scheduledAt: parseBrazilDateTime(l.date, l.time), duration: l.duration }
    porProfessor.set(l.teacherId, [...(porProfessor.get(l.teacherId) ?? []), slot])
  }

  for (const [teacherId, slots] of porProfessor) {
    const [agenda, teacher] = await Promise.all([
      loadTeacherAgendaFor(teacherId, slots),
      prisma.teacher.findUnique({
        where:  { id: teacherId },
        select: { user: { select: { name: true } } },
      }),
    ])
    const quem = teacher?.user.name.trim().split(" ")[0] ?? "O professor"

    const aceitos: { scheduledAt: Date; duration: number }[] = []
    for (const slot of slots) {
      const quando = formatBR(slot.scheduledAt, "dd/MM 'às' HH:mm")

      if (aceitos.some((a) => overlaps(slot, a))) {
        throw new Error(
          `Duas aulas de ${quem} em ${quando} no mesmo lançamento. `
          + `Se foram alunos atendidos juntos, use o campo de parceiro de dupla em vez de duas linhas.`
        )
      }

      const clash = findConflictIn(slot, agenda)
      if (clash) {
        throw new Error(
          `Conflito de agenda em ${quando}: ${quem} já tem ${describeLesson(clash)}. `
          + `Se os dois alunos foram atendidos juntos, registre como aula em dupla.`
        )
      }

      aceitos.push(slot)
    }
  }
}

export async function createBatchPastLessonsAction(data: {
  studentId: string
  packageId: string
  modality:  "PRESENCIAL" | "ONLINE"
  // partnerId: 2º aluno (dupla) daquela aula específica — desconta também do pacote dele
  lessons:   { date: string; time: string; status: "COMPLETED" | "MISSED"; teacherId: string; subjectId: string; duration: number; partnerId?: string }[]
}) {
  await requireCollaboratorOrAdmin()
  if (!data.lessons.length) return

  const pkg = await prisma.lessonPackage.findUnique({ where: { id: data.packageId } })
  if (!pkg) throw new Error("Pacote não encontrado")

  // ── Conflito de agenda do professor ──────────────────────────────────────────
  // Vale também aqui: duas aulas do mesmo professor no mesmo horário não
  // aconteceram, e o repasse pagaria a hora duas vezes. Quando foram irmãos
  // atendidos juntos, o registro certo é uma linha só com o parceiro de dupla.
  await assertLoteSemConflito(data.lessons)

  const totalCost    = data.lessons.reduce((sum, l) => sum + lessonCost(l.duration), 0)
  const pkgRemaining = Number(pkg.remainingLessons)
  const newRemaining = Math.max(0, pkgRemaining - totalCost)
  const newStatus    = newRemaining <= 0 ? "EXHAUSTED" : "ACTIVE"

  // ── Parceiros de dupla: soma o custo por aluno parceiro ───────────────────
  const partnerCost = new Map<string, number>()
  for (const l of data.lessons) {
    if (l.partnerId && l.partnerId !== data.studentId) {
      partnerCost.set(l.partnerId, (partnerCost.get(l.partnerId) ?? 0) + lessonCost(l.duration))
    }
  }

  // Pacote mais recente (ativo ou esgotado) de cada parceiro, para debitar
  const partnerPkg = new Map<string, { id: string; remaining: number }>()
  if (partnerCost.size > 0) {
    const pkgs = await prisma.lessonPackage.findMany({
      where:   { studentId: { in: [...partnerCost.keys()] }, status: { in: ["ACTIVE", "EXHAUSTED"] } },
      orderBy: { purchaseDate: "desc" },
    })
    for (const p of pkgs) {
      if (!partnerPkg.has(p.studentId)) {
        partnerPkg.set(p.studentId, { id: p.id, remaining: Number(p.remainingLessons) })
      }
    }
  }

  await prisma.$transaction([
    ...data.lessons.map(({ date, time, status, teacherId, subjectId, duration, partnerId }) => {
      const scheduledAt = parseBrazilDateTime(date, time)
      const isDuo = !!partnerId && partnerId !== data.studentId
      return prisma.lesson.create({
        data: {
          teacherId,
          subjectId,
          scheduledAt,
          duration,
          modality:     data.modality,
          teacherOnsite: data.modality === "PRESENCIAL",
          status,
          lessonType:   isDuo ? "GROUP" : undefined,
          participants: {
            create: isDuo
              ? [{ studentId: data.studentId }, { studentId: partnerId! }]
              : { studentId: data.studentId },
          },
        },
      })
    }),
    prisma.lessonPackage.update({
      where: { id: data.packageId },
      data:  { remainingLessons: newRemaining, status: newStatus },
    }),
    // Debita o pacote de cada parceiro (clampado em 0, como o do aluno principal)
    ...[...partnerCost.entries()].flatMap(([sid, cost]) => {
      const pp = partnerPkg.get(sid)
      if (!pp) return []
      const nr = Math.max(0, pp.remaining - cost)
      return [prisma.lessonPackage.update({
        where: { id: pp.id },
        data:  { remainingLessons: nr, status: nr <= 0 ? "EXHAUSTED" : "ACTIVE" },
      })]
    }),
  ])

  revalidatePath(`/colaborador/alunos/${data.studentId}`)
  revalidatePath(`/admin/usuarios/${data.studentId}`)
  revalidatePath("/colaborador/agenda")
  revalidatePath("/admin/agenda")
}

// ─── Editar Aula (admin e colaborador) ───────────────────────────────────────

/**
 * Alcance da edição de uma aula que faz parte de uma série recorrente.
 * `SERIES` move também as próximas ocorrências ainda pendentes — é o pedido de
 * quem remarca o horário fixo do aluno e não quer repetir 15 vezes a mesma
 * edição. O que já aconteceu fica como está: histórico não se remarca.
 */
export type EditScope = "ONE" | "SERIES"

export interface UpdateLessonDirectInput {
  lessonId:       string
  studentId:      string   // para revalidação
  date:           string   // "YYYY-MM-DD"
  time:           string   // "HH:mm"
  teacherId:      string
  subjectId:      string
  modality:       "PRESENCIAL" | "ONLINE"
  duration:       number
  topicsCovered?: string
  teacherNotes?:  string
  status:         "COMPLETED" | "MISSED" | "CONFIRMED" | "CANCELLED" | "SCHEDULED"
  scope?:         EditScope
}

export interface UpdateLessonResult {
  /** Quantas aulas foram alteradas (1 quando o alcance é só esta). */
  updated: number
}

export async function updateLessonDirectAction(
  data: UpdateLessonDirectInput,
): Promise<ActionResult<UpdateLessonResult>> {
  return comResultado(() => editarAula(data))
}

/**
 * Arrastar o card na agenda: troca SÓ professor, matéria e horário da aula.
 * Lê a aula atual e reaproveita o resto (modalidade, duração, status, conteúdo
 * dado e observações) — passar pela edição direta pela tela apagaria as notas.
 * Usa a mesma `editarAula`, então valem as mesmas checagens (professor livre,
 * sala) e a mudança aparece em todo lugar, inclusive no perfil do aluno.
 */
export async function moverAulaAction(input: {
  lessonId:  string
  teacherId: string
  subjectId: string
  date:      string   // "YYYY-MM-DD"
  time:      string   // "HH:mm"
}): Promise<ActionResult<UpdateLessonResult>> {
  return comResultado(async () => {
    const aula = await prisma.lesson.findUnique({
      where:  { id: input.lessonId },
      select: {
        status: true, lessonType: true, modality: true, duration: true,
        topicsCovered: true, teacherNotes: true,
        participants: { select: { studentId: true } },
      },
    })
    if (!aula) throw new Error("Aula não encontrada")
    if (aula.status !== "SCHEDULED" && aula.status !== "CONFIRMED") {
      throw new Error("Só dá para mover aulas agendadas ou confirmadas")
    }
    if (aula.lessonType !== "INDIVIDUAL" && aula.lessonType !== "GROUP") {
      throw new Error("Aulões e compromissos não podem ser arrastados — edite pela tela deles")
    }
    if (!input.subjectId) throw new Error("Escolha a matéria")

    const r = await editarAula({
      lessonId:      input.lessonId,
      studentId:     aula.participants[0]?.studentId ?? "",
      date:          input.date,
      time:          input.time,
      teacherId:     input.teacherId,
      subjectId:     input.subjectId,
      modality:      aula.modality,
      duration:      aula.duration,
      topicsCovered: aula.topicsCovered ?? undefined,
      teacherNotes:  aula.teacherNotes  ?? undefined,
      status:        aula.status,
      scope:         "ONE",
    })
    // Aula em grupo: o perfil de todos os participantes mostra a mudança
    for (const p of aula.participants.slice(1)) revalidarAula(p.studentId)
    return r
  })
}

/**
 * Esticar/encolher o card na agenda: muda SÓ a duração, em passos de 30 min,
 * de 30 min a 3h (mais que isso, pela edição da aula). Passa pela mesma
 * `editarAula`, então valem as checagens de professor livre e sala, e o pacote
 * do aluno é acertado pela diferença.
 */
export async function mudarDuracaoAction(input: {
  lessonId: string
  duration: number
}): Promise<ActionResult<UpdateLessonResult>> {
  return comResultado(async () => {
    const d = Math.round(input.duration)
    if (d % 30 !== 0 || d < 30 || d > 180) {
      throw new Error("Pela agenda a duração vai de 30 min a 3 horas, de meia em meia hora")
    }
    const aula = await prisma.lesson.findUnique({
      where:  { id: input.lessonId },
      select: {
        status: true, lessonType: true, modality: true, duration: true, scheduledAt: true,
        teacherId: true, subjectId: true, topicsCovered: true, teacherNotes: true,
        participants: { select: { studentId: true } },
      },
    })
    if (!aula) throw new Error("Aula não encontrada")
    if (aula.status !== "SCHEDULED" && aula.status !== "CONFIRMED") {
      throw new Error("Só dá para mudar a duração de aulas agendadas ou confirmadas")
    }
    if (aula.lessonType !== "INDIVIDUAL" && aula.lessonType !== "GROUP") {
      throw new Error("Aulões e compromissos não mudam de duração pela agenda — edite pela tela deles")
    }
    if (!aula.subjectId) throw new Error("A aula está sem matéria — edite a aula para escolher uma")
    if (d === aula.duration) return { updated: 0 }

    const r = await editarAula({
      lessonId:      input.lessonId,
      studentId:     aula.participants[0]?.studentId ?? "",
      date:          formatBR(aula.scheduledAt, "yyyy-MM-dd"),
      time:          formatBR(aula.scheduledAt, "HH:mm"),
      teacherId:     aula.teacherId,
      subjectId:     aula.subjectId,
      modality:      aula.modality,
      duration:      d,
      topicsCovered: aula.topicsCovered ?? undefined,
      teacherNotes:  aula.teacherNotes  ?? undefined,
      status:        aula.status,
      scope:         "ONE",
    })
    for (const p of aula.participants.slice(1)) revalidarAula(p.studentId)
    return r
  })
}

/**
 * Acerta o saldo do pacote quando a duração da aula muda.
 *
 * Criar uma aula de 2h debita 2 aulas do pacote; editar de 1h para 2h não
 * debitava nada — a aula ficava com 2 horas e o pacote com 1 aula gasta. É de
 * onde vinha o "aulas de mais de 1 hora contam só 1 no pacote".
 *
 * Quais aulas consomem pacote: as que os caminhos de criação debitam — aula
 * individual e aula em dupla. Ficam de fora a aula de turma (`courseId`: o
 * contrato é por período), o aulão e a aula em grupo avulsa (`priceOverride`:
 * cobrada por fora, com cobrança própria).
 *
 * O pacote a acertar é o mesmo que o cancelamento devolve — o mais recente do
 * aluno, ativo ou esgotado. A aula não guarda de qual pacote saiu.
 */
interface AulaParaAcerto {
  duration:      number
  lessonType:    string
  courseId:      string | null
  priceOverride: unknown
  participants:  { studentId: string }[]
  /** Aula cancelada já devolveu o pacote: mudar a duração dela não mexe em nada. */
  status?:       string
}

/**
 * Débito/devolução por aluno, somados. `delta` > 0 = o aluno passa a dever
 * mais aulas (sai do pacote mais antigo primeiro); < 0 = aulas voltam ao pacote.
 */
async function operacoesDeAcerto(porAluno: Map<string, number>) {
  const r = (n: number) => Math.round(n * 10) / 10
  const devedores = [...porAluno].filter(([, d]) => r(d) > 0)
  const credores  = [...porAluno].filter(([, d]) => r(d) < 0)
  const nomes = devedores.length
    ? new Map((await prisma.student.findMany({
        where: { id: { in: devedores.map(([id]) => id) } }, select: { id: true, name: true },
      })).map((s) => [s.id, s.name]))
    : new Map<string, string>()
  const saldos = devedores.length ? await saldosDosAlunos(devedores.map(([id]) => id)) : new Map()
  const ops = []
  for (const [id, d] of devedores) ops.push(...operacoesDeDebitoComSaldo(saldos.get(id)!, r(d), nomes.get(id)))
  for (const [id, d] of credores)  ops.push(...await operacoesDeDevolucao(id, r(-d)))
  return ops
}

async function ajustesDePacotePorDuracao(aulas: AulaParaAcerto[], novaDuracao: number) {
  // Quanto cada aluno passa a dever (ou a receber de volta), somando todas as
  // aulas alteradas — a série inteira pode mexer no mesmo pacote várias vezes.
  const porAluno = new Map<string, number>()
  for (const aula of aulas) {
    const delta = aulasDe(novaDuracao) - aulasDe(aula.duration)
    if (delta === 0) continue
    if (aula.status === "CANCELLED") continue
    if (!consomePacote(aula)) continue
    for (const { studentId } of aula.participants) {
      porAluno.set(studentId, (porAluno.get(studentId) ?? 0) + delta)
    }
  }
  if (porAluno.size === 0) return []
  return operacoesDeAcerto(porAluno)
}

/**
 * Mudança de status pela edição da aula: cancelar devolve a aula ao pacote de
 * cada aluno; tirar do cancelado (reativar) desconta de novo. Falta (MISSED)
 * NÃO devolve — o aluno faltou, a aula conta. Também acerta a duração, se mudou.
 */
async function ajustesDePacotePorEdicao(
  atual: AulaParaAcerto & { status: string },
  novoStatus: string,
  novaDuracao: number,
) {
  const consumia  = atual.status !== "CANCELLED"
  const vaiConsumir = novoStatus !== "CANCELLED"
  if (consumia && vaiConsumir) return ajustesDePacotePorDuracao([atual], novaDuracao)
  if (!consomePacote(atual) || consumia === vaiConsumir) return []

  const porAluno = new Map<string, number>()
  const custo = consumia ? -aulasDe(atual.duration) : aulasDe(novaDuracao)
  for (const { studentId } of atual.participants) porAluno.set(studentId, custo)
  return operacoesDeAcerto(porAluno)
}

async function editarAula(data: UpdateLessonDirectInput): Promise<UpdateLessonResult> {
  const session = await auth()
  if (!["ADMIN", "COLLABORATOR"].includes(session?.user?.role ?? "")) throw new Error("Sem permissão")

  const scheduledAt  = parseBrazilDateTime(data.date, data.time)
  const teacherOnsite = data.modality === "PRESENCIAL"

  const atual = await prisma.lesson.findUnique({
    where:  { id: data.lessonId },
    select: {
      id: true, status: true, scheduledAt: true, recurrenceGroupId: true,
      duration: true, lessonType: true, courseId: true, priceOverride: true,
      participants: { select: { studentId: true } },
    },
  })
  if (!atual) throw new Error("Aula não encontrada")

  // ── Confirmar não é uma edição de campo ──────────────────────────────────────
  // A transição para CONFIRMED passa só pelo botão Confirmar (confirmLessonAction),
  // que envia as notificações ao professor e ao responsável/aluno. Aqui, a aula só
  // pode permanecer confirmada — nunca virar confirmada.
  if (data.status === "CONFIRMED" && atual.status !== "CONFIRMED") {
    throw new Error(
      "Use o botão Confirmar para confirmar a aula — assim o professor e o responsável são notificados."
    )
  }

  const teacher = await prisma.teacher.findUnique({
    where:  { id: data.teacherId },
    select: { user: { select: { name: true } } },
  })

  // ── Edição da série inteira ──────────────────────────────────────────────────
  if (data.scope === "SERIES" && atual.recurrenceGroupId) {
    const updated = await editarSerieDeAulas({ data, atual, teacherName: teacher?.user.name, teacherOnsite })
    revalidarAula(data.studentId)
    return { updated }
  }

  // ── Validação da agenda ──────────────────────────────────────────────────────
  // Só vale para a aula que continua ocupando a agenda no futuro: editar um
  // registro histórico (COMPLETED/MISSED) ou cancelar não disputa horário.
  // `excludeLessonId` evita que a aula conflite consigo mesma.
  const stillOccupiesAgenda = data.status === "CONFIRMED" || data.status === "SCHEDULED"
  if (stillOccupiesAgenda && scheduledAt > new Date()) {
    const slot = { scheduledAt, duration: data.duration, excludeLessonId: data.lessonId }
    if (occupiesRoom(data.modality, teacherOnsite)) await assertRoomFree(slot)
    await assertTeacherFree({ ...slot, teacherId: data.teacherId }, teacher?.user.name)
  }

  // Cancelar pela edição devolve ao pacote; reativar desconta; falta não devolve
  const ajustes = await ajustesDePacotePorEdicao(atual, data.status, data.duration)

  await prisma.$transaction([
    prisma.lesson.update({
      where: { id: data.lessonId },
      data: {
        scheduledAt,
        teacherId:     data.teacherId,
        subjectId:     data.subjectId,
        modality:      data.modality,
        duration:      data.duration,
        teacherOnsite,
        topicsCovered: data.topicsCovered || null,
        teacherNotes:  data.teacherNotes  || null,
        status:        data.status,
      },
    }),
    ...ajustes,
  ])

  revalidarAula(data.studentId)
  return { updated: 1 }
}

function revalidarAula(studentId: string) {
  revalidatePath(`/colaborador/alunos/${studentId}`)
  revalidatePath(`/admin/usuarios/${studentId}`)
  revalidatePath("/colaborador/agenda")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}

/**
 * Remarca esta ocorrência e as próximas pendentes da mesma recorrência.
 *
 * O deslocamento é em DIAS de calendário: mover a aula de terça para quarta
 * empurra toda a série um dia, preservando o espaçamento semanal. O horário
 * novo vale para todas. Conteúdo, observações e status continuam sendo desta
 * ocorrência só — cada aula tem a sua própria história.
 */
async function editarSerieDeAulas(opts: {
  data:          UpdateLessonDirectInput
  atual:         { id: string; status: string; scheduledAt: Date; recurrenceGroupId: string | null }
  teacherName?:  string
  teacherOnsite: boolean
}): Promise<number> {
  const { data, atual, teacherOnsite } = opts

  if (data.status !== "SCHEDULED" && data.status !== "CONFIRMED") {
    throw new Error(
      "Marcar como realizada, faltou ou cancelada vale só para esta aula — troque o alcance para \"Só esta\"."
    )
  }

  const agora     = new Date()
  const deltaDias = daysBetween(formatBR(atual.scheduledAt, "yyyy-MM-dd"), data.date)

  const irmas = await prisma.lesson.findMany({
    where: {
      recurrenceGroupId: atual.recurrenceGroupId!,
      status:            { in: ["SCHEDULED", "CONFIRMED"] },
      // Esta ocorrência sempre entra; as demais, só as que ainda não passaram.
      OR: [{ id: atual.id }, { scheduledAt: { gte: agora } }],
    },
    select: {
      id: true, scheduledAt: true, duration: true, lessonType: true,
      courseId: true, priceOverride: true,
      participants: { select: { studentId: true } },
    },
    orderBy: { scheduledAt: "asc" },
  })

  const alvos = irmas.map((l) => ({
    id:          l.id,
    scheduledAt: parseBrazilDateTime(shiftDay(formatBR(l.scheduledAt, "yyyy-MM-dd"), deltaDias), data.time),
    duration:    data.duration,
  }))

  const conflitos = await findSeriesConflicts({
    teacherId:   data.teacherId,
    teacherName: opts.teacherName,
    needsRoom:   occupiesRoom(data.modality, teacherOnsite),
    slots:       alvos.filter((a) => a.scheduledAt >= agora),
  })
  if (conflitos.length > 0) throw new Error(seriesConflictMessage(conflitos))

  // Mudar a duração da série mexe no pacote de cada aluno tantas vezes quantas
  // forem as ocorrências alteradas.
  const ajustes = await ajustesDePacotePorDuracao(irmas, data.duration)

  await prisma.$transaction([
    // Campos que valem para a série toda
    prisma.lesson.updateMany({
      where: { id: { in: alvos.map((a) => a.id) } },
      data:  {
        teacherId: data.teacherId,
        subjectId: data.subjectId,
        modality:  data.modality,
        duration:  data.duration,
        teacherOnsite,
      },
    }),
    // Cada ocorrência tem a sua data — só o deslocamento é comum
    ...alvos.map((a) =>
      prisma.lesson.update({ where: { id: a.id }, data: { scheduledAt: a.scheduledAt } }),
    ),
    // O que é desta aula e não da série
    prisma.lesson.update({
      where: { id: atual.id },
      data:  {
        status:        data.status,
        topicsCovered: data.topicsCovered || null,
        teacherNotes:  data.teacherNotes  || null,
      },
    }),
    ...ajustes,
  ])

  return alvos.length
}

// ─── Criar Aulão ──────────────────────────────────────────────────────────────

export interface CreateAulaoInput {
  teacherId:        string
  subjectId:        string
  title:            string
  date:             string
  time:             string
  duration?:        number
  modality:         "PRESENCIAL" | "ONLINE"
  capacity?:        number
  isFree:           boolean
  pricePerStudent?: number
  studentIds?:      string[]
  teacherOnsite?:   boolean
  /** `weekdays` (0 = domingo): na semanal, repete em vários dias da semana de uma vez.
   *  `months` (1 = janeiro): só nesses meses, pulando os outros (férias, por exemplo). */
  recurrence?:      { rule: "WEEKLY" | "BIWEEKLY" | "MONTHLY"; endsAt: string; weekdays?: number[]; months?: number[] }
}

export async function createAulaoAction(
  data: CreateAulaoInput,
): Promise<ActionResult<{ id: string | undefined; total: number }>> {
  return comResultado(() => criarAulao(data))
}

async function criarAulao(data: CreateAulaoInput) {
  await requireCollaboratorOrAdmin()

  const duration     = data.duration ?? 90
  const scheduledAt  = parseBrazilDateTime(data.date, data.time)
  const studentIds   = data.studentIds ?? []

  const [teacher, subject] = await Promise.all([
    prisma.teacher.findUnique({ where: { id: data.teacherId }, include: { user: true } }),
    prisma.subject.findUnique({ where: { id: data.subjectId } }),
  ])
  if (!teacher) throw new Error("Professor não encontrado")
  if (!subject) throw new Error("Matéria não encontrada")

  let teacherOnsite: boolean
  if (data.modality === "PRESENCIAL") {
    teacherOnsite = true
  } else if (teacher.teachingMode === "ONLINE_ONLY") {
    teacherOnsite = false
  } else {
    teacherOnsite = data.teacherOnsite ?? false
  }

  const students = studentIds.length > 0
    ? await prisma.student.findMany({ where: { id: { in: studentIds } }, include: { user: true } })
    : []

  // ── Gera datas (recorrência ou data única) ────────────────────────────────
  let dates: Date[]

  if (data.recurrence) {
    const { rule, endsAt, weekdays, months } = data.recurrence
    // Fim do dia: a aula que cai na própria data final entra na série
    const endsAtDate = parseBrazilDateTime(endsAt, "23:59")
    if (rule === "WEEKLY" && weekdays?.length) {
      dates = []
      if (isAfter(endsAtDate, addMonths(scheduledAt, 24))) throw new Error("A repetição pode ter no máximo 2 anos")
      for (let d = scheduledAt; !isAfter(d, endsAtDate); d = addDays(d, 1)) {
        const br = toBrazilDate(d)
        if (weekdays.includes(br.getDay()) && (!months?.length || months.includes(br.getMonth() + 1))) dates.push(d)
      }
      if (dates.length === 0) throw new Error("Nenhum dos dias da semana escolhidos cai nesse período")
    } else {
      dates = [scheduledAt]
      let current = scheduledAt
      for (let i = 0; i < 104; i++) {
        const next = rule === "WEEKLY"    ? addWeeks(current, 1)
                   : rule === "BIWEEKLY" ? addWeeks(current, 2)
                   :                       addMonths(current, 1)
        if (isAfter(next, endsAtDate)) break
        dates.push(next)
        current = next
      }
    }
  } else {
    dates = [scheduledAt]
  }

  // ── Validação da agenda: TODAS as datas da série ─────────────────────────────
  // A série é criada em bloco, então validamos tudo antes — nenhum aulão é
  // criado se alguma ocorrência conflitar. A agenda é carregada de uma vez.
  // O choque com a agenda do professor vale para todas as ocorrências; sala e
  // disponibilidade, só para as futuras (o passado é registro do que ocorreu).
  const needsRoom  = occupiesRoom(data.modality, teacherOnsite)
  const serieClash: { dia: string; motivo: string }[] = []
  const now        = new Date()
  const todas      = dates.map((d) => ({ scheduledAt: d, duration }))
  const futuros    = todas.filter((s) => s.scheduledAt >= now)

  const [teacherAgenda, roomAgenda, roomCount] = await Promise.all([
    loadTeacherAgendaFor(data.teacherId, todas),
    needsRoom ? loadRoomAgendaFor(futuros) : Promise.resolve([]),
    needsRoom ? getRoomCount() : Promise.resolve(0),
  ])

  const availability = (teacher.availability ?? {}) as unknown as Availability

  for (const slot of todas) {
    const dia      = formatBR(slot.scheduledAt, "dd/MM")
    const isFuture = slot.scheduledAt >= now

    const clash = findConflictIn(slot, teacherAgenda)
    if (clash) {
      serieClash.push({ dia, motivo: describeLesson(clash) })
      continue
    }

    if (!isFuture) continue

    if (needsRoom && countOverlapsIn(slot, roomAgenda) >= roomCount) {
      serieClash.push({ dia, motivo: `todas as ${roomCount} sala${roomCount !== 1 ? "s" : ""} estão ocupadas` })
      continue
    }

    const foraDaAgenda = availabilityProblem(slot, availability, teacher.user.name)
    if (foraDaAgenda) serieClash.push({ dia, motivo: foraDaAgenda })
  }

  if (serieClash.length > 0) {
    // Um motivo por vez com os seus dias: numa série longa, o mesmo motivo se
    // repetia em cada data e a mensagem ficava comprida demais para aparecer.
    const porMotivo = new Map<string, string[]>()
    for (const c of serieClash) porMotivo.set(c.motivo, [...(porMotivo.get(c.motivo) ?? []), c.dia])
    const motivos = [...porMotivo].map(([motivo, dias]) =>
      `${motivo} (${dias.slice(0, 4).join(", ")}${dias.length > 4 ? ` e mais ${dias.length - 4}` : ""})`)
    throw new Error(
      `Nenhuma aula foi criada. Conflito em ${serieClash.length} de ${dates.length}: ${motivos.slice(0, 3).join("; ")}` +
      `${motivos.length > 3 ? `; e mais ${motivos.length - 3} conflitos` : ""}.`
    )
  }

  const baseLessonId = await prisma.$transaction(async (tx) => {
    let recurrenceGroupId: string | undefined
    let firstLessonId: string | undefined

    if (data.recurrence) {
      const group = await tx.recurrenceGroup.create({
        data: {
          rule:     data.recurrence.rule,
          startsAt: dates[0],
          endsAt:   parseBrazilDateTime(data.recurrence.endsAt, "23:59"),
        },
      })
      recurrenceGroupId = group.id
    }

    const dadosDaAula = (date: Date) => ({
      teacherId:         data.teacherId,
      subjectId:         data.subjectId,
      scheduledAt:       date,
      duration,
      modality:          data.modality,
      status:            date < new Date() ? "COMPLETED" as const : "SCHEDULED" as const,
      lessonType:        "AULAO" as const,
      title:             data.title,
      capacity:          data.capacity ?? null,
      teacherOnsite,
      priceOverride:     data.isFree ? 0 : (data.pricePerStudent ?? 0),
      recurrenceGroupId: recurrenceGroupId ?? null,
    })

    // Sem alunos vinculados, a série vai numa inserção só: um ano de aulas duas
    // vezes por semana não caberia no tempo da transação, uma a uma.
    if (students.length === 0) {
      const primeira = await tx.lesson.create({ data: dadosDaAula(dates[0]) })
      if (dates.length > 1) await tx.lesson.createMany({ data: dates.slice(1).map(dadosDaAula) })
      return primeira.id
    }

    for (const date of dates) {
      const scheduledAtFmt = format(date, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })

      const created = await tx.lesson.create({
        data: {
          ...dadosDaAula(date),
          participants:      studentIds.length > 0
            ? { create: students.map((s) => ({ studentId: s.id })) }
            : undefined,
        },
      })
      firstLessonId ??= created.id

      if (!data.isFree && students.length > 0) {
        for (const student of students) {
          await tx.payment.create({
            data: {
              studentId:   student.id,
              amount:      data.pricePerStudent!,
              dueDate:     date,
              description: `Aulão – ${subject.name} – ${data.title} (${scheduledAtFmt})`,
              status:      "PENDING",
            },
          })
        }
      }
    }

    return firstLessonId
  })

  revalidatePath("/colaborador/agenda")
  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
  revalidatePath("/colaborador/auloes")

  return { id: baseLessonId, total: dates.length }
}

// ─── Aprovar em lote ─────────────────────────────────────────────────────────

export async function bulkApproveRequestsAction(ids: string[]) {
  await requireCollaboratorOrAdmin()
  const results = { approved: 0, failed: [] as { id: string; reason: string }[] }
  for (const id of ids) {
    try {
      // Usa a implementação: os motivos voltam como DADO (`failed`), então o
      // texto sobrevive à produção sem precisar do invólucro de resultado.
      await aprovarSolicitacao(id)
      results.approved++
    } catch (e) {
      results.failed.push({ id, reason: mensagemDeErro(e, "Não foi possível aprovar") })
    }
  }
  return results
}

// ─── Rejeitar em lote ─────────────────────────────────────────────────────────

export async function bulkRejectRequestsAction(ids: string[]) {
  const session = await requireCollaboratorOrAdmin()

  const requests = await prisma.lessonRequest.findMany({
    where:   { id: { in: ids }, status: "PENDING" },
    include: { student: { include: { user: true, guardian: { include: { user: true } } } }, subject: true },
  })

  await prisma.lessonRequest.updateMany({
    where: { id: { in: ids } },
    data:  { status: "REJECTED", approvedBy: session.user.id },
  })

  await Promise.allSettled(
    requests.map(async (request) => {
      const recipientId    = request.student.userId ?? request.student.guardian?.userId
      const recipientEmail = request.student.user?.email ?? request.student.guardian?.user?.email ?? undefined
      const recipientPhone = request.student.user?.phone ?? request.student.guardian?.user?.phone ?? undefined
      if (!recipientId) return
      await notify({
        userId:  recipientId,
        type:    "LESSON_CANCELLED",
        title:   "Solicitação de aula recusada",
        message: `Sua solicitação de aula de ${request.subject?.name ?? "–"} não pôde ser aprovada.`,
        email:   recipientEmail,
        phone:   recipientPhone,
      })
    })
  )

  revalidatePath("/colaborador/agendamentos")
  revalidatePath("/colaborador/dashboard")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}

// ─── Reagendar e aprovar ──────────────────────────────────────────────────────

export async function rescheduleAndApproveRequestAction(
  requestId:      string,
  newDate:        string,
  newTime:        string,
  modality?:      "PRESENCIAL" | "ONLINE",
  teacherOnsite?: boolean,
): Promise<ActionResult> {
  return comResultado(async () => {
    await requireCollaboratorOrAdmin()

    await prisma.lessonRequest.update({
      where: { id: requestId },
      data:  { preferredAt: parseBrazilDateTime(newDate, newTime) },
    })

    await aprovarSolicitacao(requestId, modality, teacherOnsite)
    return undefined
  })
}

// ─── Criar Compromisso do Professor ──────────────────────────────────────────

export interface CommitmentInput {
  teacherId: string
  title:     string
  date:      string
  time:      string
  duration?: number
  /**
   * Ocupa o expediente inteiro do dia (ver configurações de funcionamento).
   * Quando ligado, horário e duração digitados são ignorados — é o "período
   * todo" de quem vai passar o dia fora e não quer calcular minutos.
   */
  allDay?:   boolean
  /**
   * false = anotação: aparece na agenda do professor mas não segura o horário.
   * Serve para o recado que não é compromisso ("confirmar material com a mãe").
   */
  blocks?:   boolean
}

export async function createTeacherCommitmentAction(data: CommitmentInput): Promise<ActionResult> {
  return comResultado(async () => { await criarCompromisso(data); return undefined })
}

async function criarCompromisso(data: CommitmentInput) {
  await requireCollaboratorOrAdmin()

  const blocks = data.blocks ?? true

  // "Período todo" recorta o expediente configurado da escola: começa na
  // abertura e termina no fechamento daquele dia.
  let scheduledAt: Date
  let duration:    number
  if (data.allDay) {
    const cfg = await getOperationalConfig()
    const hhmm = (min: number) =>
      `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`
    scheduledAt = parseBrazilDateTime(data.date, hhmm(cfg.startMin))
    duration    = Math.max(60, cfg.endMin - cfg.startMin)
  } else {
    scheduledAt = parseBrazilDateTime(data.date, data.time)
    duration    = data.duration ?? 60
  }

  const teacher = await prisma.teacher.findUnique({
    where:  { id: data.teacherId },
    select: { user: { select: { name: true } } },
  })
  if (!teacher) throw new Error("Professor não encontrado")

  // Anotação não disputa horário: pode conviver com as aulas do dia.
  if (blocks) {
    await assertTeacherFree({ scheduledAt, duration, teacherId: data.teacherId }, teacher.user.name)
  }

  await prisma.lesson.create({
    data: {
      teacherId:  data.teacherId,
      subjectId:  null,
      scheduledAt,
      duration,
      modality:   "PRESENCIAL",
      // Compromisso nasce CONFIRMED de propósito: é um bloqueio interno da agenda
      // do professor, sem aluno nem responsável para confirmar. Se ficasse
      // SCHEDULED, apareceria eternamente como "aguardando confirmação".
      status:       "CONFIRMED",
      lessonType:   "COMPROMISSO",
      title:        data.title,
      blocksAgenda: blocks,
      // Anotação nunca ocupa sala, nem quando presencial.
      teacherOnsite: blocks,
    },
  })

  revalidatePath("/colaborador/agenda")
  revalidatePath("/admin/agenda")
  revalidatePath("/professor/agenda")
}
