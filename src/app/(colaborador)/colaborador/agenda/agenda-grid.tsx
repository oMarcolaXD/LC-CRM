"use client"

import { confirmarFeriado } from "@/lib/feriados"
import { NotaFeriado, SeloFeriado } from "@/components/shared/feriado"
import type { ParticipanteSlot } from "@/lib/lesson-slot"
import { useState, useTransition, useEffect, useRef } from "react"
import { usePathname } from "next/navigation"
import Link from "next/link"
import {
  addDays, addMonths, format, isToday, parseISO, getDay,
  startOfWeek, endOfWeek, startOfMonth, endOfMonth,
  eachDayOfInterval, isSameMonth,
} from "date-fns"
import { ptBR }                    from "date-fns/locale"
import {
  ChevronLeft, ChevronRight, CalendarDays, CalendarRange, LayoutGrid, CalendarPlus,
  CheckCircle2, XCircle, UserX, MessageCircle, BellRing,
  Loader2, Wifi, MapPin, Clock, Plus, Building2, Home, AlertCircle, Users,
  CreditCard, User, GraduationCap, StickyNote, Printer, ArrowRight, type LucideIcon,
} from "lucide-react"
import { Button }                  from "@/components/ui/button"
import {
  updateLessonStatusAction,
  createLessonDirectAction,
  approveRequestAction,
  rejectRequestAction,
  moverAulaAction,
  mudarDuracaoAction,
} from "@/lib/actions/lesson-request"
import {
  confirmLessonAction,
  sendConfirmationToGuardianAction,
  sendConfirmationToTeacherAction,
} from "@/lib/actions/colaborador"
import { toast }                   from "sonner"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import { CreateGroupLessonDialog }  from "@/components/shared/create-group-lesson-dialog"
import { CreateDuoLessonDialog }     from "@/components/shared/create-duo-lesson-dialog"
import { aulaCursinho }             from "@/lib/constants/student-tags"
import { CreateAulaoDialog }        from "@/components/shared/create-aulao-dialog"
import type { AulaoCreatedPayload } from "@/components/shared/create-aulao-dialog"
import { CreateCommitmentDialog }   from "@/components/shared/create-commitment-dialog"
import { ExportAgendaDialog }       from "@/components/shared/export-agenda-dialog"
import { NotificationConfigWarning } from "@/components/shared/notification-config-warning"
import type { NotificationStatus }  from "@/lib/notifications/status"
import { parseBrazilDateTime }      from "@/lib/datetime"
import { mensagemDeErro } from "@/lib/error-message"
import { ouFalhe } from "@/lib/action-result"
import { somaAulas, aulasDe, fmtAulas, labelAulas } from "@/lib/lessons"
import { SearchSelect } from "@/components/shared/search-list"

// ─── Constantes de layout ────────────────────────────────────────────────────

const HOUR_H = 52   // altura de 1h na grade (era 72): mais horas visíveis na tela
const COL_W  = 140   // largura mínima da coluna do professor (era 160): mais professores por tela
const TIME_W = 52
const START  = 7
const END    = 21
const TOTAL  = END - START

const px = (min: number) => (min / 60) * HOUR_H

// ─── Tipos ───────────────────────────────────────────────────────────────────

export type ViewMode = "day" | "week" | "month"

const DOW_LABELS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]
type LessonStatus = "SCHEDULED" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "MISSED"

const STATUS_STYLE: Record<LessonStatus, { bg: string; text: string; border: string }> = {
  SCHEDULED: { bg: "bg-amber-400",  text: "text-amber-900", border: "border-amber-500/80" },
  CONFIRMED: { bg: "bg-[#219EBC]",  text: "text-white",     border: "border-[#1a7e96]"   },
  COMPLETED: { bg: "bg-slate-400",  text: "text-white",     border: "border-slate-500"   },
  CANCELLED: { bg: "bg-rose-400",   text: "text-white",     border: "border-rose-500"    },
  MISSED:    { bg: "bg-orange-400", text: "text-white",     border: "border-orange-500"  },
}

const STATUS_LABEL: Record<LessonStatus, string> = {
  SCHEDULED: "Agendada",
  CONFIRMED: "Confirmada",
  COMPLETED: "Realizada",
  CANCELLED: "Cancelada",
  MISSED:    "Faltou",
}

export interface AvailSlot    { start: number; end: number }
export interface StudentOption { id: string; name: string; remainingLessons: number; guardianName?: string | null }
export interface SubjectOption { id: string; name: string }

export interface TeacherCol {
  id:              string
  name:            string
  teachingMode:    "ONLINE_ONLY" | "PRESENCIAL" | "HYBRID"
  slots:           AvailSlot[]
  rawAvailability: Record<string, { start: string; end: string }[]>
  subjects?:       SubjectOption[]
}

export interface LessonSlot {
  id:            string
  teacherId:     string
  studentId:     string
  startMin:      number
  duration:      number
  status:        LessonStatus
  modality:      "PRESENCIAL" | "ONLINE"
  teacherOnsite: boolean
  time:          string
  studentName:   string
  subjectName:   string
  guardianName:  string | null
  /** Responsável do aluno: junta irmãos na mesma mensagem de confirmação. */
  guardianId?:   string | null
  isGroupLesson: boolean
  groupSize:     number | null
  groupMates:    string[]
  /** Todos os alunos da aula (o primeiro também está em studentId/studentName). */
  participantes?: ParticipanteSlot[]
  packageStatus: "pago" | "pendente" | "atrasado"
  lessonType:    "INDIVIDUAL" | "GROUP" | "AULAO" | "COMPROMISSO"
  /** false = anotação: aparece na agenda, mas o horário segue livre. */
  blocksAgenda:  boolean
  title:         string | null
  capacity:      number | null
}

export interface WeekLessonSlot extends LessonSlot {
  date: string // "yyyy-MM-dd"
}

export interface AulaoCard {
  id:                string
  lessonType:        "AULAO" | "GROUP"
  title:             string | null
  teacherName:       string
  teacherId:         string
  subjectName:       string
  time:              string
  endTime:           string
  enrolled:          number
  capacity:          number | null
  status:            string
  modality:          "PRESENCIAL" | "ONLINE"
  recurrenceGroupId: string | null
}

export interface PendingRequestSlot {
  id:          string
  teacherId:   string
  startMin:    number
  time:        string
  date:        string  // "yyyy-MM-dd"
  studentName: string
  subjectName: string
  modality:    "PRESENCIAL" | "ONLINE"
  teacherMode: "ONLINE_ONLY" | "PRESENCIAL" | "HYBRID"
  notes:       string | null
}

/** Minutos em "N aula(s)" — 1 aula = 60 min, como no perfil do aluno. */

/** "14:00" + 90 min → "15:30" (aritmética de relógio, sem fuso envolvido). */
function somaHora(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number)
  const total  = h * 60 + m + minutes
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
}

// ─── Modal: detalhes de aula (visão 360) ─────────────────────────────────────

