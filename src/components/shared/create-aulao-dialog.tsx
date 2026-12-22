"use client"

import { confirmarFeriado } from "@/lib/feriados"
import { NotaFeriado } from "@/components/shared/feriado"
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import { Button }  from "@/components/ui/button"
import { Badge }   from "@/components/ui/badge"
import { createAulaoAction } from "@/lib/actions/lesson-request"
import { toast }   from "sonner"
import {
  Users, Loader2, MapPin, Wifi, Building2, Home, X, BookOpen,
} from "lucide-react"
import { addDays, addMonths, addWeeks, endOfMonth, format, parseISO } from "date-fns"
import { mensagemDeErro } from "@/lib/error-message"
import { ouFalhe } from "@/lib/action-result"
import { CURSINHO_AULAS } from "@/lib/constants/student-tags"
import { TeacherSubjectPicker } from "@/components/shared/teacher-subject-picker"

const DIAS_DA_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]
const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]
/** Ano letivo de quem lança a partir de uma data: em nov/dez já é o ano seguinte. */
const anoDoCurso = (dia: string) => Number(dia.slice(0, 4)) + (Number(dia.slice(5, 7)) >= 11 ? 1 : 0)

interface StudentOption { id: string; name: string }
interface TeacherOption {
  id:           string
  name:         string
  teachingMode: "ONLINE_ONLY" | "PRESENCIAL" | "HYBRID"
  subjects:     { id: string; name: string }[]
}

export interface AulaoCreatedPayload {
  id:         string
  teacherId:  string
  subjectId:  string
  title:      string
  date:       string // yyyy-MM-dd
  time:       string // HH:mm
  duration:   number
  modality:   "PRESENCIAL" | "ONLINE"
  capacity:   number | null
  studentIds: string[]
  recurring:  boolean
}

interface Props {
  open:        boolean
  onClose:     () => void
  students:    StudentOption[]
  teachers:    TeacherOption[]
  defaultDate?:      string
  defaultTeacherId?: string
  defaultTime?:      string
  /** Aula do cursinho ETEC: escolhe a turma em vez de título, alunos e valor. */
  etec?:       boolean
  /** Chamado logo após a criação, com os dados do aulão-base (para inserção otimista no grid). */
  onCreated?:  (aulao: AulaoCreatedPayload) => void
}

