import { participantesDoSlot } from "@/lib/lesson-slot"
import { prisma }        from "@/lib/prisma"
import { saldoDisponivel } from "@/lib/packages"
import { AgendaGrid }    from "@/app/(colaborador)/colaborador/agenda/agenda-grid"
import type { TeacherCol, LessonSlot, AvailSlot, StudentOption } from "@/app/(colaborador)/colaborador/agenda/agenda-grid"
import { getRoomCount }  from "@/lib/config"
import { getNotificationStatus } from "@/lib/notifications/status"
import { NotificationConfigWarning } from "@/components/shared/notification-config-warning"
import type { Availability } from "@/lib/availability"
import { format, startOfDay, endOfDay, parseISO, isValid, getDay } from "date-fns"
import { formatBR, toBrazilDate, nowBrazil } from "@/lib/datetime"

interface AgendaPageProps {
  searchParams: Promise<{ date?: string }>
}

function parseAvailSlots(availability: unknown, dow: number): AvailSlot[] {
  if (!availability || typeof availability !== "object") return []
  const avail = availability as Availability
  const daySlots = avail[String(dow)] ?? []
  return daySlots.map(s => {
    const [sh, sm] = s.start.split(":").map(Number)
    const [eh, em] = s.end.split(":").map(Number)
    return { start: sh * 60 + sm, end: eh * 60 + em }
  })
}

export default async function AdminAgendaPage({ searchParams }: AgendaPageProps) {
  const { date: rawDate } = await searchParams

  const parsed   = rawDate ? parseISO(rawDate) : nowBrazil()
  const dateObj  = isValid(parsed) ? parsed : nowBrazil()
  const dateStr  = format(dateObj, "yyyy-MM-dd")
  const dayStart = startOfDay(dateObj)
  const dayEnd   = endOfDay(dateObj)
  const dow      = getDay(dateObj)

  const [teachers, lessons, roomCount, studentsRaw] = await Promise.all([
    prisma.teacher.findMany({
      where:   { user: { active: true } },
      include: {
        user:     true,
        subjects: { include: { subject: true } },
      },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.lesson.findMany({
      where:   { scheduledAt: { gte: dayStart, lte: dayEnd } },
      include: {
        participants: {
          include: {
            student: {
              include: {
                user:     true,
                guardian: { include: { user: true } },
              },
            },
          },
        },
        teacher: { include: { user: true } },
        subject: true,
      },
      orderBy: { scheduledAt: "asc" },
    }),
    getRoomCount(),
    // Mesma regra de "aluno ativo" das listas de alunos: quem não tem login
    // próprio (entra pelo responsável) também é ativo. Antes só entravam alunos
    // com login, e a lista dos diálogos de aula/grupo ficava incompleta.
    prisma.student.findMany({
      where: { OR: [{ userId: null }, { user: { active: true } }] },
      include: {
        // Todos os ativos: o saldo é a soma (ver saldoDisponivel)
        packages: { where: { status: "ACTIVE" } },
        guardian: { select: { user: { select: { name: true } } } },
      },
      orderBy: { name: "asc" },
    }),
  ])

  const teacherCols: TeacherCol[] = teachers.map(t => ({
    id:              t.id,
    name:            t.user.name,
    teachingMode:    t.teachingMode as "ONLINE_ONLY" | "PRESENCIAL" | "HYBRID",
    slots:           parseAvailSlots(t.availability, dow),
    rawAvailability: (t.availability ?? {}) as Record<string, { start: string; end: string }[]>,
    subjects:        t.subjects.map(ts => ({ id: ts.subject.id, name: ts.subject.name })),
  }))

  const lessonSlots: LessonSlot[] = lessons.map(l => {
    const d       = l.scheduledAt
    const br      = toBrazilDate(d)
    const min     = br.getHours() * 60 + br.getMinutes()
    const first   = l.participants[0]
    // Mesmo mapeamento da agenda do colaborador: aulão e compromisso não têm
    // aluno "padrão" e precisam do tipo certo (a impressão separa os aulões).
    const lessonType = l.lessonType as LessonSlot["lessonType"]
    const isSpecial  = lessonType === "AULAO" || lessonType === "COMPROMISSO"
    const isGroup = l.participants.length > 1 || lessonType === "GROUP"
    return {
      id:            l.id,
      teacherId:     l.teacherId,
      studentId:     first?.studentId ?? "",
      startMin:      min,
      duration:      l.duration ?? 60,
      status:        l.status as LessonSlot["status"],
      modality:      l.modality as LessonSlot["modality"],
      teacherOnsite: l.teacherOnsite,
      time:          formatBR(d, "HH:mm"),
      studentName:   first?.student.name ?? (isSpecial ? "" : "Aluno"),
      subjectName:   l.subject?.name ?? "–",
      guardianName:  first?.student.guardian?.user.name ?? null,
      guardianId:    first?.student.guardian?.id ?? null,
      isGroupLesson: isGroup,
      groupSize:     isGroup ? l.participants.length : null,
      groupMates:    l.participants.slice(1).map(p => p.student.name ?? "Aluno"),
      participantes: participantesDoSlot(l.participants),
      packageStatus: "pago" as const,
      lessonType,
      blocksAgenda:  l.blocksAgenda,
      title:         l.title ?? null,
      capacity:      l.capacity ?? null,
    }
  })

  const students: StudentOption[] = studentsRaw.map(s => ({
    id:               s.id,
    name:             s.name ?? "Aluno",
    remainingLessons: saldoDisponivel(s.packages),
    guardianName:     s.guardian?.user.name ?? null,
  }))

  const notificationStatus = getNotificationStatus()

  return (
    <div className="space-y-4">
      <NotificationConfigWarning status={notificationStatus} />
      <AgendaGrid
        date={dateStr}
        teachers={teacherCols}
        lessons={lessonSlots}
        roomCount={roomCount}
        students={students}
        allStudents={students.map(s => ({ id: s.id, name: s.name, guardianName: s.guardianName }))}
        notificationStatus={notificationStatus}
      />
    </div>
  )
}