function LessonDetailModal({
  lesson,
  teacherName,
  onClose,
  notificationStatus,
}: {
  lesson:      LessonSlot
  teacherName: string
  onClose:     () => void
  notificationStatus: NotificationStatus
}) {
  const [completing,      setCompleting]      = useState(false)
  const [teacherNotes,    setTeacherNotes]    = useState("")
  const [sendingGuardian, setSendingGuardian] = useState(false)
  const [sendingTeacher,  setSendingTeacher]  = useState(false)
  const [confirming,      setConfirming]      = useState(false)
  const [pending, start] = useTransition()
  const pathname = usePathname()
  const isAdmin  = pathname.startsWith("/admin")
  const teacherHref  = isAdmin
    ? `/admin/professores/${lesson.teacherId}`
    : `/colaborador/professores/${lesson.teacherId}`
  const studentHref  = `/colaborador/alunos/${lesson.studentId}`

  const canAct = lesson.status === "SCHEDULED" || lesson.status === "CONFIRMED"
  const { bg, text } = STATUS_STYLE[lesson.status]

  const act = (next: "COMPLETED" | "CANCELLED" | "MISSED") =>
    start(async () => {
      try {
        await updateLessonStatusAction(
          lesson.id, next,
          undefined,
          next === "COMPLETED" ? teacherNotes  : undefined,
        )
        toast.success(
          next === "COMPLETED" ? "Aula concluída" :
          next === "CANCELLED" ? "Aula cancelada" : "Falta registrada"
        )
        onClose()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Erro"))
      }
    })

  const confirmLesson = async () => {
    setConfirming(true)
    try {
      const { professor, responsaveis } = ouFalhe(await confirmLessonAction(lesson.id))
      // A aula é confirmada de todo jeito; o aviso é sobre quem não recebeu.
      const falhas = [
        responsaveis.problema ? `responsável: ${responsaveis.problema}` : null,
        professor.problema    ? `professor: ${professor.problema}`      : null,
      ].filter(Boolean)

      if (falhas.length > 0) toast.warning(`Aula confirmada, mas ${falhas.join(" · ")}`)
      else toast.success("Aula confirmada — professor e responsável notificados")
      onClose()
    } catch (e) {
      toast.error(mensagemDeErro(e, "Erro ao confirmar a aula"))
    } finally {
      setConfirming(false)
    }
  }

  const sendToGuardian = async () => {
    setSendingGuardian(true)
    try {
      const r = await sendConfirmationToGuardianAction(lesson.id)
      if (r.problema) toast.warning(r.problema)
      else toast.success(`Enviado ao responsável por ${r.canais.join(" e ")}`)
    } catch (e) {
      toast.error(mensagemDeErro(e, "Erro"))
    } finally {
      setSendingGuardian(false)
    }
  }

  const sendToTeacher = async () => {
    setSendingTeacher(true)
    try {
      const r = await sendConfirmationToTeacherAction(lesson.id)
      if (r.problema) toast.warning(r.problema)
      else toast.success(`Enviado ao professor por ${r.canais.join(" e ")}`)
    } catch (e) {
      toast.error(mensagemDeErro(e, "Erro"))
    } finally {
      setSendingTeacher(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2 flex-wrap">
            <DialogTitle>Detalhes da Aula</DialogTitle>
            <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${bg} ${text}`}>
              {STATUS_LABEL[lesson.status]}
            </span>
            {lesson.isGroupLesson && (
              <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-primary/10 text-primary flex items-center gap-1">
                <Users className="w-3 h-3" />
                Grupo · {lesson.groupSize ?? lesson.groupMates.length + 1} alunos
              </span>
            )}
          </div>
        </DialogHeader>

        <div className="space-y-4">

          {/* ── Informações da aula ──────────────────────────── */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg bg-muted/30 px-4 py-3">
            <div>
              {lesson.lessonType === "AULAO" ? (
                <>
                  <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Aulão</p>
                  <p className="font-semibold text-[13px] leading-snug">{lesson.title ?? lesson.subjectName}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    <Users className="inline w-3 h-3 mr-0.5" />
                    {lesson.groupSize ?? 0}{lesson.capacity ? `/${lesson.capacity}` : ""} inscrito{(lesson.groupSize ?? 0) === 1 ? "" : "s"}
                  </p>
                </>
              ) : lesson.lessonType === "COMPROMISSO" ? (
                <>
                  <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">
                    {lesson.blocksAgenda ? "Compromisso" : "Anotação"}
                  </p>
                  <p className="font-semibold text-[13px] leading-snug">{lesson.title ?? "Compromisso"}</p>
                  {!lesson.blocksAgenda && (
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Não bloqueia o horário — dá para agendar aula neste intervalo.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Aluno</p>
                  <p className="font-semibold text-[13px] leading-snug">{lesson.studentName}</p>
                  {lesson.guardianName && (
                    <p className="text-xs text-muted-foreground mt-0.5">↳ {lesson.guardianName}</p>
                  )}
                </>
              )}
            </div>
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Matéria</p>
              <p className="font-semibold text-[13px] leading-snug">{lesson.subjectName}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Professor</p>
              <p className="font-semibold text-[13px] leading-snug">{teacherName}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Horário</p>
              <p className="font-semibold text-[13px] leading-snug flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                {lesson.time} · {lesson.duration}min
              </p>
            </div>
            {lesson.isGroupLesson && lesson.groupMates.length > 0 && (
              <div className="col-span-2">
                <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Colegas de turma</p>
                <div className="flex flex-wrap gap-1">
                  {lesson.groupMates.map(name => (
                    <span key={name} className="text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium flex items-center gap-1">
                      <Users className="w-3 h-3" />{name}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="col-span-2">
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Modalidade</p>
              {lesson.modality === "ONLINE" ? (
                <div>
                  <p className="font-semibold text-[13px] flex items-center gap-1.5">
                    <Wifi className="w-3.5 h-3.5 shrink-0" /> Online
                  </p>
                  <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                    {lesson.teacherOnsite
                      ? <><Building2 className="w-3 h-3 text-amber-500" /> Professor na sede</>
                      : <><Home className="w-3 h-3 text-blue-400" /> Professor em casa</>
                    }
                  </p>
                </div>
              ) : (
                <p className="font-semibold text-[13px] flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 shrink-0" /> Presencial
                </p>
              )}
            </div>
          </div>

          {/* ── Links rápidos ────────────────────────────────── */}
          {lesson.lessonType !== "COMPROMISSO" && (
            <div className="flex gap-2">
              <Link
                href={studentHref}
                onClick={onClose}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-border bg-muted/30 hover:bg-muted/60 transition-colors py-2 text-xs font-medium text-foreground"
              >
                <GraduationCap className="w-3.5 h-3.5 text-primary" />
                Ver aluno
              </Link>
              <Link
                href={teacherHref}
                onClick={onClose}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-border bg-muted/30 hover:bg-muted/60 transition-colors py-2 text-xs font-medium text-foreground"
              >
                <User className="w-3.5 h-3.5 text-primary" />
                Ver professor
              </Link>
            </div>
          )}

          {/* ── Confirmações ─────────────────────────────────── */}
          <div>
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-2">
              Confirmações via WhatsApp
            </p>
            {notificationStatus.aviso && (
              <div className="mb-2">
                <NotificationConfigWarning status={notificationStatus} variant="inline" />
              </div>
            )}
            <div className="rounded-lg border border-border overflow-hidden divide-y divide-border">
              <div className="flex items-center justify-between px-3 py-2.5 gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-tight">Responsável / Aluno</p>
                  {lesson.guardianName && (
                    <p className="text-xs text-muted-foreground truncate">{lesson.guardianName}</p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 shrink-0 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                  onClick={sendToGuardian}
                  disabled={sendingGuardian}
                >
                  {sendingGuardian
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <MessageCircle className="w-3.5 h-3.5" />
                  }
                  Enviar
                </Button>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5 gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-tight">Professor</p>
                  <p className="text-xs text-muted-foreground truncate">{teacherName}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 shrink-0 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                  onClick={sendToTeacher}
                  disabled={sendingTeacher}
                >
                  {sendingTeacher
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <MessageCircle className="w-3.5 h-3.5" />
                  }
                  Enviar
                </Button>
              </div>
            </div>
          </div>

          {/* ── Ações de status ──────────────────────────────── */}
          {canAct && (
            <>
              <hr className="border-border" />
              {completing ? (
                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">Notas do professor</label>
                    <textarea
                      value={teacherNotes}
                      onChange={e => setTeacherNotes(e.target.value)}
                      placeholder="Observações internas..."
                      className="mt-1.5 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
                      rows={2}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setCompleting(false)} disabled={pending}>
                      Voltar
                    </Button>
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() => act("COMPLETED")}
                      disabled={pending}
                    >
                      {pending
                        ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                        : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                      }
                      Salvar e concluir
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {/* Única porta para CONFIRMED — avisa professor e responsável */}
                  {lesson.status === "SCHEDULED" && (
                    <Button
                      size="sm"
                      className="bg-[#219EBC] hover:bg-[#1a7e96] text-white"
                      onClick={confirmLesson}
                      disabled={pending || confirming}
                    >
                      {confirming
                        ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                        : <BellRing className="w-3.5 h-3.5 mr-1" />
                      }
                      Confirmar e avisar
                    </Button>
                  )}
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    onClick={() => setCompleting(true)}
                    disabled={pending}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                    Concluída
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => act("CANCELLED")} disabled={pending}>
                    {pending
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                      : <XCircle className="w-3.5 h-3.5 mr-1" />
                    }
                    Cancelar
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => act("MISSED")} disabled={pending}>
                    {pending
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                      : <UserX className="w-3.5 h-3.5 mr-1" />
                    }
                    Faltou
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Modal: agendar aula rápida ───────────────────────────────────────────────

function QuickScheduleModal({
  schedule,
  date,
  students,
  teachers,
  onClose,
}: {
  schedule: { teacherId: string; teacherName: string; time: string }
  date:     string
  students: StudentOption[]
  teachers: TeacherCol[]
  onClose:  () => void
}) {
  const teacher      = teachers.find(t => t.id === schedule.teacherId)
  const scheduledAt  = parseBrazilDateTime(date, schedule.time)
  const isHistorical = scheduledAt < new Date()

  const isOnlineOnly = teacher?.teachingMode === "ONLINE_ONLY"

  const [studentId,    setStudentId]    = useState("")
  const [subjectId,    setSubjectId]    = useState("")
  const [modality,     setModality]     = useState<"PRESENCIAL" | "ONLINE">(isOnlineOnly ? "ONLINE" : "PRESENCIAL")
  const [duration,     setDuration]     = useState(60)
  const [teacherOnsite, setTeacherOnsite] = useState(false)
  const [alreadyAgreed, setAlreadyAgreed] = useState(false)
  const [pending, start] = useTransition()

  const showLocationToggle = modality === "ONLINE" && !isOnlineOnly

  const submit = () =>
    start(async () => {
      if (!studentId || !subjectId) {
        toast.error("Preencha todos os campos obrigatórios")
        return
      }
      if (!confirmarFeriado(date)) return
      try {
        ouFalhe(await createLessonDirectAction({
          teacherId: schedule.teacherId,
          studentId,
          subjectId,
          date,
          time: schedule.time,
          modality,
          duration,
          teacherOnsite: modality === "ONLINE" ? teacherOnsite : undefined,
          alreadyAgreed: isHistorical ? undefined : alreadyAgreed,
        }))
        toast.success(
          isHistorical    ? "Histórico importado" :
          alreadyAgreed   ? "Aula confirmada — professor avisado" :
                            "Aula agendada com sucesso"
        )
        onClose()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Erro ao agendar"))
      }
    })

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isHistorical
              ? <Clock className="w-4 h-4 text-amber-500" />
              : <Plus className="w-4 h-4 text-primary" />
            }
            {isHistorical ? "Importar Histórico" : "Agendar Aula"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {isHistorical && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 dark:bg-amber-950/30 dark:border-amber-800 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Data no passado — será registrada como <strong>importação de histórico</strong> com status <strong>Realizada</strong>. Sem notificações.
              </span>
            </div>
          )}
          <div className="rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide mb-1">Professor · Horário</p>
            <p className="font-semibold">{schedule.teacherName}</p>
            <p className="text-muted-foreground text-xs">
              {schedule.time} · {format(parseISO(date), "dd/MM/yyyy")}
            </p>
            <NotaFeriado dias={date} />
          </div>

          <div>
            <label className="text-xs font-medium">
              Aluno <span className="text-destructive">*</span>
            </label>
            <div className="mt-1">
              <SearchSelect
                value={studentId}
                onChange={setStudentId}
                items={students.map(s => ({
                  id:       s.id,
                  label:    s.name,
                  hint:     [
                    s.guardianName ? `Resp: ${s.guardianName}` : null,
                    `${s.remainingLessons} aula${s.remainingLessons !== 1 ? "s" : ""} restante${s.remainingLessons !== 1 ? "s" : ""}`,
                  ].filter(Boolean).join(" · "),
                }))}
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium">
              Matéria <span className="text-destructive">*</span>
            </label>
            <select
              value={subjectId}
              onChange={e => setSubjectId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              disabled={!teacher?.subjects?.length}
            >
              <option value="">Selecionar matéria...</option>
              {(teacher?.subjects ?? []).map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          {/* Quantas aulas do pacote esta sessão consome — dava para escolher só
              pelo perfil do aluno, e a agenda criava sempre 1 aula de 60 min. */}
          <div>
            <label className="text-xs font-medium">Duração</label>
            <select
              value={duration}
              onChange={e => setDuration(parseInt(e.target.value, 10))}
              className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary/30 transition-colors ${
                duration === 30
                  ? "bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-900"
                  : duration > 60
                  ? "bg-blue-100 text-blue-700 border-blue-300 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-900"
                  : "bg-background text-foreground border-input"
              }`}
            >
              {[30, 60, 90, 120, 150, 180, 210, 240].map(min => (
                <option key={min} value={min} className="bg-background text-foreground">
                  {labelAulas(aulasDe(min))} ({min} min)
                </option>
              ))}
            </select>
            {duration !== 60 && (
              <p className="text-[10px] text-muted-foreground mt-1">
                Desconta {labelAulas(aulasDe(duration))} do pacote e ocupa a agenda até {somaHora(schedule.time, duration)}.
              </p>
            )}
          </div>

          <div>
            <label className="text-xs font-medium">Modalidade</label>
            {isOnlineOnly ? (
              <div className="mt-1 flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-700">
                <Wifi className="w-3.5 h-3.5" /> Online (professor só atende remotamente)
              </div>
            ) : (
              <div className="mt-1 flex rounded-lg border border-input overflow-hidden">
                <button
                  type="button"
                  onClick={() => setModality("PRESENCIAL")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    modality === "PRESENCIAL"
                      ? "bg-primary text-white"
                      : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Presencial
                </button>
                <button
                  type="button"
                  onClick={() => setModality("ONLINE")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    modality === "ONLINE"
                      ? "bg-primary text-white"
                      : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}
                >
                  <Wifi className="w-3.5 h-3.5" />
                  Online
                </button>
              </div>
            )}
          </div>

          {/* Localização do professor — apenas para online com professor não-ONLINE_ONLY */}
          {showLocationToggle && (
            <div>
              <label className="text-xs font-medium">Local do professor</label>
              <div className="mt-1 flex rounded-lg border border-input overflow-hidden">
                <button
                  type="button"
                  onClick={() => setTeacherOnsite(false)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    !teacherOnsite
                      ? "bg-muted text-foreground font-medium"
                      : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}
                >
                  <Home className="w-3.5 h-3.5" />
                  Em casa
                </button>
                <button
                  type="button"
                  onClick={() => setTeacherOnsite(true)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    teacherOnsite
                      ? "bg-amber-100 text-amber-800 font-medium"
                      : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  Na sede
                </button>
              </div>
              {teacherOnsite && (
                <p className="text-[10px] text-muted-foreground mt-1">Ocupará uma sala na sede.</p>
              )}
            </div>
          )}

          {/* Já acertado com o responsável — típico de quem pediu pelo WhatsApp */}
          {!isHistorical && (
            <label className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5 cursor-pointer hover:bg-muted/50 transition-colors">
              <input
                type="checkbox"
                checked={alreadyAgreed}
                onChange={e => setAlreadyAgreed(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#219EBC]"
              />
              <span className="text-xs leading-snug">
                <span className="font-medium">Já combinei com o responsável</span>
                <span className="block text-[11px] text-muted-foreground mt-0.5">
                  Entra como <strong>Confirmada</strong>; avisa só o professor.
                </span>
              </span>
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancelar</Button>
          <Button onClick={submit} disabled={pending || !studentId || !subjectId}>
            {pending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
            {isHistorical ? "Importar" : alreadyAgreed ? "Agendar e confirmar" : "Agendar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Seletor de tipo ao clicar num horário vazio ─────────────────────────────

type SlotType = "individual" | "dupla" | "grupo" | "aulao"

function SlotTypeChooser({
  slot,
  date,
  onPick,
  onClose,
}: {
  slot:    { teacherId: string; teacherName: string; time: string }
  date:    string
  onPick:  (type: SlotType) => void
  onClose: () => void
}) {
  const options: { type: SlotType; label: string; desc: string; tip: string; icon: LucideIcon; color: string }[] = [
    { type: "individual", label: "Individual",     desc: "1 aluno · desconta do pacote",    tip: "Uma aula para 1 aluno. Desconta 1 aula do pacote dele.",                              icon: User,          color: "text-primary" },
    { type: "dupla",      label: "Grupo (pacote)", desc: "2–4 alunos · desconta do pacote", tip: "2 a 4 alunos juntos. Desconta 1 aula do pacote de CADA aluno (sem cobrança avulsa).", icon: Users,         color: "text-primary" },
    { type: "grupo",      label: "Grupo (avulso)", desc: "2–4 alunos · cobrança avulsa",    tip: "2 a 4 alunos juntos, mas NÃO usa o pacote. Você define um valor por aluno e gera uma cobrança avulsa.", icon: Users,         color: "text-violet-600" },
    { type: "aulao",      label: "Aulão",          desc: "turma · aula extra",              tip: "Aula extra para uma turma maior, com título e vagas. Pode ser gratuita ou paga à parte.", icon: GraduationCap, color: "text-violet-600" },
  ]

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="w-[calc(100%-2rem)] sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-primary" />
            Agendar às {slot.time}
          </DialogTitle>
        </DialogHeader>

        <div className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
          <p className="font-semibold">{slot.teacherName}</p>
          <p className="text-muted-foreground text-xs">
            {slot.time} · {format(parseISO(date), "dd/MM/yyyy")}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {options.map(({ type, label, desc, tip, icon: Icon, color }) => (
            <button
              key={type}
              type="button"
              title={tip}
              onClick={() => onPick(type)}
              className="flex flex-col items-start gap-1 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-primary/50 hover:bg-muted/40"
            >
              <Icon className={`w-4 h-4 ${color}`} />
              <span className="text-sm font-semibold leading-tight">{label}</span>
              <span className="text-[11px] text-muted-foreground leading-tight">{desc}</span>
            </button>
          ))}
        </div>

        {/* Dica: diferença entre Dupla e Grupo (evita erro de cobrança) */}
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900 px-3 py-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            <strong>Grupo (pacote)</strong> desconta do pacote de cada aluno.{" "}
            <strong>Grupo (avulso)</strong> não usa o pacote — cobra um valor por aluno.
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Mini-pill de confirmação dentro do bloco de aula ────────────────────────

type PillState = "ok" | "pend" | "atrasado"

const PILL_TEXTO: Record<PillState, string> = { ok: "ok", pend: "pendente", atrasado: "atrasado" }

/**
 * Bolinha de confirmação. No card da grade (`compacto`) mostra só o ícone na
 * cor do estado — cabe na linha do horário mesmo com a coluna estreita; o texto
 * completo aparece ao passar o mouse.
 */
function ConfirmPill({ icon: Icon, state, label, compacto }: {
  icon: LucideIcon; state: PillState; label?: string; compacto?: boolean
}) {
  const cfg: Record<PillState, { bg: string; color: string; symbol: string }> = {
    ok:       { bg: "var(--success-soft)", color: "var(--success)", symbol: "✓" },
    pend:     { bg: "var(--warn-soft)",    color: "var(--warn)",    symbol: "–" },
    atrasado: { bg: "var(--danger-soft)",  color: "var(--danger)",  symbol: "!" },
  }
  const { bg, color, symbol } = cfg[state]
  return (
    <span
      title={label ? `${label}: ${PILL_TEXTO[state]}` : undefined}
      style={{
        flex: compacto ? "0 0 auto" : 1, display: "inline-flex", alignItems: "center", justifyContent: "center",
        gap: 2, padding: compacto ? "2px 3px" : "2px 4px", borderRadius: 3,
        background: bg, color,
        fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden",
      }}
    >
      <Icon size={9} />
      {!compacto && <span style={{ fontSize: 9, lineHeight: 1 }}>{symbol}</span>}
    </span>
  )
}


// Helper lazy para evitar import circular — ModoBadge usa CSS vars da Fase 0
function ModoBadgeDynamic({ modo, compacto }: { modo: "online" | "sede"; compacto?: boolean }) {
  const isOnline = modo === "online"
  return (
    <span
      title={isOnline ? "Online" : "Sede"}
      className={`inline-flex items-center gap-[5px] rounded font-mono text-[10.5px] font-semibold leading-none whitespace-nowrap py-0.5 ${compacto ? "px-1" : "px-1.5"}`}
      style={{
        background: isOnline ? "var(--info-soft)"   : "var(--muted-soft)",
        color:      isOnline ? "var(--info)"         : "var(--text-2)",
      }}
    >
      {isOnline
        ? <Wifi className="h-2.5 w-2.5" />
        : <Building2 className="h-2.5 w-2.5" />
      }
      {!compacto && (isOnline ? "Online" : "Sede")}
    </span>
  )
}

// ─── Bloco de aula dentro do grid ────────────────────────────────────────────

function LessonBlock({
  lesson,
  onSelect,
  onArrastar,
  sendoArrastada,
  onEsticar,
  duracaoVisual,
}: {
  lesson:   LessonSlot
  onSelect: (l: LessonSlot) => void
  /** Apertou o mouse no card (só aula individual/grupo agendada ou confirmada).
   *  O arraste em si é seguido pela grade (mouse), não pelo arrastar nativo do
   *  navegador — no Windows com zoom de tela (125%…) o nativo erra a posição. */
  onArrastar?:    (l: LessonSlot, e: React.PointerEvent<HTMLDivElement>) => void
  sendoArrastada?: boolean
  /** Apertou a alça de baixo do card: esticar/encolher a duração. */
  onEsticar?:     (l: LessonSlot, e: React.PointerEvent<HTMLDivElement>) => void
  /** Duração mostrada enquanto a alça está sendo puxada (antes de salvar). */
  duracaoVisual?: number
}) {
  const height = Math.max(px(duracaoVisual ?? lesson.duration), 32)

  // ── ANOTAÇÃO: faixa fina no topo do horário ───────────────────────────────
  // Ela não segura o horário, então também não pode tapar o slot: ocupa só uma
  // tira, e o resto do intervalo continua clicável para agendar uma aula.
  if (lesson.lessonType === "COMPROMISSO" && !lesson.blocksAgenda) {
    return (
      <div
        data-lesson="true"
        onClick={() => onSelect(lesson)}
        style={{ top: px(lesson.startMin - START * 60), height: 18, left: 3, right: 3 }}
        title={`Anotação: ${lesson.title ?? ""} — não bloqueia o horário`}
        className="absolute z-10 flex items-center gap-1 rounded border border-dashed border-sky-400 bg-sky-50/90 px-1 text-sky-700 overflow-hidden select-none cursor-pointer transition-opacity hover:opacity-85 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800"
      >
        <StickyNote className="w-2.5 h-2.5 shrink-0" />
        <p className="text-[10px] font-medium leading-none truncate">{lesson.title ?? "Anotação"}</p>
      </div>
    )
  }

  // ── COMPROMISSO: bloco cinza simplificado ─────────────────────────────────
  if (lesson.lessonType === "COMPROMISSO") {
    return (
      <div
        data-lesson="true"
        onClick={() => onSelect(lesson)}
        style={{ top: px(lesson.startMin - START * 60), height, left: 3, right: 3 }}
        className="absolute rounded-lg border border-dashed border-slate-300 bg-slate-100 text-slate-500 overflow-hidden select-none cursor-pointer transition-opacity hover:opacity-85 active:opacity-70"
      >
        <div className="flex h-full flex-col px-1.5 pt-1">
          <p className="text-[11px] font-bold leading-tight">{lesson.time}</p>
          <p className="text-[11px] font-medium leading-tight truncate mt-0.5">{lesson.title ?? "Compromisso"}</p>
        </div>
      </div>
    )
  }

  // ── AULÃO: fundo violeta ──────────────────────────────────────────────────
  if (lesson.lessonType === "AULAO") {
    const enrolled  = lesson.groupSize ?? 0
    const capacity  = lesson.capacity
    const countStr  = capacity ? `${enrolled}/${capacity}` : String(enrolled)
    return (
      <div
        data-lesson="true"
        onClick={() => onSelect(lesson)}
        style={{ top: px(lesson.startMin - START * 60), height, left: 3, right: 3 }}
        className="absolute rounded-lg border border-violet-500/80 bg-violet-500 text-white overflow-hidden select-none cursor-pointer transition-opacity hover:opacity-85 active:opacity-70"
      >
        <div className="flex h-full flex-col justify-between px-1.5 pt-1 pb-0.5">
          <div>
            <div className="flex items-center gap-1">
              <p className="text-[11px] font-bold leading-tight">{lesson.time}</p>
              <span className="text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-white/20">{aulaCursinho(lesson) ? "cursinho" : "aulão"}</span>
            </div>
            <p className="text-[11px] font-semibold leading-tight truncate mt-0.5">{lesson.title ?? lesson.subjectName}</p>
          </div>
          {height >= 52 && !aulaCursinho(lesson) && (
            <p className="text-[10px] leading-tight opacity-90">
              <Users className="inline w-2.5 h-2.5 mr-0.5" />{countStr}
            </p>
          )}
        </div>
      </div>
    )
  }

  // ── INDIVIDUAL / GROUP: renderização padrão ───────────────────────────────
  const { bg, text, border } = STATUS_STYLE[lesson.status]
  const modo = lesson.modality === "ONLINE" ? "online" : "sede"

  const pkgState: PillState =
    lesson.packageStatus === "pago"     ? "ok"       :
    lesson.packageStatus === "atrasado" ? "atrasado" : "pend"
  const profState: PillState  = lesson.status === "CONFIRMED" || lesson.status === "COMPLETED" ? "ok" : "pend"
  const alunoState: PillState = profState

  // Arrastável: aula individual/grupo que ainda vai acontecer (agendada/confirmada)
  const movivel = !!onArrastar && (lesson.status === "SCHEDULED" || lesson.status === "CONFIRMED")

  return (
    <div
      data-lesson="true"
      onClick={() => onSelect(lesson)}
      onPointerDown={movivel ? (e) => {
        if (e.button !== 0) return
        onArrastar!(lesson, e)
      } : undefined}
      // O arrastar próprio do navegador (o cursor de "proibido") não pode entrar:
      // ele cancela o nosso e o card não sai do lugar.
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
      title={movivel ? "Clique para ver · arraste para mudar professor/horário · puxe a borda de baixo para mudar a duração" : undefined}
      style={{ top: px(lesson.startMin - START * 60), height, left: 3, right: 3 }}
      className={`group/aula absolute rounded-lg border overflow-hidden select-none ${movivel ? "cursor-grab" : "cursor-pointer"} transition-opacity hover:opacity-85 ${sendoArrastada ? "opacity-40 ring-2 ring-primary" : ""} ${duracaoVisual != null ? "z-30 ring-2 ring-primary shadow-lg !opacity-100" : ""} ${bg} ${text} ${border}`}
    >
      {/* Esticando: mostra a nova duração em destaque, já em "aulas" */}
      {/* Alça para esticar/encolher (só aparece ao passar o mouse) */}
      {movivel && onEsticar && (
        <div
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.stopPropagation()
            onEsticar(lesson, e)
          }}
          onClick={(e) => e.stopPropagation()}
          title="Puxe para baixo para aumentar a aula (ou para cima para diminuir)"
          className="absolute inset-x-0 bottom-0 z-20 flex h-2.5 cursor-ns-resize items-end justify-center pb-[2px]"
        >
          <span className={`h-[3px] w-8 rounded-full bg-current transition-opacity ${duracaoVisual != null ? "opacity-70" : "opacity-0 group-hover/aula:opacity-50"}`} />
        </div>
      )}
      <div className="flex h-full flex-col px-1.5 pt-0.5 pb-0.5">
        {/* Horário + modo + bolinhas de confirmação na MESMA linha: o card de
            1h cabe inteiro mesmo com a hora mais baixa (agenda compacta). */}
        <div className="flex items-center gap-1">
          <p className="text-[11px] font-bold leading-tight">{lesson.time}</p>
          <ModoBadgeDynamic modo={modo} compacto />
          <div className="ml-auto flex gap-[2px]">
            <ConfirmPill icon={CreditCard}    state={pkgState}   label="Pagamento" compacto />
            <ConfirmPill icon={User}          state={alunoState} label="Aluno"     compacto />
            <ConfirmPill icon={GraduationCap} state={profState}  label="Professor" compacto />
          </div>
        </div>
        <p className="text-[12px] font-semibold leading-tight truncate">
          {lesson.studentName.split(" ")[0]}
          {lesson.studentName.split(" ").length > 1 && (
            <span className="opacity-80"> {lesson.studentName.split(" ")[1]?.[0]}.</span>
          )}
        </p>
        {height >= 40 && (
          <p className="text-[10px] leading-tight truncate opacity-85">{lesson.subjectName}</p>
        )}
      </div>
    </div>
  )
}

// ─── Modal: confirmar aula arrastada ─────────────────────────────────────────

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`
/** 90 → "1h30", 60 → "1h", 30 → "30 min" */
const fmtDuracao = (min: number) =>
  min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, "0") : ""}`
/** 90 → "1,5 aula", 120 → "2 aulas" (regra da casa: 60 min = 1 aula) */
const fmtQtdAulas = (min: number) => {
  const n = min / 60
  return `${String(n).replace(".", ",")} aula${n > 1 ? "s" : ""}`
}

/** Pela agenda, a aula vai de 30 min a 3h. Mais que isso, só editando a aula. */
const DURACAO_MIN_ARRASTE = 30
const DURACAO_MAX_ARRASTE = 180

// ─── Indicador visual enquanto a aula é esticada ─────────────────────────────
// Fica na coluna do professor, por cima da grade: marca onde a aula terminava,
// pinta o pedaço que entra (laranja) ou sai (azul) e mostra, em letra grande,
// quantas aulas ela passa a ter — e avisa quando bateu no limite.

type MotivoLimite = "proxima" | "3h" | "fim"

function IndicadorEsticar({ lesson, duracao, max, motivo }: {
  lesson: LessonSlot; duracao: number; max: number; motivo: MotivoLimite
}) {
  const ini     = lesson.startMin
  const fimOrig = ini + lesson.duration
  const fimNovo = ini + duracao
  const diff    = (duracao - lesson.duration) / 60
  const top     = (m: number) => px(m - START * 60)
  const noLimite = duracao === max && duracao > lesson.duration
  const longa    = duracao > 120
  const MOTIVO: Record<MotivoLimite, string> = {
    proxima: `próxima aula às ${hhmm(ini + max)}`,
    "3h":    "máximo de 3h pela agenda",
    fim:     "fim do horário da agenda",
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {/* Pedaço que entra (listrado laranja) ou que sai (listrado azul) */}
      {diff !== 0 && (
        <div
          className="absolute"
          style={{
            top: top(Math.min(fimOrig, fimNovo)), height: px(Math.abs(fimNovo - fimOrig)), left: 3, right: 3,
            backgroundImage: `repeating-linear-gradient(45deg, ${diff > 0 ? "rgba(251,133,0,.45)" : "rgba(2,132,199,.35)"} 0 6px, transparent 6px 12px)`,
            border: `2px dashed ${diff > 0 ? "#FB8500" : "#0284c7"}`,
            borderRadius: 8,
          }}
        />
      )}
      {/* Onde a aula terminava */}
      <div className="absolute left-0 right-0 border-t-2 border-dashed border-foreground/60" style={{ top: top(fimOrig) }}>
        <span className="absolute right-1 -top-2.5 rounded bg-foreground/80 px-1 text-[9px] font-semibold text-background">
          antes: até {hhmm(fimOrig)}
        </span>
      </div>
      {/* Balão com o resultado, logo abaixo do novo fim */}
      <div
        className={`absolute left-1 right-1 rounded-lg px-2 py-1.5 text-center shadow-xl ring-2 ${
          diff === 0 ? "bg-background ring-border text-foreground"
          : longa      ? "bg-amber-500 ring-amber-600 text-white"
          : diff > 0   ? "bg-primary ring-primary text-white"
          : "bg-sky-600 ring-sky-700 text-white"
        }`}
        style={{ top: top(fimNovo) + 4 }}
      >
        <p className="text-[15px] font-black leading-tight">{fmtQtdAulas(duracao)}</p>
        <p className="text-[10px] font-semibold leading-tight opacity-95">
          {diff === 0 ? "sem mudança — solte para cancelar"
            : `${diff > 0 ? "+" : "−"}${fmtQtdAulas(Math.abs(diff) * 60)} · ${hhmm(ini)}–${hhmm(fimNovo)}`}
        </p>
        {longa && <p className="mt-0.5 text-[10px] font-bold leading-tight">⚠ aula longa ({fmtDuracao(duracao)})</p>}
        {noLimite && <p className="mt-0.5 text-[10px] font-bold leading-tight">⛔ limite: {MOTIVO[motivo]}</p>}
        <p className="mt-0.5 text-[9px] leading-tight opacity-80">Esc cancela</p>
      </div>
    </div>
  )
}

// ─── Modal: confirmar nova duração (card esticado) ───────────────────────────

function EsticarAulaDialog({
  lesson, duracao, onClose, onSalva,
}: {
  lesson:  LessonSlot
  duracao: number
  onClose: () => void
  onSalva: () => void
}) {
  const [pending, start] = useTransition()
  const nomeAluno = lesson.studentName || lesson.title || "Aula"
  const diff = (duracao - lesson.duration) / 60
  const longa = duracao > 120
  // Aula longa: só salva depois de marcar que conferiu (evita 3h por engano)
  const [conferiu, setConferiu] = useState(false)

  function salvar() {
    start(async () => {
      try {
        ouFalhe(await mudarDuracaoAction({ lessonId: lesson.id, duration: duracao }))
        const original = lesson.duration
        // Rede de segurança: dá para voltar atrás por alguns segundos
        toast.success(`Aula de ${nomeAluno.split(" ")[0]} agora tem ${fmtQtdAulas(duracao)} (${fmtDuracao(duracao)})`, {
          duration: 10000,
          action: {
            label: "Desfazer",
            onClick: async () => {
              try {
                ouFalhe(await mudarDuracaoAction({ lessonId: lesson.id, duration: original }))
                toast.success(`Desfeito: a aula voltou a ter ${fmtQtdAulas(original)}`)
                onSalva()
              } catch (e) {
                toast.error(mensagemDeErro(e, "Não foi possível desfazer"))
              }
            },
          },
        })
        onSalva()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Não foi possível mudar a duração"))
      }
    })
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{diff > 0 ? "Aumentar a aula?" : "Diminuir a aula?"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="font-semibold">
            {nomeAluno}{lesson.isGroupLesson && lesson.groupSize ? ` (+${lesson.groupSize - 1} no grupo)` : ""}
            <span className="font-normal text-muted-foreground"> · {lesson.subjectName}</span>
          </p>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
            <div className="rounded-lg border border-border bg-muted/30 p-2">
              <p className="text-[11px] uppercase text-muted-foreground">Antes</p>
              <p className="text-lg font-bold">{fmtQtdAulas(lesson.duration)}</p>
              <p className="text-xs text-muted-foreground">{hhmm(lesson.startMin)} – {hhmm(lesson.startMin + lesson.duration)}</p>
            </div>
            <ArrowRight className="w-4 h-4 text-muted-foreground" />
            <div className={`rounded-lg border-2 p-2 ${diff > 0 ? "border-primary bg-primary/5" : "border-sky-500 bg-sky-500/5"}`}>
              <p className="text-[11px] uppercase text-muted-foreground">Depois</p>
              <p className="text-lg font-bold">{fmtQtdAulas(duracao)}</p>
              <p className="text-xs text-muted-foreground">{hhmm(lesson.startMin)} – {hhmm(lesson.startMin + duracao)}</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {diff > 0
              ? `Se a aula desconta do pacote, ${diff > 1 ? "saem" : "sai"} mais ${fmtQtdAulas(diff * 60)} do pacote do aluno.`
              : `Se a aula desconta do pacote, ${fmtQtdAulas(-diff * 60)} ${-diff > 1 ? "voltam" : "volta"} para o pacote do aluno.`}
          </p>
          {longa && (
            <label className="flex items-start gap-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs font-medium text-amber-900 cursor-pointer dark:bg-amber-950/40 dark:text-amber-200">
              <input type="checkbox" checked={conferiu} onChange={(e) => setConferiu(e.target.checked)} className="mt-0.5" />
              <span>Conferi: o aluno vai ter mesmo <strong>{fmtDuracao(duracao)} seguidas</strong> ({fmtQtdAulas(duracao)}).</span>
            </label>
          )}
        </div>
        <DialogFooter>
          {/* Cancelar recebe o foco: um Enter sem querer não salva nada */}
          <Button variant="outline" onClick={onClose} disabled={pending} autoFocus>Cancelar</Button>
          <Button onClick={salvar} disabled={pending || (longa && !conferiu)}>
            {pending && <Loader2 className="w-4 h-4 animate-spin" />}
            Sim, {fmtQtdAulas(duracao)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function MoverAulaDialog({
  lesson, teacherDe, teacherPara, startMin, date, onClose, onMovida,
}: {
  lesson:      LessonSlot
  teacherDe:   TeacherCol | undefined
  teacherPara: TeacherCol
  startMin:    number
  date:        string
  onClose:     () => void
  onMovida:    () => void
}) {
  // Matéria: a mesma, se o novo professor der; senão, ele escolhe
  const materias = teacherPara.subjects ?? []
  const mesma = materias.find((s) => s.name === lesson.subjectName)
  const [subjectId, setSubjectId] = useState(mesma?.id ?? (materias.length === 1 ? materias[0].id : ""))
  const [pending, start] = useTransition()

  const dentroDaDisponibilidade = teacherPara.slots.some(
    (s) => startMin >= s.start && startMin + lesson.duration <= s.end,
  )
  const nomeAluno = lesson.studentName || lesson.title || "Aula"

  function mover() {
    if (!confirmarFeriado(date)) return
    start(async () => {
      try {
        ouFalhe(await moverAulaAction({
          lessonId: lesson.id, teacherId: teacherPara.id, subjectId, date, time: hhmm(startMin),
        }))
        toast.success("Aula movida — atualizada na agenda e no perfil do aluno")
        onMovida()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Não foi possível mover a aula"))
      }
    })
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mover aula</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="font-semibold">{nomeAluno}{lesson.isGroupLesson && lesson.groupSize ? ` (+${lesson.groupSize - 1} no grupo)` : ""}</p>
            <p className="text-muted-foreground">
              De: {lesson.subjectName} com {teacherDe?.name ?? "—"} às {lesson.time}
            </p>
            <p>
              Para: <strong>{teacherPara.name}</strong> às <strong>{hhmm(startMin)}</strong>
            </p>
            <NotaFeriado dias={date} />
          </div>

          <div>
            <label className="text-xs font-medium">Matéria *</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="">Selecionar matéria…</option>
              {materias.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {!mesma && (
              <p className="mt-1 text-[11px] text-amber-600">
                {teacherPara.name} não está cadastrado(a) em {lesson.subjectName} — escolha a matéria da aula.
              </p>
            )}
          </div>

          {!dentroDaDisponibilidade && (
            <p className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
              ⚠️ Esse horário está fora da disponibilidade de {teacherPara.name} hoje. Dá para mover mesmo assim.
            </p>
          )}
          {lesson.isGroupLesson && (
            <p className="text-xs text-muted-foreground">É aula em grupo: a mudança vale para todos os alunos dela.</p>
          )}
          <p className="text-xs text-muted-foreground">Só esta aula muda (as outras da série, se houver, ficam como estão).</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancelar</Button>
          <Button onClick={mover} disabled={pending || !subjectId}>
            {pending ? "Movendo…" : "Mover aula"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Modal: aprovar / recusar solicitação pendente ───────────────────────────

function PendingApprovalModal({
  req,
  teacherName,
  lessons,
  onClose,
}: {
  req:         PendingRequestSlot
  teacherName: string
  lessons:     LessonSlot[]
  onClose:     () => void
}) {
  const [modality,      setModality]      = useState<"PRESENCIAL" | "ONLINE">(
    req.teacherMode === "ONLINE_ONLY" ? "ONLINE" : req.modality
  )
  const [teacherOnsite, setTeacherOnsite] = useState(false)
  const [pending, start] = useTransition()

  const canSetPresencial   = req.teacherMode !== "ONLINE_ONLY"
  const showLocationToggle = modality === "ONLINE" && canSetPresencial

  // Acha a aula que conflita (não apenas verifica se existe)
  const conflictingLesson = lessons.find(l => {
    if (l.teacherId !== req.teacherId) return false
    if (l.status === "CANCELLED" || l.status === "MISSED") return false
    return l.startMin < req.startMin + 60 && l.startMin + l.duration > req.startMin
  })
  const hasConflict = !!conflictingLesson

  const approve = () => start(async () => {
    if (!confirmarFeriado(req.date)) return
    try {
      ouFalhe(await approveRequestAction(req.id, modality, showLocationToggle ? teacherOnsite : undefined))
      toast.success(`Aula ${modality === "ONLINE" ? "online" : "presencial"} confirmada`)
      onClose()
    } catch (e) {
      toast.error(mensagemDeErro(e, "Erro ao aprovar"))
    }
  })

  const reject = () => start(async () => {
    try {
      await rejectRequestAction(req.id)
      toast.success("Solicitação recusada")
      onClose()
    } catch (e) {
      toast.error(mensagemDeErro(e, "Erro ao recusar"))
    }
  })

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2 flex-wrap">
            <DialogTitle>Solicitação Pendente</DialogTitle>
            <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-orange-100 text-orange-800 border border-orange-200">
              Aguardando aprovação
            </span>
          </div>
        </DialogHeader>

        <div className="space-y-4">

          {/* ── Info da solicitação ──────────────────────────── */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg bg-muted/40 px-4 py-3">
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Aluno</p>
              <p className="font-semibold text-[13px] leading-snug">{req.studentName}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Matéria</p>
              <p className="font-semibold text-[13px] leading-snug">{req.subjectName}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Professor</p>
              <p className="font-semibold text-[13px] leading-snug">{teacherName}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Horário solicitado</p>
              <p className="font-semibold text-[13px] leading-snug flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-muted-foreground shrink-0" /> {req.time}
              </p>
              <NotaFeriado dias={req.date} />
            </div>
            <div className="col-span-2">
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest mb-1">Pedido pelo aluno</p>
              <p className="font-semibold text-[13px] leading-snug flex items-center gap-1.5">
                {req.modality === "ONLINE"
                  ? <><Wifi   className="w-3.5 h-3.5 text-blue-500 shrink-0"  /> Online</>
                  : <><MapPin className="w-3.5 h-3.5 text-green-600 shrink-0" /> Presencial</>
                }
              </p>
            </div>
          </div>

          {req.notes && (
            <p className="text-xs text-muted-foreground bg-muted/30 px-3 py-2 rounded-lg italic">
              &ldquo;{req.notes}&rdquo;
            </p>
          )}

          {/* ── Disponibilidade do horário ───────────────────── */}
          {hasConflict ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 space-y-1.5">
              <div className="flex items-center gap-2 text-destructive font-semibold text-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                Horário já ocupado — não é possível aprovar
              </div>
              <p className="text-xs text-muted-foreground pl-6">
                <span className="font-medium text-foreground">{conflictingLesson!.studentName}</span>
                {" · "}{conflictingLesson!.subjectName}
                {" · "}
                <span className={`font-semibold ${
                  conflictingLesson!.status === "CONFIRMED" ? "text-[#219EBC]" :
                  conflictingLesson!.status === "COMPLETED" ? "text-slate-500" : "text-amber-600"
                }`}>
                  {STATUS_LABEL[conflictingLesson!.status]}
                </span>
              </p>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2.5 rounded-lg">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Horário disponível — nenhuma aula confirmada neste slot
            </div>
          )}

          {/* ── Confirmar modalidade (oculto se há conflito) ─── */}
          {!hasConflict && (
            <>
              <hr className="border-border" />
              <div className="space-y-3">
                <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest">Confirmar modalidade</p>

                {canSetPresencial ? (
                  <div className="flex rounded-lg border border-border overflow-hidden">
                    <button type="button" onClick={() => setModality("PRESENCIAL")} disabled={pending}
                      className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-sm transition-colors ${
                        modality === "PRESENCIAL" ? "bg-primary text-white" : "text-muted-foreground hover:bg-muted/50"
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" /> Presencial
                    </button>
                    <button type="button" onClick={() => setModality("ONLINE")} disabled={pending}
                      className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-sm transition-colors ${
                        modality === "ONLINE" ? "bg-brand-blue text-white" : "text-muted-foreground hover:bg-muted/50"
                      }`}
                    >
                      <Wifi className="w-3.5 h-3.5" /> Online
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-700">
                    <Wifi className="w-4 h-4" /> Online (professor só atende remotamente)
                  </div>
                )}

                {showLocationToggle && (
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">Local do professor na aula online</p>
                    <div className="flex rounded-lg border border-border overflow-hidden">
                      <button type="button" onClick={() => setTeacherOnsite(false)} disabled={pending}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                          !teacherOnsite ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/50"
                        }`}
                      >
                        <Home className="w-3.5 h-3.5" /> Em casa
                      </button>
                      <button type="button" onClick={() => setTeacherOnsite(true)} disabled={pending}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                          teacherOnsite ? "bg-amber-100 text-amber-800 font-medium" : "text-muted-foreground hover:bg-muted/50"
                        }`}
                      >
                        <Building2 className="w-3.5 h-3.5" /> Na sede
                      </button>
                    </div>
                    {teacherOnsite && (
                      <p className="text-[11px] text-muted-foreground">Ocupará uma sala na sede.</p>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ── Ações ────────────────────────────────────────── */}
          <div className="flex gap-2 pt-1">
            <Button variant="outline"
              className="flex-1 text-destructive border-destructive/30 hover:bg-destructive/10"
              onClick={reject} disabled={pending}
            >
              {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <XCircle className="w-3.5 h-3.5 mr-1" />}
              Recusar
            </Button>
            <Button
              className="flex-1"
              onClick={approve}
              disabled={pending || hasConflict}
              title={hasConflict ? "Não é possível aprovar — professor já tem aula neste horário" : undefined}
            >
              {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
              Aprovar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Bloco de solicitação pendente na grade ───────────────────────────────────

function PendingBlock({
  req,
  onSelect,
}: {
  req:      PendingRequestSlot
  onSelect: (r: PendingRequestSlot) => void
}) {
  const height = Math.max(px(60), 40)
  return (
    <div
      data-lesson="true"
      onClick={() => onSelect(req)}
      style={{ top: px(req.startMin - START * 60), height, left: 3, right: 3 }}
      className="absolute rounded-lg border-2 border-dashed border-orange-400 bg-orange-50 text-orange-900 overflow-hidden select-none cursor-pointer transition-all hover:bg-orange-100 hover:border-orange-500 active:opacity-70 z-10"
    >
      <div className="px-1.5 pt-1 pb-0.5">
        <div className="flex items-center gap-1">
          <p className="text-[11px] font-bold leading-tight">{req.time}</p>
          <AlertCircle className="w-2.5 h-2.5 shrink-0 opacity-70" />
        </div>
        <p className="text-[12px] font-semibold leading-tight truncate">
          {req.studentName.split(" ")[0]}
          {req.studentName.split(" ").length > 1 && (
            <span className="opacity-75"> {req.studentName.split(" ")[1]?.[0]}.</span>
          )}
        </p>
        {height >= 52 && (
          <p className="text-[10px] leading-tight truncate opacity-80">{req.subjectName}</p>
        )}
        <p className="text-[8px] font-bold uppercase tracking-wider opacity-50 mt-0.5">Pendente</p>
      </div>
    </div>
  )
}

// ─── Recalcula slots de disponibilidade pelo dia da semana ───────────────────

function computeSlots(
  raw: Record<string, { start: string; end: string }[]>,
  dow: number,
): AvailSlot[] {
  return (raw[String(dow)] ?? []).map(s => {
    const [sh, sm] = s.start.split(":").map(Number)
    const [eh, em] = s.end.split(":").map(Number)
    return { start: sh * 60 + sm, end: eh * 60 + em }
  })
}

// ─── Grade principal ──────────────────────────────────────────────────────────

interface AgendaGridProps {
  date:                  string
  teachers:              TeacherCol[]
  lessons:               LessonSlot[]
  auloes?:               AulaoCard[]
  roomCount?:            number
  students?:             StudentOption[]
  allStudents?:          { id: string; name: string; guardianName?: string | null }[]
  weekLessons?:          WeekLessonSlot[]
  monthLessons?:         WeekLessonSlot[]
  initialView?:          ViewMode
  pendingRequests?:      PendingRequestSlot[]
  weekPendingRequests?:  PendingRequestSlot[]
  scheduledCount?:       number
  notificationStatus:    NotificationStatus
}

export function AgendaGrid({
  date, teachers, lessons: initialLessons, auloes: initialAuloes = [], roomCount = 3,
  students, allStudents,
  weekLessons: initialWeekLessons, monthLessons: initialMonthLessons, initialView = "day",
  pendingRequests: initialPending, weekPendingRequests: initialWeekPending,
  notificationStatus,
}: AgendaGridProps) {
  // ── Data state (managed client-side after initial SSR) ────────────────────

  const [curDate, setCurDate]       = useState(date)
  const [isLoading, setIsLoading]   = useState(false)
  const [lessons, setLessons]       = useState(initialLessons)
  const [weekLessons, setWeekLessons]   = useState(initialWeekLessons ?? [])
  const [monthLessons, setMonthLessons] = useState(initialMonthLessons ?? [])
  const [pendingRequests,     setPendingRequests]     = useState<PendingRequestSlot[]>(initialPending ?? [])
  const [weekPendingRequests, setWeekPendingRequests] = useState<PendingRequestSlot[]>(initialWeekPending ?? [])
  const abortRef     = useRef<AbortController | null>(null)
  const hasMounted   = useRef(false)
  const scrollRef    = useRef<HTMLDivElement | null>(null)
  const [canScrollRight, setCanScrollRight] = useState(false)

  // ── Canceladas ────────────────────────────────────────────────────────────
  // Aula cancelada não ocupa a agenda de verdade (BLOCKING_STATUSES em
  // lib/scheduling.ts), mas enquanto o bloco continuava desenhado o horário
  // parecia ocupado e o clique de "agendar aqui" morria no card. Fora da grade
  // por padrão, então — o histórico fica a um clique no botão do rodapé.
  const [showCancelled, setShowCancelled] = useState(false)
  const semCanceladas = <T extends { status: string }>(arr: T[]): T[] =>
    showCancelled ? arr : arr.filter(l => l.status !== "CANCELLED")

  const visibleLessons = semCanceladas(lessons)
  const visibleWeek    = semCanceladas(weekLessons ?? [])
  const visibleMonth   = semCanceladas(monthLessons ?? [])

  const parsed = parseISO(curDate)
  const today  = isToday(parsed)

  // A disponibilidade é um template semanal atual — projetá-la sobre dias que já
  // passaram reescreve a "história" visualmente. No passado mostramos apenas as
  // aulas que de fato ocorreram, sem o fundo de disponibilidade.
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const isPastDay = parsed.getTime() < startOfToday.getTime()

  // ── Ordem das colunas ───────────────────────────────────────────────────────
  // O que acontece no dia manda; a disponibilidade só organiza quem está livre.
  //
  // Antes a ordem era só por disponibilidade semanal, e o efeito era o oposto do
  // desejado: o professor com o dia cheio caía na décima coluna enquanto quem
  // não tinha nada marcado abria a agenda. O movimento do dia — justamente o que
  // a secretaria acompanha — ficava escondido atrás da rolagem horizontal.
  // Totais do topo, em aulas e sem compromisso/anotação — que não são aula.
  const soAulas       = <T extends { lessonType: string }>(arr: T[]) =>
    arr.filter(l => l.lessonType !== "COMPROMISSO")
  const aulasNoDia    = somaAulas(soAulas(visibleLessons))
  const aulasNaSemana = somaAulas(soAulas(visibleWeek))
  const aulasNoMes    = somaAulas(soAulas(visibleMonth))

  const cargaDoDia = new Map(
    teachers.map(t => {
      const itens = visibleLessons.filter(l => l.teacherId === t.id)
      return [t.id, {
        // Compromisso e anotação contam para trazer a coluna à esquerda, mas
        // quem tem aula de verdade vem antes de quem só tem um recado no dia.
        // A contagem é em aulas, não em linhas: 2h são 2 aulas, do mesmo jeito
        // que o pacote debita e o repasse paga (src/lib/lessons.ts).
        aulas:    somaAulas(itens.filter(l => l.lessonType !== "COMPROMISSO")),
        linhasDeAula: itens.filter(l => l.lessonType !== "COMPROMISSO").length,
        itens:    itens.length,
        primeiro: itens.length > 0 ? Math.min(...itens.map(l => l.startMin)) : Infinity,
      }]
    }),
  )

  const effectiveTeachers = teachers
    .map(t => ({
      ...t,
      slots: isPastDay ? [] : computeSlots(t.rawAvailability, getDay(parsed)),
    }))
    .sort((a, b) => {
      const ca = cargaDoDia.get(a.id)!
      const cb = cargaDoDia.get(b.id)!

      // 1. Quem tem algo marcado hoje vem primeiro
      if ((ca.itens > 0) !== (cb.itens > 0)) return ca.itens > 0 ? -1 : 1

      if (ca.itens > 0) {
        // 2. Entre os ocupados: mais aulas primeiro, depois quem começa mais cedo
        if (ca.aulas !== cb.aulas)       return cb.aulas - ca.aulas
        if (ca.primeiro !== cb.primeiro) return ca.primeiro - cb.primeiro
      }

      // 3. Entre os livres: maior janela de disponibilidade primeiro
      //    (no passado não há disponibilidade projetada, então cai no nome)
      const minA = a.slots.reduce((sum, s) => sum + (s.end - s.start), 0)
      const minB = b.slots.reduce((sum, s) => sum + (s.end - s.start), 0)
      if (minA !== minB) return minB - minA

      return a.name.localeCompare(b.name)
    })

  // Depois de mover uma aula, as colunas NÃO se reordenam: senão o professor que
  // recebeu a aula pula de lugar e parece que o card foi parar em outro canto.
  // A ordem volta a ser recalculada quando muda o dia/visão.
  const ordemColunas   = useRef<string[]>([])
  const congelarOrdem  = useRef(false)
  if (congelarOrdem.current && ordemColunas.current.length) {
    const pos = (id: string) => { const i = ordemColunas.current.indexOf(id); return i < 0 ? Infinity : i }
    effectiveTeachers.sort((a, b) => pos(a.id) - pos(b.id))
  }
  ordemColunas.current = effectiveTeachers.map((t) => t.id)

  const [view, setView]                     = useState<ViewMode>(initialView)

  /** Quantas canceladas a visão atual está escondendo. */
  const cancelledCount = (
    view === "month" ? (monthLessons ?? []) :
    view === "week"  ? (weekLessons ?? [])  :
    lessons
  ).filter(l => l.status === "CANCELLED").length

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const check = () => setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
    check()
    el.addEventListener("scroll", check, { passive: true })
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => { el.removeEventListener("scroll", check); ro.disconnect() }
  }, [view])

  const [selectedLesson,  setSelectedLesson]  = useState<LessonSlot | null>(null)

  // ── Arrastar aula (visão Dia) ──────────────────────────────────────────────
  // offsetY: onde o card foi "pego", para o topo dele cair onde o mouse indica.
  // "ativo" só depois de mover uns pixels — antes disso é um clique comum no card.
  const [arrastando,  setArrastando]  = useState<(LessonSlot & { offsetY: number; x0: number; y0: number; ativo: boolean }) | null>(null)
  const [alvoArraste, setAlvoArraste] = useState<{ teacherId: string; startMin: number } | null>(null)
  const [mouseArraste, setMouseArraste] = useState<{ x: number; y: number } | null>(null)
  const [movendo,     setMovendo]     = useState<{ lesson: LessonSlot; teacher: TeacherCol; startMin: number } | null>(null)
  /** Horário (minutos) em que o topo do card cai, de 30 em 30 min, dentro do dia. */
  const inicioNoSoltar = (coluna: HTMLElement, clientY: number, l: LessonSlot & { offsetY: number }) => {
    const rect = coluna.getBoundingClientRect()
    const y    = clientY - rect.top - l.offsetY
    const min  = Math.round((START * 60 + (y / HOUR_H) * 60) / 30) * 30
    return Math.min(Math.max(min, START * 60), END * 60 - l.duration)
  }
  /** Coluna de professor que está debaixo do mouse (ou null). */
  const colunaNoPonto = (x: number, y: number) =>
    (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-coluna-professor]") ?? null

  // Segue o mouse enquanto um card está "na mão". Os cálculos ficam fora dos
  // setState (que não podem ter efeito colateral), lendo o estado por uma ref.
  const arrasteRef = useRef(arrastando)
  arrasteRef.current = arrastando
  const arrastandoId = arrastando?.id
  useEffect(() => {
    if (!arrastandoId) return
    const mover = (e: PointerEvent) => {
      const a = arrasteRef.current
      if (!a) return
      if (!a.ativo) {
        if (Math.hypot(e.clientX - a.x0, e.clientY - a.y0) < 6) return
        setArrastando({ ...a, ativo: true })
      }
      e.preventDefault()
      const col = colunaNoPonto(e.clientX, e.clientY)
      const tId = col?.dataset.colunaProfessor
      setAlvoArraste(col && tId ? { teacherId: tId, startMin: inicioNoSoltar(col, e.clientY, a) } : null)
      setMouseArraste({ x: e.clientX, y: e.clientY })
    }
    const soltar = (e: PointerEvent) => {
      const a = arrasteRef.current
      setArrastando(null)
      setAlvoArraste(null)
      if (!a?.ativo) return
      // Depois de arrastar, o clique que o navegador manda junto não pode abrir
      // o card nem o "agendar aqui" da coluna.
      const engolir = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault() }
      window.addEventListener("click", engolir, { capture: true, once: true })
      setTimeout(() => window.removeEventListener("click", engolir, { capture: true }), 50)
      if (e.type === "pointercancel") return
      const col = colunaNoPonto(e.clientX, e.clientY)
      const t   = effectiveTeachers.find((x) => x.id === col?.dataset.colunaProfessor)
      if (!col || !t) return
      const inicio = inicioNoSoltar(col, e.clientY, a)
      if (a.teacherId === t.id && a.startMin === inicio) return   // soltou no mesmo lugar
      setMovendo({ lesson: a, teacher: t, startMin: inicio })
    }
    const cancelar = (e: KeyboardEvent) => { if (e.key === "Escape") { setArrastando(null); setAlvoArraste(null) } }
    window.addEventListener("pointermove", mover)
    window.addEventListener("pointerup", soltar)
    window.addEventListener("pointercancel", soltar)
    window.addEventListener("keydown", cancelar)
    // Com um card na mão, nada de arrastar nativo nem selecionar texto na página
    const bloquear = (e: Event) => e.preventDefault()
    window.addEventListener("dragstart", bloquear, true)
    window.addEventListener("selectstart", bloquear, true)
    return () => {
      window.removeEventListener("pointermove", mover)
      window.removeEventListener("pointerup", soltar)
      window.removeEventListener("pointercancel", soltar)
      window.removeEventListener("keydown", cancelar)
      window.removeEventListener("dragstart", bloquear, true)
      window.removeEventListener("selectstart", bloquear, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrastandoId])

  // ── Esticar/encolher aula pela borda de baixo (visão Dia) ──────────────────
  // De 30 em 30 min, entre 30 min e 3h, e nunca por cima da próxima aula do
  // mesmo professor nem depois do fim da grade. Ao soltar, pede confirmação.
  const [esticando, setEsticando] = useState<{ lesson: LessonSlot; y0: number; max: number; motivo: MotivoLimite; duracao: number } | null>(null)
  const [esticada,  setEsticada]  = useState<{ lesson: LessonSlot; duracao: number } | null>(null)
  const esticandoRef = useRef(esticando)
  esticandoRef.current = esticando
  const esticandoId = esticando?.lesson.id
  useEffect(() => {
    if (!esticandoId) return
    const mover = (e: PointerEvent) => {
      const s = esticandoRef.current
      if (!s) return
      e.preventDefault()
      const bruto = s.lesson.duration + ((e.clientY - s.y0) / HOUR_H) * 60
      const d = Math.min(Math.max(Math.round(bruto / 30) * 30, DURACAO_MIN_ARRASTE), s.max)
      if (d !== s.duracao) setEsticando({ ...s, duracao: d })
    }
    const soltar = () => {
      const s = esticandoRef.current
      setEsticando(null)
      // O clique que vem junto com o soltar não pode abrir o card
      const engolir = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault() }
      window.addEventListener("click", engolir, { capture: true, once: true })
      setTimeout(() => window.removeEventListener("click", engolir, { capture: true }), 50)
      if (s && s.duracao !== s.lesson.duration) setEsticada({ lesson: s.lesson, duracao: s.duracao })
    }
    const cancelar = (e: KeyboardEvent) => { if (e.key === "Escape") setEsticando(null) }
    const bloquear = (e: Event) => e.preventDefault()
    window.addEventListener("pointermove", mover)
    window.addEventListener("pointerup", soltar)
    const largou = () => setEsticando(null)
    window.addEventListener("pointercancel", largou)
    window.addEventListener("keydown", cancelar)
    window.addEventListener("selectstart", bloquear, true)
    document.body.style.cursor = "ns-resize"
    return () => {
      window.removeEventListener("pointermove", mover)
      window.removeEventListener("pointerup", soltar)
      window.removeEventListener("pointercancel", largou)
      window.removeEventListener("keydown", cancelar)
      window.removeEventListener("selectstart", bloquear, true)
      document.body.style.cursor = ""
    }
  }, [esticandoId])
  const [selectedPending, setSelectedPending] = useState<PendingRequestSlot | null>(null)
  const [quickSchedule,  setQuickSchedule]  = useState<{
    teacherId:   string
    teacherName: string
    time:        string
  } | null>(null)
  const [auloes,           setAuloes]           = useState<AulaoCard[]>(initialAuloes)
  const [showGroupDialog,  setShowGroupDialog]  = useState(false)
  const [showDuoDialog,    setShowDuoDialog]    = useState(false)
  const [showAulaoDialog,  setShowAulaoDialog]  = useState(false)
  const [showEtecDialog,   setShowEtecDialog]   = useState(false)
  const [showCommitmentDialog, setShowCommitmentDialog] = useState(false)
  const [showExportDialog, setShowExportDialog]     = useState(false)

  // A grade ocupa até o fim da tela, em vez de uma altura fixa — mede o espaço
  // que sobra abaixo dela (muda com avisos, tamanho da janela e menu lateral).
  const gradeRef = useRef<HTMLDivElement>(null)
  const [alturaGrade, setAlturaGrade] = useState<number | null>(null)
  useEffect(() => {
    function medir() {
      const el = gradeRef.current
      if (!el) return
      const topo = el.getBoundingClientRect().top
      setAlturaGrade(Math.max(320, Math.floor(window.innerHeight - topo - 16)))
    }
    medir()
    const t = setTimeout(medir, 400)          // depois que avisos/banners terminam de aparecer
    window.addEventListener("resize", medir)
    return () => { clearTimeout(t); window.removeEventListener("resize", medir) }
  }, [view, curDate])
  const estiloGrade = { maxHeight: alturaGrade ? `${alturaGrade}px` : "calc(100vh - 240px)" }
  // Seletor de tipo ao clicar num horário vazio + pré-preenchimento (professor+horário)
  const [slotChooser, setSlotChooser] = useState<{ teacherId: string; teacherName: string; time: string } | null>(null)
  const [prefill,     setPrefill]     = useState<{ teacherId: string; time: string } | null>(null)
  const [hoveredCell, setHoveredCell] = useState<{
    teacherId: string
    timeMin:   number
  } | null>(null)

  // ── Client-side fetch ─────────────────────────────────────────────────────

  const fetchData = async (d: string, v: ViewMode) => {
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setIsLoading(true)
    try {
      const res  = await fetch(`/api/colaborador/agenda?date=${d}&view=${v}`, { signal: ctrl.signal })
      if (!res.ok) return
      const data = await res.json()
      setLessons(data.lessons)
      setAuloes(v === "day" ? (data.auloes ?? []) : auloes)
      setWeekLessons(v === "week"  ? data.extraLessons : [])
      setMonthLessons(v === "month" ? data.extraLessons : [])
      setPendingRequests(data.pendingRequests ?? [])
      setWeekPendingRequests(v !== "day" ? (data.weekPendingRequests ?? []) : [])
    } catch (e) {
      if ((e as Error).name !== "AbortError") console.error("agenda fetch error", e)
    } finally {
      if (!ctrl.signal.aborted) setIsLoading(false)
    }
  }

  // Fetch whenever curDate or view changes (skip the initial render).
  // fetchData é redefinido a cada render de propósito (lê estado atual);
  // incluí-lo nas deps faria o efeito rodar em todo render — não é o desejado.
  useEffect(() => {
    congelarOrdem.current = false   // outro dia/visão: reordena as colunas
    if (!hasMounted.current) { hasMounted.current = true; return }
    fetchData(curDate, view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curDate, view])

  // Sync state when browser back/forward buttons are used
  useEffect(() => {
    const onPop = () => {
      const sp = new URLSearchParams(window.location.search)
      const d  = sp.get("date") ?? format(new Date(), "yyyy-MM-dd")
      const v  = (sp.get("view") ?? "day") as ViewMode
      setCurDate(d)
      setView(v)
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [])

  // ── Navigation (URL via history API — no full page reload) ────────────────

  const pushUrl = (d: string, v: ViewMode) => {
    const url = new URL(window.location.href)
    url.searchParams.set("date", d)
    if (v !== "day") url.searchParams.set("view", v)
    else url.searchParams.delete("view")
    window.history.pushState({}, "", url.toString())
  }

  const navigate = (delta: number) => {
    const cur     = parseISO(curDate)
    const newDate =
      view === "month" ? format(addMonths(cur, delta), "yyyy-MM-dd") :
      view === "week"  ? format(addDays(cur, delta * 7), "yyyy-MM-dd") :
                         format(addDays(cur, delta), "yyyy-MM-dd")
    setCurDate(newDate)
    setSelectedLesson(null)
    pushUrl(newDate, view)
  }

  const switchView = (v: ViewMode) => {
    setView(v)
    setHoveredCell(null)
    setSelectedLesson(null)
    pushUrl(curDate, v)
  }

  const goToday = () => {
    const d = format(new Date(), "yyyy-MM-dd")
    setCurDate(d)
    pushUrl(d, view)
  }

  // Inserção otimista do aulão recém-criado (o refetch em seguida reconcilia).
  const handleAulaoCreated = (a: AulaoCreatedPayload) => {
    // Só faz sentido inserir na visão de dia, no mesmo dia do aulão-base.
    if (view !== "day" || a.date !== curDate) return
    const [h, m]      = a.time.split(":").map(Number)
    const startMin    = h * 60 + m
    const teacher     = effectiveTeachers.find(t => t.id === a.teacherId)
    const subjectName = teacher?.subjects?.find(s => s.id === a.subjectId)?.name ?? "–"
    const groupSize   = a.studentIds.length
    const endMin      = startMin + a.duration
    const endTime     = `${String(Math.floor(endMin / 60) % 24).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`

    const optimisticLesson: LessonSlot = {
      id:            a.id,
      teacherId:     a.teacherId,
      studentId:     "",
      startMin,
      duration:      a.duration,
      status:        "SCHEDULED",
      modality:      a.modality,
      teacherOnsite: a.modality === "PRESENCIAL",
      time:          a.time,
      studentName:   "",
      subjectName,
      guardianName:  null,
      isGroupLesson: groupSize > 1,
      groupSize:     groupSize > 0 ? groupSize : null,
      groupMates:    [],
      packageStatus: "pago",
      lessonType:    "AULAO",
      blocksAgenda:  true,
      title:         a.title,
      capacity:      a.capacity,
    }
    setLessons(prev => prev.some(l => l.id === a.id) ? prev : [...prev, optimisticLesson])

    const optimisticAulao: AulaoCard = {
      id:                a.id,
      lessonType:        "AULAO",
      title:             a.title,
      teacherName:       teacher?.name ?? "",
      teacherId:         a.teacherId,
      subjectName,
      time:              a.time,
      endTime,
      enrolled:          groupSize,
      capacity:          a.capacity,
      status:            "SCHEDULED",
      modality:          a.modality,
      recurrenceGroupId: null,
    }
    setAuloes(prev => prev.some(x => x.id === a.id) ? prev : [...prev, optimisticAulao])
  }

  // ── Day view helpers ──────────────────────────────────────────────────────

  const [nowTime, setNowTime] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNowTime(new Date()), 30_000)
    return () => clearInterval(id)
  }, [])
  const nowMin    = nowTime.getHours() * 60 + nowTime.getMinutes()
  const nowTop    = today && nowMin >= START * 60 && nowMin <= END * 60
    ? px(nowMin - START * 60)
    : null
  const nowLabel  = format(nowTime, "HH:mm")

  const hours     = Array.from({ length: TOTAL }, (_, i) => START + i)
  const byTeacher = (id: string) => visibleLessons.filter(l => l.teacherId === id)

  const roomUsage = (hour: number): number => {
    const slotStart = hour * 60
    const slotEnd   = slotStart + 60
    return lessons.filter(l => {
      if (l.modality !== "PRESENCIAL") return false
      // Anotação não ocupa sala — nem na conta que aparece na régua de horários
      if (!l.blocksAgenda) return false
      if (l.status === "CANCELLED" || l.status === "MISSED") return false
      const lEnd = l.startMin + l.duration
      return l.startMin < slotEnd && lEnd > slotStart
    }).length
  }

  const handleMouseMove = (t: TeacherCol, e: React.MouseEvent<HTMLDivElement>) => {
    if (!students?.length || !t.slots.length || arrasteRef.current) {
      setHoveredCell(null)
      return
    }
    if ((e.target as HTMLElement).closest("[data-lesson]")) {
      setHoveredCell(null)
      return
    }
    const rect    = e.currentTarget.getBoundingClientRect()
    const y       = e.clientY - rect.top
    const snapped = Math.floor((START * 60 + (y / HOUR_H) * 60) / 30) * 30

    if (snapped < START * 60 || snapped + 60 > END * 60) {
      setHoveredCell(null)
      return
    }

    const avail = t.slots.some(s => snapped >= s.start && snapped + 60 <= s.end)
    const taken = byTeacher(t.id).some(
      l => snapped < l.startMin + l.duration && snapped + 60 > l.startMin
    )
    // Só atualiza o estado quando o slot (30min) muda de fato — evita re-render do
    // grid inteiro a cada pixel, o que fazia o "ghost" arrastar atrás do cursor.
    setHoveredCell(prev => {
      const next = avail && !taken ? { teacherId: t.id, timeMin: snapped } : null
      if (prev?.teacherId === next?.teacherId && prev?.timeMin === next?.timeMin) return prev
      return next
    })
  }

  const handleColumnClick = (t: TeacherCol, e: React.MouseEvent<HTMLDivElement>) => {
    if (!students?.length) return
    if ((e.target as HTMLElement).closest("[data-lesson]")) return
    if (!t.slots.length) return

    const rect       = e.currentTarget.getBoundingClientRect()
    const y          = e.clientY - rect.top
    const totalMin   = Math.floor((START * 60 + (y / HOUR_H) * 60) / 30) * 30
    const isAvailable = t.slots.some(s => totalMin >= s.start && totalMin + 60 <= s.end)
    if (!isAvailable) return

    const hasLesson = byTeacher(t.id).some(
      l => totalMin >= l.startMin && totalMin < l.startMin + l.duration
    )
    if (hasLesson) return

    const time = `${String(Math.floor(totalMin / 60)).padStart(2, "0")}:${String(totalMin % 60).padStart(2, "0")}`
    setSlotChooser({ teacherId: t.id, teacherName: t.name, time })
  }

  // ── Week view helpers ─────────────────────────────────────────────────────

  const weekStart = startOfWeek(parsed, { weekStartsOn: 1 })
  const weekDays  = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))

  const weekLabel = (() => {
    const from = format(weekStart, "dd/MM", { locale: ptBR })
    const to   = format(addDays(weekStart, 6), "dd/MM/yyyy", { locale: ptBR })
    return `${from} – ${to}`
  })()

  // ── Month view helpers ────────────────────────────────────────────────────

  const monthStart  = startOfMonth(parsed)
  const monthEnd    = endOfMonth(parsed)
  const calStart    = startOfWeek(monthStart, { weekStartsOn: 1 })
  const calEnd      = endOfWeek(monthEnd,     { weekStartsOn: 1 })
  const calDays     = eachDayOfInterval({ start: calStart, end: calEnd })
  const calWeeks    = Array.from(
    { length: Math.ceil(calDays.length / 7) },
    (_, i) => calDays.slice(i * 7, i * 7 + 7)
  )
  const lessonsByDay = visibleMonth.reduce<Record<string, WeekLessonSlot[]>>((acc, l) => {
    ;(acc[l.date] ??= []).push(l)
    return acc
  }, {})
  const monthLabel = format(parsed, "MMMM 'de' yyyy", { locale: ptBR })

  const totalW = TIME_W + effectiveTeachers.length * COL_W

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <div className="rounded-xl border border-border bg-card overflow-hidden flex flex-col relative">
        {/* Barra de progresso durante fetch */}
        {isLoading && (
          <div className="absolute inset-x-0 top-0 h-0.5 z-50 bg-border overflow-hidden">
            <div className="h-full bg-primary w-1/2 animate-pulse rounded-full" />
          </div>
        )}

        {/* ── Barra de navegação ────────────────────────────── */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border bg-muted/20 shrink-0 flex-wrap gap-y-2">

          {/* Esquerda: setas + hoje + toggle de visualização */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <Button size="sm" variant="outline" onClick={() => navigate(-1)} className="h-7 w-7 p-0">
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button size="sm" variant="outline" onClick={() => navigate(1)} className="h-7 w-7 p-0">
                <ChevronRight className="w-4 h-4" />
              </Button>
              {(!today || view !== "day") && (
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={goToday}>
                  Hoje
                </Button>
              )}
            </div>

            {/* Toggle Dia / Semana / Mês */}
            <div className="flex items-center rounded-lg border border-border overflow-hidden h-7">
              {(["day", "week", "month"] as ViewMode[]).map((v, i) => {
                const Icon  = v === "day" ? CalendarDays : v === "week" ? CalendarRange : LayoutGrid
                const label = v === "day" ? "Dia" : v === "week" ? "Semana" : "Mês"
                return (
                  <button
                    key={v}
                    onClick={() => switchView(v)}
                    className={`flex items-center gap-1.5 px-2.5 h-full text-xs font-medium transition-colors ${i > 0 ? "border-l border-border" : ""} ${
                      view === v
                        ? "bg-primary text-white"
                        : "text-muted-foreground hover:bg-muted/50 bg-background"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Centro: data */}
          <div className="flex items-center gap-2">
            {view === "month" ? (
              <p className="text-sm font-semibold capitalize">{monthLabel}</p>
            ) : view === "week" ? (
              <p className="text-sm font-semibold">{weekLabel}</p>
            ) : (
              <>
                <CalendarDays className="w-4 h-4 text-primary" />
                {/* Data curta: libera espaço para a barra caber numa linha só */}
                <p className="text-sm font-semibold" title={format(parsed, "EEEE, dd 'de' MMMM", { locale: ptBR })}>
                  {format(parsed, "EEE, dd/MM", { locale: ptBR })}
                </p>
                <SeloFeriado dia={curDate} className="text-[11px]" />
                {today && (
                  <span className="text-[11px] bg-primary text-white px-2 py-0.5 rounded-full font-medium">Hoje</span>
                )}
              </>
            )}
          </div>

          {/* Direita: contagem + legenda + botão grupo */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1.5 border-violet-400/50 text-violet-700 hover:bg-violet-50"
              onClick={() => { setPrefill(null); setShowAulaoDialog(true) }}
            >
              <Plus className="w-3.5 h-3.5" />
              Aulão
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1.5 border-violet-400/50 text-violet-700 hover:bg-violet-50"
              title="ETEC (Turma 1, Turma 2 ou online) e Provão Paulista online"
              onClick={() => { setPrefill(null); setShowEtecDialog(true) }}
            >
              <Plus className="w-3.5 h-3.5" />
              Aula cursinho
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1.5"
              onClick={() => { setPrefill(null); setShowCommitmentDialog(true) }}
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              Compromisso
            </Button>
            {allStudents && allStudents.length >= 2 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1.5 border-primary/40 text-primary hover:bg-primary/5"
                title="2 a 4 alunos juntos — desconta 1 aula do pacote de cada aluno"
                onClick={() => { setPrefill(null); setShowDuoDialog(true) }}
              >
                <Users className="w-3.5 h-3.5" />
                Grupo (pacote)
              </Button>
            )}
            {allStudents && allStudents.length >= 2 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1.5 border-violet-400/50 text-violet-700 hover:bg-violet-50"
                title="2 a 4 alunos juntos — NÃO usa o pacote; você define um valor avulso por aluno"
                onClick={() => { setPrefill(null); setShowGroupDialog(true) }}
              >
                <Users className="w-3.5 h-3.5" />
                Grupo (avulso)
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1.5 border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900"
              onClick={() => setShowExportDialog(true)}
            >
              <Printer className="w-3.5 h-3.5" />
              Exportar Agenda
            </Button>
            <span>
              {view === "month"
                ? `${fmtAulas(aulasNoMes)} aula${aulasNoMes !== 1 ? "s" : ""} no mês`
                : view === "week"
                ? `${fmtAulas(aulasNaSemana)} aula${aulasNaSemana !== 1 ? "s" : ""} na semana`
                : `${fmtAulas(aulasNoDia)} aula${aulasNoDia !== 1 ? "s" : ""}`
              }
            </span>

            {cancelledCount > 0 && (
              <button
                type="button"
                onClick={() => setShowCancelled(v => !v)}
                className="flex items-center gap-1 rounded-full border border-rose-200 px-2 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                title={showCancelled
                  ? "Esconder as aulas canceladas — o horário delas está livre"
                  : "Mostrar as aulas canceladas (elas não ocupam o horário)"}
              >
                <XCircle className="w-3 h-3" />
                {showCancelled ? "esconder" : "ver"} {cancelledCount} cancelada{cancelledCount !== 1 ? "s" : ""}
              </button>
            )}
            {/* Legenda só em telas bem largas — os cards já trazem a cor do status */}
            <div className="hidden min-[1900px]:flex items-center gap-2">
              {(["CONFIRMED", "SCHEDULED", "COMPLETED"] as LessonStatus[]).map(s => (
                <span key={s} className="flex items-center gap-1">
                  <span className={`w-2.5 h-2.5 rounded-sm ${STATUS_STYLE[s].bg}`} />
                  {STATUS_LABEL[s]}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* A faixa "Aulões e grupos" saiu daqui: os aulões já aparecem como
            cards na própria grade, e a faixa só roubava espaço da agenda.
            "Aulão" e "Compromisso" ficaram na barra de cima. */}

        {/* ── VISUALIZAÇÃO: MÊS ───────────────────────────── */}
        {view === "month" && (
          <div ref={gradeRef} className="overflow-auto" style={estiloGrade}>

            {/* Cabeçalho dos dias da semana */}
            <div className="sticky top-0 z-10 grid grid-cols-7 border-b border-border bg-background/95 backdrop-blur-sm">
              {DOW_LABELS.map(label => (
                <div key={label} className="py-2 text-center text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                  {label}
                </div>
              ))}
            </div>

            {/* Semanas */}
            {calWeeks.map((week, wi) => (
              <div key={wi} className="grid grid-cols-7 border-b border-border/50 last:border-b-0">
                {week.map(day => {
                  const dayStr       = format(day, "yyyy-MM-dd")
                  const inMonth      = isSameMonth(day, parsed)
                  const isCurrentDay = isToday(day)
                  const isSelected   = dayStr === date
                  const dayLessons   = (lessonsByDay[dayStr] ?? []).sort((a, b) => a.startMin - b.startMin)
                  const dayPending   = weekPendingRequests.filter(r => r.date === dayStr)
                  const visible      = dayLessons.slice(0, dayPending.length > 0 ? 2 : 3)
                  const overflow     = dayLessons.length - visible.length

                  const goDay = () => { setCurDate(dayStr); setView("day"); pushUrl(dayStr, "day") }

                  return (
                    <div
                      key={dayStr}
                      onClick={goDay}
                      className={`min-h-28 border-r border-border/50 last:border-r-0 flex flex-col transition-colors cursor-pointer hover:bg-muted/30 ${
                        inMonth ? "bg-card" : "bg-muted/20"
                      } ${isSelected && !isCurrentDay ? "ring-1 ring-inset ring-primary/30" : ""}`}
                    >
                      {/* Número do dia */}
                      <div className="flex items-center justify-between px-1.5 pt-1.5 pb-1">
                        <span className={`inline-flex w-6 h-6 items-center justify-center rounded-full text-xs font-bold ${
                          isCurrentDay
                            ? "bg-primary text-white"
                            : inMonth
                            ? "text-foreground"
                            : "text-muted-foreground/50"
                        }`}>
                          {format(day, "d")}
                        </span>
                        <div className="flex items-center gap-0.5">
                          {dayLessons.length > 0 && (
                            <span className={`text-[9px] font-medium px-1 rounded ${
                              inMonth ? "text-primary/70" : "text-muted-foreground/40"
                            }`}>
                              {dayLessons.length}
                            </span>
                          )}
                          {dayPending.length > 0 && inMonth && (
                            <span className="text-[9px] font-semibold px-1 rounded bg-orange-100 text-orange-600">
                              !{dayPending.length}
                            </span>
                          )}
                        </div>
                      </div>

                      {inMonth && <SeloFeriado dia={dayStr} className="mx-1 mb-0.5 self-start" />}

                      {/* Pills de aula */}
                      <div className="flex-1 px-1 pb-1.5 space-y-0.5">
                        {visible.map(lesson => {
                          const { bg, text: txtCls } = STATUS_STYLE[lesson.status]
                          return (
                            <button
                              key={lesson.id}
                              className={`w-full text-left rounded px-1.5 py-0.5 text-[10px] font-medium truncate transition-opacity hover:opacity-80 ${bg} ${txtCls} ${!inMonth ? "opacity-40" : ""}`}
                              onClick={e => { e.stopPropagation(); setSelectedLesson(lesson) }}
                            >
                              {lesson.time} {lesson.studentName.split(" ")[0]}
                            </button>
                          )
                        })}
                        {dayPending.slice(0, 1).map(req => (
                          <button
                            key={req.id}
                            className={`w-full text-left rounded px-1.5 py-0.5 text-[10px] font-medium truncate border border-dashed border-orange-400 bg-orange-50 text-orange-800 transition-opacity hover:opacity-80 ${!inMonth ? "opacity-40" : ""}`}
                            onClick={e => { e.stopPropagation(); setSelectedPending(req) }}
                          >
                            ⏳ {req.time} {req.studentName.split(" ")[0]}
                          </button>
                        ))}
                        {overflow > 0 && (
                          <button
                            className="w-full text-left text-[10px] text-muted-foreground px-1.5 py-0.5 hover:bg-muted/50 rounded transition-colors"
                            onClick={e => { e.stopPropagation(); goDay() }}
                          >
                            +{overflow + dayPending.slice(1).length} mais
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        )}

        {/* ── VISUALIZAÇÃO: SEMANA ─────────────────────────── */}
        {view === "week" && (
          <div ref={gradeRef} className="overflow-auto" style={estiloGrade}>
            <div className="grid" style={{ gridTemplateColumns: `repeat(7, minmax(130px, 1fr))`, minWidth: 910 }}>
              {weekDays.map(day => {
                const dayStr    = format(day, "yyyy-MM-dd")
                const isCurrentDay = isToday(day)
                const isActiveDay  = dayStr === date
                const dayLessons   = visibleWeek
                  .filter(l => l.date === dayStr)
                  .sort((a, b) => a.startMin - b.startMin)

                return (
                  <div
                    key={dayStr}
                    className={`flex flex-col border-l border-border/50 first:border-l-0 ${
                      isActiveDay ? "bg-primary/3" : ""
                    }`}
                  >
                    {/* Cabeçalho do dia */}
                    <button
                      className={`sticky top-0 z-10 flex flex-col items-center px-2 py-2.5 border-b border-border backdrop-blur-sm transition-colors hover:bg-muted/40 ${
                        isCurrentDay
                          ? "bg-primary/10"
                          : "bg-background/95"
                      }`}
                      onClick={() => {
                        setCurDate(dayStr)
                        setView("day")
                        pushUrl(dayStr, "day")
                      }}
                    >
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {format(day, "EEE", { locale: ptBR })}
                      </p>
                      <p className={`text-2xl font-bold leading-tight ${isCurrentDay ? "text-primary" : ""}`}>
                        {format(day, "d")}
                      </p>
                      <SeloFeriado dia={dayStr} />
                      <span className={`inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded-full mt-0.5 font-medium ${
                        dayLessons.length > 0
                          ? "bg-primary/15 text-primary"
                          : "text-muted-foreground/40"
                      }`}>
                        {dayLessons.length > 0 ? dayLessons.length : "—"}
                        {dayLessons.length > 0 && (dayLessons.length === 1 ? " aula" : " aulas")}
                      </span>
                      {weekPendingRequests.filter(r => r.date === dayStr).length > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded-full mt-0.5 font-semibold bg-orange-100 text-orange-700 border border-orange-200">
                          <AlertCircle className="w-2.5 h-2.5" />
                          {weekPendingRequests.filter(r => r.date === dayStr).length}
                        </span>
                      )}
                    </button>

                    {/* Lista de aulas do dia */}
                    <div className="flex-1 p-1.5 space-y-1 min-h-48">
                      {dayLessons.length === 0 && weekPendingRequests.filter(r => r.date === dayStr).length === 0 ? (
                        <div className="flex items-center justify-center h-20">
                          <span className="text-[10px] text-muted-foreground/30">sem aulas</span>
                        </div>
                      ) : (
                        <>
                        {dayLessons.map(lesson => {
                          const tName = effectiveTeachers.find(t => t.id === lesson.teacherId)?.name ?? ""
                          const { bg, text: txtCls } = STATUS_STYLE[lesson.status]
                          return (
                            <button
                              key={lesson.id}
                              className={`w-full text-left rounded-md px-2 py-1.5 transition-opacity hover:opacity-80 active:opacity-60 ${bg} ${txtCls}`}
                              onClick={() => setSelectedLesson(lesson)}
                            >
                              <p className="text-[11px] font-bold">{lesson.time}</p>
                              <p className="text-[11px] font-semibold truncate">
                                {lesson.studentName.split(" ")[0]}
                                {lesson.studentName.split(" ")[1] && (
                                  <span className="opacity-80"> {lesson.studentName.split(" ")[1][0]}.</span>
                                )}
                              </p>
                              <p className="text-[9px] opacity-75 truncate">
                                {tName.split(" ")[0]} · {lesson.subjectName}
                              </p>
                            </button>
                          )
                        })}
                        {weekPendingRequests.filter(r => r.date === dayStr).map(req => (
                          <button
                            key={req.id}
                            className="w-full text-left rounded-md px-2 py-1.5 border-2 border-dashed border-orange-400 bg-orange-50 text-orange-900 transition-all hover:bg-orange-100 active:opacity-70"
                            onClick={() => setSelectedPending(req)}
                          >
                            <p className="text-[11px] font-bold flex items-center gap-1">
                              {req.time} <AlertCircle className="w-2.5 h-2.5 opacity-60" />
                            </p>
                            <p className="text-[11px] font-semibold truncate">
                              {req.studentName.split(" ")[0]}
                              {req.studentName.split(" ")[1] && (
                                <span className="opacity-75"> {req.studentName.split(" ")[1][0]}.</span>
                              )}
                            </p>
                            <p className="text-[9px] opacity-70 truncate">
                              {effectiveTeachers.find(t => t.id === req.teacherId)?.name.split(" ")[0]} · {req.subjectName}
                            </p>
                          </button>
                        ))}
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* ── VISUALIZAÇÃO: DIA ────────────────────────────── */}
        {view === "day" && (
          <div ref={gradeRef} className="flex overflow-hidden relative" style={estiloGrade}>
            {canScrollRight && (
              <div className="pointer-events-none absolute right-0 top-0 bottom-0 z-40 flex items-center justify-end w-20"
                style={{ background: "linear-gradient(to left, hsl(var(--background)) 10%, transparent 100%)" }}>
                <div className="mr-2 flex flex-col items-center gap-1 text-muted-foreground animate-pulse">
                  <ChevronRight className="w-5 h-5" />
                  <span className="text-[10px] font-medium leading-tight text-center">mais<br/>prof.</span>
                </div>
              </div>
            )}
            <div ref={scrollRef} className="flex-1 min-w-0 overflow-auto">
            <div style={{ minWidth: totalW }}>

              {/* Cabeçalho de professores (sticky top) */}
              <div className="sticky top-0 z-20 flex border-b border-border bg-background/95 backdrop-blur-sm">
                <div
                  style={{ width: TIME_W, minWidth: TIME_W }}
                  className="sticky left-0 z-30 bg-background/95 border-r border-border shrink-0 flex flex-col items-center justify-center gap-0.5 py-2">
                  <span className="text-[10px] font-bold text-primary tabular-nums">{roomCount}</span>
                  <span className="text-[9px] text-muted-foreground leading-tight">sala{roomCount !== 1 ? "s" : ""}</span>
                </div>
                {effectiveTeachers.map(t => {
                  const carga        = cargaDoDia.get(t.id)!
                  const count        = carga.aulas
                  const compromissos = carga.itens - carga.linhasDeAula
                  // Só exibe pendências se o professor tem disponibilidade hoje
                  const pendingCount = t.slots.length > 0
                    ? pendingRequests.filter(r => r.teacherId === t.id).length
                    : 0
                  const available    = t.slots.length > 0
                  const firstName    = t.name.split(" ")[0]
                  const lastName     = t.name.split(" ").slice(1).join(" ")

                  return (
                    <div
                      key={t.id}
                      // Estica para ocupar a largura da tela (mínimo COL_W)
                      style={{ flex: "1 1 0", minWidth: COL_W }}
                      className={`px-2 py-1.5 border-l border-border flex flex-col items-center gap-0.5 ${
                        !available ? "bg-muted/25" : ""
                      }`}
                    >
                      {/* Nome */}
                      <p className="text-xs font-bold leading-tight truncate w-full text-center">
                        {firstName}
                        {lastName && (
                          <span className="hidden lg:inline font-normal text-muted-foreground"> {lastName}</span>
                        )}
                      </p>

                      {/* Disponibilidade + contadores numa linha só (cabeçalho compacto) */}
                      <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap justify-center">
                      {available ? (
                        <div className="flex items-center gap-1 flex-wrap justify-center">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                          {t.slots.map((s, i) => (
                            <span key={i} className="text-[10px] text-emerald-700 font-medium tabular-nums">
                              {i > 0 && <span className="text-muted-foreground/50 mx-0.5">·</span>}
                              {String(Math.floor(s.start / 60)).padStart(2, "0")}h–{String(Math.floor(s.end / 60)).padStart(2, "0")}h
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[10px] text-muted-foreground/50 italic">
                          {isPastDay ? "dia já passado" : "sem agenda hoje"}
                        </span>
                      )}

                      {/* Contadores */}
                      <div className="flex items-center gap-1.5 flex-wrap justify-center">
                        {count > 0 ? (
                          <span className="text-[10px] text-muted-foreground tabular-nums">
                            {fmtAulas(count)} aula{count !== 1 ? "s" : ""}
                          </span>
                        ) : compromissos > 0 ? (
                          // "1 aula" para quem só tem um recado no dia enganava
                          <span className="text-[10px] text-muted-foreground tabular-nums">
                            {compromissos} compromisso{compromissos !== 1 ? "s" : ""}
                          </span>
                        ) : (
                          <span className="text-[10px] text-muted-foreground/40">livre</span>
                        )}
                        {pendingCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[9px] bg-orange-100 text-orange-700 border border-orange-200 px-1.5 py-0.5 rounded-full font-bold leading-none">
                            <AlertCircle className="w-2.5 h-2.5 shrink-0" />
                            {pendingCount}
                          </span>
                        )}
                      </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Corpo: horários + colunas */}
              <div className="flex relative">
                {/* Coluna de horários (sticky left) */}
                <div
                  style={{ width: TIME_W, minWidth: TIME_W, height: TOTAL * HOUR_H }}
                  className="sticky left-0 z-10 bg-background border-r border-border shrink-0"
                >
                  {hours.map(h => {
                    const used = roomUsage(h)
                    const full = used >= roomCount
                    const warn = used === roomCount - 1
                    return (
                      <div key={h} style={{ height: HOUR_H }}
                        className={`flex flex-col items-end justify-start pr-1.5 pt-1 border-b border-border/30 ${
                          full ? "bg-red-50/60 dark:bg-red-950/20" :
                          warn ? "bg-yellow-50/60 dark:bg-yellow-950/20" : ""
                        }`}>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {String(h).padStart(2, "0")}:00
                        </span>
                        {used > 0 && (
                          <span className={`text-[9px] tabular-nums font-medium leading-tight ${
                            full ? "text-red-600" : warn ? "text-yellow-600" : "text-muted-foreground/60"
                          }`}>
                            {used}/{roomCount}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>

                {/* Colunas dos professores */}
                {effectiveTeachers.map((t, colIdx) => {
                  const hasAvailToday = t.slots.length > 0
                  const canSchedule   = hasAvailToday && !!students?.length
                  const ghostTime     = hoveredCell?.teacherId === t.id
                    ? `${String(Math.floor(hoveredCell.timeMin / 60)).padStart(2, "0")}:${String(hoveredCell.timeMin % 60).padStart(2, "0")}`
                    : null

                  return (
                    <div
                      key={t.id}
                      style={{ flex: "1 1 0", minWidth: COL_W, height: TOTAL * HOUR_H }}
                      className={`relative ${colIdx > 0 ? "border-l border-border/50" : ""} ${
                        !hasAvailToday ? "bg-muted/25" : ""
                      } ${canSchedule ? "cursor-cell" : "cursor-default"}`}
                      onMouseMove={(e) => handleMouseMove(t, e)}
                      onMouseLeave={() => setHoveredCell(null)}
                      onClick={(e) => handleColumnClick(t, e)}
                      data-coluna-professor={t.id}
                    >
                      {/* Onde a aula vai cair enquanto é arrastada */}
                      {arrastando?.ativo && alvoArraste?.teacherId === t.id && (
                        <div
                          style={{ top: px(alvoArraste.startMin - START * 60), height: Math.max(px(arrastando.duration), 32), left: 3, right: 3 }}
                          className="absolute z-30 rounded-lg border-2 border-dashed border-primary bg-primary/15 pointer-events-none flex items-start justify-center pt-0.5"
                        >
                          <span className="text-[11px] font-bold text-primary tabular-nums">
                            {String(Math.floor(alvoArraste.startMin / 60)).padStart(2, "0")}:{String(alvoArraste.startMin % 60).padStart(2, "0")}
                          </span>
                        </div>
                      )}

                      {/* Disponibilidade (fundo verde) */}
                      {t.slots.map((slot, i) => {
                        const top    = px(slot.start - START * 60)
                        const height = px(slot.end - slot.start)
                        if (top < 0 || height <= 0) return null
                        return (
                          <div key={i}
                            style={{ top, height, left: 0, right: 0 }}
                            className="absolute bg-emerald-50/70 dark:bg-emerald-950/20 pointer-events-none z-0"
                          />
                        )
                      })}

                      {/* Linhas de hora */}
                      {hours.map(h => (
                        <div key={h}
                          style={{ top: (h - START) * HOUR_H }}
                          className="absolute inset-x-0 border-t border-border/30 pointer-events-none z-1"
                        />
                      ))}
                      {hours.map(h => (
                        <div key={`hh${h}`}
                          style={{ top: (h - START) * HOUR_H + HOUR_H / 2 }}
                          className="absolute inset-x-0 border-t border-border/15 border-dashed pointer-events-none z-1"
                        />
                      ))}

                      {/* Ghost block — preview de horário ao hover */}
                      {ghostTime && (
                        <div
                          style={{
                            top:    px(hoveredCell!.timeMin - START * 60),
                            height: px(60),
                            left:   3,
                            right:  3,
                          }}
                          className="absolute rounded-lg border-2 border-dashed border-primary/70 bg-primary/10 pointer-events-none z-5 flex flex-col items-center justify-center gap-0.5 select-none"
                        >
                          <Plus className="w-3.5 h-3.5 text-primary/60" />
                          <span className="text-[12px] font-bold text-primary">{ghostTime}</span>
                          <span className="text-[9px] text-primary/60">clique para agendar</span>
                        </div>
                      )}


                      {/* Solicitações pendentes */}
                      {pendingRequests.filter(r => r.teacherId === t.id).map(req => (
                        <PendingBlock key={req.id} req={req} onSelect={setSelectedPending} />
                      ))}

                      {/* Blocos de aula (sobre as pendentes) */}
                      {byTeacher(t.id).map(lesson => (
                        <LessonBlock
                          key={lesson.id}
                          lesson={lesson}
                          onSelect={setSelectedLesson}
                          onArrastar={lesson.lessonType === "INDIVIDUAL" || lesson.lessonType === "GROUP"
                            ? (l, e) => {
                                setHoveredCell(null)
                                setArrastando({ ...l, offsetY: e.clientY - e.currentTarget.getBoundingClientRect().top, x0: e.clientX, y0: e.clientY, ativo: false })
                              }
                            : undefined}
                          sendoArrastada={!!arrastando?.ativo && arrastando.id === lesson.id}
                          onEsticar={lesson.lessonType === "INDIVIDUAL" || lesson.lessonType === "GROUP"
                            ? (l, e) => {
                                setHoveredCell(null)
                                // Até a próxima aula do professor (anotação não conta), o fim da grade e 3h
                                const proxima = byTeacher(t.id)
                                  .filter((o) => o.id !== l.id && o.startMin >= l.startMin + 1 && !(o.lessonType === "COMPROMISSO" && !o.blocksAgenda))
                                  .reduce((m, o) => Math.min(m, o.startMin), END * 60)
                                const ateProxima = proxima - l.startMin
                                const motivo: MotivoLimite =
                                  ateProxima >= DURACAO_MAX_ARRASTE ? "3h" : proxima === END * 60 ? "fim" : "proxima"
                                const max = Math.max(l.duration, Math.floor(Math.min(DURACAO_MAX_ARRASTE, ateProxima) / 30) * 30)
                                setEsticando({ lesson: l, y0: e.clientY, max, motivo, duracao: l.duration })
                              }
                            : undefined}
                          duracaoVisual={esticando?.lesson.id === lesson.id ? esticando.duracao : undefined}
                        />
                      ))}
                      {esticando && esticando.lesson.teacherId === t.id && (
                        <IndicadorEsticar lesson={esticando.lesson} duracao={esticando.duracao} max={esticando.max} motivo={esticando.motivo} />
                      )}
                    </div>
                  )
                })}

                {/* Linha de horário atual — única, sobre todas as colunas */}
                {nowTop !== null && (
                  <div
                    style={{ top: nowTop, left: TIME_W }}
                    className="absolute right-0 z-20 pointer-events-none"
                  >
                    <span className="absolute -left-1.5 -top-1.5 flex h-3 w-3">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500" />
                    </span>
                    <div className="h-[2px] w-full bg-gradient-to-r from-red-500 via-red-400 to-transparent" />
                    <span className="absolute left-2 -top-[10px] bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-sm shadow-red-300 leading-none">
                      {nowLabel}
                    </span>
                  </div>
                )}
              </div>

            </div>
            </div>{/* fim flex-1 overflow-auto */}
          </div>
        )}

        {effectiveTeachers.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center gap-2">
            <CalendarDays className="w-10 h-10 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">Nenhum professor cadastrado</p>
          </div>
        )}
      </div>

      {/* ── Modais ───────────────────────────────────────────── */}
      {selectedLesson && (
        <LessonDetailModal
          lesson={selectedLesson}
          teacherName={effectiveTeachers.find(t => t.id === selectedLesson.teacherId)?.name ?? ""}
          onClose={() => { setSelectedLesson(null); fetchData(curDate, view) }}
          notificationStatus={notificationStatus}
        />
      )}
      {selectedPending && (
        <PendingApprovalModal
          req={selectedPending}
          teacherName={effectiveTeachers.find(t => t.id === selectedPending.teacherId)?.name ?? ""}
          lessons={lessons}
          onClose={() => { setSelectedPending(null); fetchData(curDate, view) }}
        />
      )}
      {slotChooser && (
        <SlotTypeChooser
          slot={slotChooser}
          date={curDate}
          onPick={(type) => {
            const pf = { teacherId: slotChooser.teacherId, time: slotChooser.time }
            if (type === "individual") {
              setQuickSchedule(slotChooser)
            } else {
              setPrefill(pf)
              if (type === "dupla")  setShowDuoDialog(true)
              if (type === "grupo")  setShowGroupDialog(true)
              if (type === "aulao")  setShowAulaoDialog(true)
            }
            setSlotChooser(null)
          }}
          onClose={() => setSlotChooser(null)}
        />
      )}
      {quickSchedule && students && (
        <QuickScheduleModal
          schedule={quickSchedule}
          date={curDate}
          students={students}
          teachers={effectiveTeachers}
          onClose={() => { setQuickSchedule(null); fetchData(curDate, view) }}
        />
      )}
      {showDuoDialog && allStudents && (
        <CreateDuoLessonDialog
          open={showDuoDialog}
          onClose={() => { setShowDuoDialog(false); setPrefill(null); fetchData(curDate, view) }}
          students={students ?? allStudents}
          teachers={effectiveTeachers.map(t => ({
            id:           t.id,
            name:         t.name,
            teachingMode: t.teachingMode,
            subjects:     t.subjects ?? [],
          }))}
          defaultDate={curDate}
          defaultTeacherId={prefill?.teacherId}
          defaultTime={prefill?.time}
        />
      )}
      {showGroupDialog && allStudents && (
        <CreateGroupLessonDialog
          open={showGroupDialog}
          onClose={() => { setShowGroupDialog(false); setPrefill(null); fetchData(curDate, view) }}
          students={allStudents}
          teachers={effectiveTeachers.map(t => ({
            id:           t.id,
            name:         t.name,
            teachingMode: t.teachingMode,
            subjects:     t.subjects ?? [],
          }))}
          defaultDate={curDate}
          defaultTeacherId={prefill?.teacherId}
          defaultTime={prefill?.time}
        />
      )}
      {(showAulaoDialog || showEtecDialog) && (
        <CreateAulaoDialog
          open
          etec={showEtecDialog}
          onClose={() => { setShowAulaoDialog(false); setShowEtecDialog(false); setPrefill(null); fetchData(curDate, view) }}
          onCreated={handleAulaoCreated}
          students={allStudents ?? []}
          teachers={effectiveTeachers.map(t => ({
            id:           t.id,
            name:         t.name,
            teachingMode: t.teachingMode,
            subjects:     t.subjects ?? [],
          }))}
          defaultDate={curDate}
          defaultTeacherId={prefill?.teacherId}
          defaultTime={prefill?.time}
        />
      )}
      {showCommitmentDialog && (
        <CreateCommitmentDialog
          open={showCommitmentDialog}
          onClose={() => { setShowCommitmentDialog(false); fetchData(curDate, view) }}
          teachers={effectiveTeachers.map(t => ({ id: t.id, name: t.name }))}
          defaultDate={curDate}
        />
      )}
      {/* Card "na mão": segue o mouse e diz para onde a aula vai */}
      {arrastando?.ativo && mouseArraste && (
        <div
          style={{ left: mouseArraste.x + 12, top: mouseArraste.y + 12 }}
          className="pointer-events-none fixed z-[100] rounded-lg border-2 border-primary bg-background px-2.5 py-1.5 text-xs shadow-xl"
        >
          <p className="font-semibold">{arrastando.studentName || arrastando.title} · {arrastando.subjectName}</p>
          <p className="text-primary font-medium">
            {alvoArraste
              ? `→ ${effectiveTeachers.find((t) => t.id === alvoArraste.teacherId)?.name.split(" ")[0] ?? ""} às ${hhmm(alvoArraste.startMin)}`
              : "Solte na coluna de um professor"}
          </p>
        </div>
      )}
      {movendo && (
        <MoverAulaDialog
          lesson={movendo.lesson}
          teacherDe={effectiveTeachers.find((t) => t.id === movendo.lesson.teacherId)}
          teacherPara={movendo.teacher}
          startMin={movendo.startMin}
          date={curDate}
          onClose={() => setMovendo(null)}
          onMovida={() => { congelarOrdem.current = true; setMovendo(null); fetchData(curDate, view) }}
        />
      )}
      {esticada && (
        <EsticarAulaDialog
          lesson={esticada.lesson}
          duracao={esticada.duracao}
          onClose={() => setEsticada(null)}
          onSalva={() => { congelarOrdem.current = true; setEsticada(null); fetchData(curDate, view) }}
        />
      )}

      {showExportDialog && (
        <ExportAgendaDialog
          open={showExportDialog}
          onClose={() => setShowExportDialog(false)}
          dateStr={curDate}
          teachers={effectiveTeachers}
          lessons={lessons}
        />
      )}
    </>
  )
}