export function CreateAulaoDialog({ open, onClose, students, teachers, defaultDate, defaultTeacherId, defaultTime, etec = false, onCreated }: Props) {
  const router = useRouter()
  const today = defaultDate ?? format(new Date(), "yyyy-MM-dd")

  const [title,            setTitle]            = useState("")
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([])
  const [teacherId,        setTeacherId]        = useState(defaultTeacherId ?? "")
  const [subjectId,        setSubjectId]        = useState("")
  const [date,             setDate]             = useState(today)
  const [time,             setTime]             = useState(defaultTime ?? "09:00")
  const [duration,         setDuration]         = useState(90)
  const [modality,         setModality]         = useState<"PRESENCIAL" | "ONLINE">("PRESENCIAL")
  const [teacherOnsite,    setTeacherOnsite]    = useState(false)
  const [capacity,         setCapacity]         = useState("")
  const [isFree,           setIsFree]           = useState(true)
  const [pricePerStudent,  setPricePerStudent]  = useState("")
  const [recurrence,       setRecurrence]       = useState<"" | "WEEKLY" | "BIWEEKLY" | "MONTHLY">("")
  const [recurrenceEndsAt, setRecurrenceEndsAt] = useState("")
  // Dias da repetição semanal do ETEC (0 = domingo); a turma já traz os dela
  const [weekdays,         setWeekdays]         = useState<number[]>([])
  // Repetição mensal do cursinho: toda semana, só nos meses marcados (1 = janeiro)
  const [meses,            setMeses]            = useState<number[]>([])
  const [anoMeses,         setAnoMeses]         = useState(() => anoDoCurso(today))
  const [pending, start]   = useTransition()

  const teacher        = teachers.find(t => t.id === teacherId)
  const isOnlineOnly   = teacher?.teachingMode === "ONLINE_ONLY"
  const showLocToggle  = modality === "ONLINE" && teacher && !isOnlineOnly
  const capacityNum    = parseInt(capacity, 10) || undefined
  const maxStudents    = capacityNum ?? 50

  function toggleStudent(id: string) {
    setSelectedStudentIds(prev =>
      prev.includes(id)
        ? prev.filter(s => s !== id)
        : prev.length < maxStudents ? [...prev, id] : prev
    )
  }

  function handlePickerChange(next: { teacherId: string; subjectId: string }) {
    setTeacherId(next.teacherId)
    setSubjectId(next.subjectId)
    if (teachers.find(t => t.id === next.teacherId)?.teachingMode === "ONLINE_ONLY" && !etec) {
      setModality("ONLINE")
    }
  }

  function handleClose() {
    setTitle("")
    setSelectedStudentIds([])
    setTeacherId("")
    setSubjectId("")
    setDate(today)
    setTime("09:00")
    setDuration(90)
    setModality("PRESENCIAL")
    setTeacherOnsite(false)
    setCapacity("")
    setIsFree(true)
    setPricePerStudent("")
    setRecurrence("")
    setRecurrenceEndsAt("")
    setWeekdays([])
    setMeses([])
    setAnoMeses(anoDoCurso(today))
    onClose()
  }

  const porMes     = etec && recurrence === "MONTHLY"
  const variosDias = etec && (recurrence === "WEEKLY" || porMes)

  // Por mês: do dia 1º do primeiro mês (ou da data escolhida, se for depois) até o fim do último
  const primeiroMes = porMes && meses.length > 0 ? `${anoMeses}-${String(Math.min(...meses)).padStart(2, "0")}-01` : ""
  const inicio      = primeiroMes > date ? primeiroMes : date
  const fim         = primeiroMes ? format(endOfMonth(new Date(anoMeses, Math.max(...meses) - 1, 1)), "yyyy-MM-dd") : recurrenceEndsAt
  const diasDoCurso: string[] = []
  // Todas as datas que a repetição gera, para avisar dos feriados (mesma conta do servidor)
  const diasDaSerie: string[] = []
  if (primeiroMes) {
    for (let d = parseISO(inicio); format(d, "yyyy-MM-dd") <= fim; d = addDays(d, 1)) {
      if (weekdays.includes(d.getDay()) && meses.includes(d.getMonth() + 1)) diasDoCurso.push(format(d, "yyyy-MM-dd"))
    }
  }
  if (porMes) diasDaSerie.push(...diasDoCurso)
  else if (!recurrence || !recurrenceEndsAt) diasDaSerie.push(date)
  else if (variosDias) {
    for (let d = parseISO(date), i = 0; format(d, "yyyy-MM-dd") <= fim && i < 731; d = addDays(d, 1), i++) {
      if (weekdays.includes(d.getDay())) diasDaSerie.push(format(d, "yyyy-MM-dd"))
    }
  } else {
    let d = parseISO(date)
    for (let i = 0; i < 105 && format(d, "yyyy-MM-dd") <= fim; i++) {
      diasDaSerie.push(format(d, "yyyy-MM-dd"))
      d = recurrence === "WEEKLY" ? addWeeks(d, 1) : recurrence === "BIWEEKLY" ? addWeeks(d, 2) : addMonths(d, 1)
    }
  }

  function submit() {
    if (!title.trim()) { toast.error(etec ? "Escolha a turma do cursinho" : "Informe um título para o aulão"); return }
    if (!teacherId || !subjectId) { toast.error("Selecione professor e matéria"); return }
    if (!isFree) {
      const price = parseFloat(pricePerStudent.replace(",", "."))
      if (isNaN(price) || price <= 0) { toast.error("Informe um valor válido por aluno"); return }
    }
    if (porMes && meses.length === 0) { toast.error("Escolha os meses"); return }
    if (recurrence && !porMes && !recurrenceEndsAt) { toast.error("Informe a data final da recorrência"); return }
    if (recurrence && !porMes && recurrenceEndsAt <= date) { toast.error("A data final deve ser posterior à data do aulão"); return }

    if (variosDias && weekdays.length === 0) { toast.error("Escolha os dias da semana"); return }
    if (porMes && diasDoCurso.length === 0) { toast.error("Nenhuma aula cai nesses meses a partir da data escolhida"); return }

    if (!confirmarFeriado(diasDaSerie)) return

    start(async () => {
      try {
        const result = ouFalhe(await createAulaoAction({
          teacherId,
          subjectId,
          title:           title.trim(),
          date:            inicio,
          time,
          duration,
          modality,
          capacity:        capacityNum,
          isFree,
          pricePerStudent: isFree ? undefined : parseFloat(pricePerStudent.replace(",", ".")),
          studentIds:      selectedStudentIds,
          teacherOnsite:   modality === "ONLINE" ? teacherOnsite : undefined,
          recurrence:      recurrence
            ? {
                rule:     porMes ? "WEEKLY" : recurrence,
                endsAt:   fim,
                weekdays: variosDias ? weekdays : undefined,
                months:   porMes ? meses : undefined,
              }
            : undefined,
        }))
        toast.success(!etec ? "Aulão criado com sucesso"
          : result.total > 1 ? `${result.total} aulas do cursinho criadas` : "Aula do cursinho criada")
        router.refresh()
        // Se a data inicial não é um dos dias da série, não há aula nela para mostrar
        if (result?.id && (porMes ? diasDoCurso[0] === date : !variosDias || weekdays.includes(parseISO(date).getDay()))) {
          onCreated?.({
            id:         result.id,
            teacherId,
            subjectId,
            title:      title.trim(),
            date,
            time,
            duration,
            modality,
            capacity:   capacityNum ?? null,
            studentIds: selectedStudentIds,
            recurring:  !!recurrence,
          })
        }
        handleClose()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Erro ao criar aulão"))
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) handleClose() }}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-violet-600" />
            {etec ? "Nova aula de cursinho" : "Criar Aulão"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Turma do cursinho */}
          {etec && (
            <div>
              <p className="text-xs font-medium">Turma <span className="text-destructive">*</span></p>
              <div className="mt-1 grid grid-cols-2 gap-1.5">
                {CURSINHO_AULAS.map(a => (
                  <button
                    key={a.titulo}
                    type="button"
                    aria-pressed={title === a.titulo}
                    onClick={() => {
                      setTitle(a.titulo)
                      setModality(a.turmaId ? "PRESENCIAL" : "ONLINE")
                      setWeekdays(a.dias.length > 0 ? a.dias : date ? [parseISO(date).getDay()] : [])
                    }}
                    className={`rounded-lg border px-2 py-2 text-sm font-medium transition-colors ${
                      title === a.titulo
                        ? "bg-violet-600 text-white border-violet-600"
                        : "bg-background text-muted-foreground border-input hover:bg-muted/50"
                    }`}
                  >
                    {a.botao}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Presencial: a turma toda e o professor aparecem no Exportar Agenda. Online: só o professor.
              </p>
            </div>
          )}

          {/* Título */}
          {!etec && <div>
            <label className="text-xs font-medium">
              Título <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              placeholder="ex: Revisão ENEM – Matemática"
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>}

          {/* Matéria + professor, filtrando um pelo outro */}
          <TeacherSubjectPicker
            teachers={teachers}
            teacherId={teacherId}
            subjectId={subjectId}
            onChange={handlePickerChange}
          />

          {/* Data, Hora e Duração */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium">Data <span className="text-destructive">*</span></label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div>
              <label className="text-xs font-medium">Horário <span className="text-destructive">*</span></label>
              <input type="time" value={time} onChange={e => setTime(e.target.value)}
                className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div>
              <label className="text-xs font-medium">Duração (min)</label>
              <input type="number" min={30} max={240} step={15} value={duration}
                onChange={e => setDuration(parseInt(e.target.value, 10) || 90)}
                className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
          </div>

          {/* Recorrência */}
          <div>
            <label className="text-xs font-medium">Recorrência</label>
            <div className="mt-1 grid grid-cols-4 gap-1.5">
              {(["", "WEEKLY", "BIWEEKLY", "MONTHLY"] as const).map(rule => (
                <button
                  key={rule}
                  type="button"
                  onClick={() => {
                    setRecurrence(rule)
                    // Curso costuma ir de fevereiro a dezembro: já vem marcado, é só ajustar
                    if (etec && rule === "MONTHLY" && meses.length === 0) setMeses([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
                  }}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
                    recurrence === rule
                      ? "bg-violet-600 text-white border-violet-600"
                      : "bg-background text-muted-foreground border-input hover:bg-muted/50"
                  }`}
                >
                  {rule === "" ? "Nenhuma" : rule === "WEEKLY" ? "Semanal" : rule === "BIWEEKLY" ? "Quinzenal" : "Mensal"}
                </button>
              ))}
            </div>
          </div>

          {/* Dias da semana da repetição */}
          {variosDias && (
            <div>
              <p className="text-xs font-medium">Repetir em <span className="text-destructive">*</span></p>
              <div className="mt-1 grid grid-cols-7 gap-1.5">
                {DIAS_DA_SEMANA.map((dia, i) => {
                  const marcado = weekdays.includes(i)
                  return (
                    <button
                      key={dia}
                      type="button"
                      aria-pressed={marcado}
                      onClick={() => setWeekdays(prev => marcado ? prev.filter(d => d !== i) : [...prev, i])}
                      className={`rounded-lg border py-1.5 text-xs font-medium transition-colors ${
                        marcado
                          ? "bg-violet-600 text-white border-violet-600"
                          : "bg-background text-muted-foreground border-input hover:bg-muted/50"
                      }`}
                    >
                      {dia}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Mesmo professor, matéria e horário em todos os dias marcados.
              </p>
            </div>
          )}

          {/* Meses do curso */}
          {porMes && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium">Meses <span className="text-destructive">*</span></p>
                <select
                  aria-label="Ano do curso"
                  value={anoMeses}
                  onChange={e => setAnoMeses(Number(e.target.value))}
                  className="h-7 rounded-lg border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  {[...new Set([Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1, anoMeses])].sort().map(a => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
              <div className="mt-1 grid grid-cols-6 gap-1.5">
                {MESES.map((nome, i) => {
                  const marcado = meses.includes(i + 1)
                  return (
                    <button
                      key={nome}
                      type="button"
                      aria-pressed={marcado}
                      onClick={() => setMeses(prev => marcado ? prev.filter(m => m !== i + 1) : [...prev, i + 1])}
                      className={`rounded-lg border py-1.5 text-xs font-medium transition-colors ${
                        marcado
                          ? "bg-violet-600 text-white border-violet-600"
                          : "bg-background text-muted-foreground border-input hover:bg-muted/50"
                      }`}
                    >
                      {nome}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {diasDoCurso.length > 0
                  ? `Vai criar ${diasDoCurso.length} aula${diasDoCurso.length > 1 ? "s" : ""}, de ${format(parseISO(diasDoCurso[0]), "dd/MM/yyyy")} a ${format(parseISO(diasDoCurso[diasDoCurso.length - 1]), "dd/MM/yyyy")}.`
                  : "Escolha os dias e os meses. As aulas começam a partir da data lá de cima."}
              </p>
            </div>
          )}

          {/* Data final da recorrência */}
          {recurrence && !porMes && (
            <div>
              <label className="text-xs font-medium">
                Repetir até <span className="text-destructive">*</span>
              </label>
              <input
                type="date"
                value={recurrenceEndsAt}
                min={date}
                onChange={e => setRecurrenceEndsAt(e.target.value)}
                className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          )}

          <NotaFeriado dias={recurrence ? diasDaSerie : date} />

          {/* Capacidade */}
          {!etec && <div>
            <label className="text-xs font-medium">Capacidade máxima (opcional)</label>
            <input
              type="number"
              min={1}
              max={200}
              placeholder="ex: 18"
              value={capacity}
              onChange={e => setCapacity(e.target.value)}
              className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>}

          {/* Modalidade — no ETEC, vem da turma escolhida */}
          {!etec && <div>
            <label className="text-xs font-medium">Modalidade</label>
            {isOnlineOnly ? (
              <div className="mt-1 flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-700">
                <Wifi className="w-3.5 h-3.5" /> Online (professor só atende remotamente)
              </div>
            ) : (
              <div className="mt-1 flex rounded-lg border border-input overflow-hidden">
                <button type="button" onClick={() => setModality("PRESENCIAL")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    modality === "PRESENCIAL" ? "bg-primary text-white" : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}>
                  <MapPin className="w-3.5 h-3.5" /> Presencial
                </button>
                <button type="button" onClick={() => setModality("ONLINE")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    modality === "ONLINE" ? "bg-primary text-white" : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}>
                  <Wifi className="w-3.5 h-3.5" /> Online
                </button>
              </div>
            )}
          </div>}

          {/* Localização do professor */}
          {showLocToggle && (
            <div>
              <label className="text-xs font-medium">Local do professor</label>
              <div className="mt-1 flex rounded-lg border border-input overflow-hidden">
                <button type="button" onClick={() => setTeacherOnsite(false)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    !teacherOnsite ? "bg-muted text-foreground font-medium" : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}>
                  <Home className="w-3.5 h-3.5" /> Em casa
                </button>
                <button type="button" onClick={() => setTeacherOnsite(true)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm transition-colors ${
                    teacherOnsite ? "bg-amber-100 text-amber-800 font-medium" : "bg-background text-muted-foreground hover:bg-muted/50"
                  }`}>
                  <Building2 className="w-3.5 h-3.5" /> Na sede
                </button>
              </div>
            </div>
          )}

          {/* Gratuito toggle */}
          {!etec && <div className="flex items-center justify-between p-3 rounded-lg border border-input bg-muted/20">
            <div>
              <p className="text-sm font-medium">Aulão gratuito</p>
              <p className="text-xs text-muted-foreground">Não cobra nenhum pacote ou valor dos alunos</p>
            </div>
            <button
              type="button"
              onClick={() => setIsFree(v => !v)}
              className={`relative w-10 h-6 rounded-full transition-colors ${isFree ? "bg-primary" : "bg-muted-foreground/30"}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${isFree ? "translate-x-4" : ""}`} />
            </button>
          </div>}

          {/* Valor por aluno (se não for gratuito) */}
          {!isFree && (
            <div>
              <label className="text-xs font-medium">
                Valor por aluno (R$) <span className="text-destructive">*</span>
              </label>
              <div className="relative mt-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">R$</span>
                <input
                  type="number" min="0" step="0.01" placeholder="0,00"
                  value={pricePerStudent} onChange={e => setPricePerStudent(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </div>
          )}

          {/* Alunos (opcional) */}
          {!etec && <div>
            <label className="text-xs font-medium">
              Alunos (opcional)
              <span className="text-muted-foreground ml-1">
                ({selectedStudentIds.length} selecionado{selectedStudentIds.length !== 1 ? "s" : ""}
                {capacityNum ? ` / ${capacityNum}` : ""})
              </span>
            </label>

            {selectedStudentIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1 mb-2">
                {selectedStudentIds.map(id => {
                  const name = students.find(s => s.id === id)?.name ?? id
                  return (
                    <Badge key={id} variant="secondary" className="gap-1 pl-2 pr-1 cursor-pointer hover:bg-destructive/10"
                      onClick={() => toggleStudent(id)}>
                      {name}<X className="w-3 h-3" />
                    </Badge>
                  )
                })}
              </div>
            )}

            <div className="max-h-36 overflow-y-auto rounded-lg border border-input bg-background divide-y">
              {students.map(s => {
                const selected = selectedStudentIds.includes(s.id)
                const disabled = !selected && selectedStudentIds.length >= maxStudents
                return (
                  <button key={s.id} type="button" disabled={disabled} onClick={() => toggleStudent(s.id)}
                    className={`w-full text-left px-3 py-2 text-sm transition-colors ${
                      selected ? "bg-primary/10 text-primary font-medium"
                      : disabled ? "text-muted-foreground/40 cursor-not-allowed"
                      : "hover:bg-muted/50"
                    }`}>
                    {s.name}
                  </button>
                )
              })}
            </div>
          </div>}
        </div>

        <DialogFooter className="mt-2">
          <Button variant="outline" onClick={handleClose} disabled={pending}>Cancelar</Button>
          <Button onClick={submit} disabled={pending} className="bg-violet-600 hover:bg-violet-700 text-white">
            {pending
              ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Criando...</>
              : <><Users className="w-4 h-4 mr-2" /> {etec ? "Criar aula" : "Criar Aulão"}</>
            }
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
