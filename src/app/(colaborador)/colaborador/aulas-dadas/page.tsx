// Aulas dadas: quantas aulas cada professor (ou aluno) teve no dia, na semana
// ou no mês. Feita para o dia a dia do colaborador ("quantas aulas eu dei essa
// semana?"), por isso não mostra nenhum valor em dinheiro.
//
// "Aula" segue a regra da casa: 60 min = 1 aula (uma de 90 min conta 1,5).
// Compromisso de agenda não entra.
import Link from "next/link"
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isValid, parseISO, startOfMonth, startOfWeek } from "date-fns"
import { ptBR } from "date-fns/locale"
import { ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react"
import type { LessonStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { PageHeader } from "@/components/shared/page-header"
import { formatBR, nowBrazil, parseBrazilDateTime } from "@/lib/datetime"

export const dynamic = "force-dynamic"

type Escala = "dia" | "semana" | "mes"
type Visao  = "professores" | "alunos"

interface Params {
  escala?: string
  data?:   string
  ver?:    string
  prof?:   string
  q?:      string
}

const ESCALAS: { id: Escala; label: string }[] = [
  { id: "dia",    label: "Dia" },
  { id: "semana", label: "Semana" },
  { id: "mes",    label: "Mês" },
]

const STATUS_LABEL: Record<LessonStatus, { label: string; cls: string }> = {
  COMPLETED: { label: "Realizada",  cls: "bg-green-100 text-green-700" },
  SCHEDULED: { label: "Agendada",   cls: "bg-violet-100 text-violet-700" },
  CONFIRMED: { label: "Confirmada", cls: "bg-sky-100 text-sky-700" },
  CANCELLED: { label: "Cancelada",  cls: "bg-red-100 text-red-700" },
  MISSED:    { label: "Falta",      cls: "bg-orange-100 text-orange-700" },
}

const ymd = (d: Date) => format(d, "yyyy-MM-dd")
const norm = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
/** 1,5 · 3 · 0 */
const aulas = (min: number) => {
  const n = Math.round((min / 60) * 10) / 10
  return n % 1 === 0 ? String(n) : n.toFixed(1).replace(".", ",")
}

/** Início e fim (exclusivo) do período, em datas "yyyy-MM-dd" do calendário de Brasília. */
function periodo(escala: Escala, ref: Date) {
  if (escala === "dia") {
    return {
      de: ymd(ref), ate: ymd(addDays(ref, 1)),
      rotulo: cap(format(ref, "EEEE, dd/MM/yyyy", { locale: ptBR })),
      anterior: ymd(addDays(ref, -1)), proximo: ymd(addDays(ref, 1)),
    }
  }
  if (escala === "semana") {
    const ini = startOfWeek(ref, { weekStartsOn: 1 })
    const fim = endOfWeek(ref, { weekStartsOn: 1 })
    return {
      de: ymd(ini), ate: ymd(addDays(fim, 1)),
      rotulo: `Semana de ${format(ini, "dd/MM")} a ${format(fim, "dd/MM/yyyy")}`,
      anterior: ymd(addWeeks(ref, -1)), proximo: ymd(addWeeks(ref, 1)),
    }
  }
  const ini = startOfMonth(ref)
  return {
    de: ymd(ini), ate: ymd(addDays(endOfMonth(ref), 1)),
    rotulo: cap(format(ref, "MMMM 'de' yyyy", { locale: ptBR })),
    anterior: ymd(addMonths(ref, -1)), proximo: ymd(addMonths(ref, 1)),
  }
}

interface Contagem {
  realizadasMin: number
  realizadas:    number
  abertas:       number
  canceladas:    number
  faltas:        number
}
const zerada = (): Contagem => ({ realizadasMin: 0, realizadas: 0, abertas: 0, canceladas: 0, faltas: 0 })
function somar(c: Contagem, status: LessonStatus, duracao: number) {
  if (status === "COMPLETED") { c.realizadasMin += duracao; c.realizadas += 1 }
  else if (status === "CANCELLED") c.canceladas += 1
  else if (status === "MISSED") c.faltas += 1
  else c.abertas += 1
}

export default async function AulasDadasPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams
  const escala: Escala = sp.escala === "dia" || sp.escala === "mes" ? sp.escala : "semana"
  const visao:  Visao  = sp.ver === "alunos" ? "alunos" : "professores"
  const hoje = ymd(nowBrazil())
  const refParsed = sp.data ? parseISO(sp.data) : null
  const ref = refParsed && isValid(refParsed) ? refParsed : parseISO(hoje)
  const p = periodo(escala, ref)
  const termo = norm((sp.q ?? "").trim())

  const [lessons, professores] = await Promise.all([
    prisma.lesson.findMany({
      where: {
        lessonType:  { not: "COMPROMISSO" },
        scheduledAt: { gte: parseBrazilDateTime(p.de, "00:00"), lt: parseBrazilDateTime(p.ate, "00:00") },
        ...(sp.prof ? { teacherId: sp.prof } : {}),
      },
      orderBy: { scheduledAt: "asc" },
      select: {
        id: true, scheduledAt: true, duration: true, status: true, lessonType: true, title: true,
        teacher:      { select: { id: true, user: { select: { name: true } } } },
        subject:      { select: { name: true } },
        participants: { select: { student: { select: { id: true, name: true } } } },
      },
    }),
    prisma.teacher.findMany({
      where:   { user: { active: true } },
      orderBy: { user: { name: "asc" } },
      select:  { id: true, user: { select: { name: true } } },
    }),
  ])

  type Aula = (typeof lessons)[number]
  interface Grupo { id: string; nome: string; total: Contagem; aulas: Aula[]; extra: Set<string> }

  // Total da escola: cada aula conta uma vez, mesmo em grupo.
  const total = zerada()
  for (const l of lessons) somar(total, l.status, l.duration)

  const grupos = new Map<string, Grupo>()
  const grupo = (id: string, nome: string) => {
    let g = grupos.get(id)
    if (!g) { g = { id, nome, total: zerada(), aulas: [], extra: new Set() }; grupos.set(id, g) }
    return g
  }
  for (const l of lessons) {
    if (visao === "professores") {
      const g = grupo(l.teacher.id, l.teacher.user.name)
      somar(g.total, l.status, l.duration)
      g.aulas.push(l)
      for (const pt of l.participants) g.extra.add(pt.student.id)
    } else {
      // Por aluno: a aula em grupo conta para cada participante.
      for (const pt of l.participants) {
        const g = grupo(pt.student.id, pt.student.name)
        somar(g.total, l.status, l.duration)
        g.aulas.push(l)
        g.extra.add(l.teacher.user.name)
      }
    }
  }
  const linhas = [...grupos.values()]
    .filter((g) => !termo || norm(g.nome).includes(termo))
    .sort((a, b) => b.total.realizadasMin - a.total.realizadasMin || a.nome.localeCompare(b.nome))

  // Links mantêm o resto da URL
  const url = (muda: Partial<Params>) => {
    const q = new URLSearchParams()
    const v = { escala, data: sp.data, ver: visao, prof: sp.prof, q: sp.q, ...muda }
    if (v.escala && v.escala !== "semana") q.set("escala", v.escala)
    if (v.data && v.data !== hoje) q.set("data", v.data)
    if (v.ver && v.ver !== "professores") q.set("ver", v.ver)
    if (v.prof) q.set("prof", v.prof)
    if (v.q) q.set("q", v.q)
    return q.size ? `/colaborador/aulas-dadas?${q}` : "/colaborador/aulas-dadas"
  }
  const noPeriodo = hoje >= p.de && hoje < p.ate

  return (
    <div className="space-y-5">
      <PageHeader
        title="AULAS DADAS"
        description="Quantas aulas cada professor e cada aluno teve no dia, na semana ou no mês (60 min = 1 aula)"
      />

      {/* Período */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border overflow-hidden text-sm">
          {ESCALAS.map((e) => (
            <Link key={e.id} href={url({ escala: e.id })}
                  className={`px-3 py-1.5 transition-colors ${escala === e.id ? "bg-primary text-white font-medium" : "text-muted-foreground hover:bg-muted"}`}>
              {e.label}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Link href={url({ data: p.anterior })} title="Anterior" className="inline-flex w-8 h-8 items-center justify-center rounded-md border hover:bg-muted">
            <ChevronLeft className="w-4 h-4" />
          </Link>
          <Link href={url({ data: p.proximo })} title="Próximo" className="inline-flex w-8 h-8 items-center justify-center rounded-md border hover:bg-muted">
            <ChevronRight className="w-4 h-4" />
          </Link>
        </div>
        <span className="font-medium">{p.rotulo}</span>
        {!noPeriodo && (
          <Link href={url({ data: hoje })} className="text-xs font-medium px-2 py-1 rounded-full bg-primary/10 text-primary hover:bg-primary/20">
            Voltar para hoje
          </Link>
        )}
      </div>

      {/* Totais */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card label="Aulas realizadas" valor={aulas(total.realizadasMin)} sub={total.realizadasMin !== total.realizadas * 60 ? `em ${total.realizadas} encontro${total.realizadas !== 1 ? "s" : ""}` : undefined} destaque />
        <Card label="Agendadas / não fechadas" valor={String(total.abertas)} sub="ainda sem presença marcada" />
        <Card label="Canceladas" valor={String(total.canceladas)} />
        <Card label="Faltas" valor={String(total.faltas)} />
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border overflow-hidden text-sm">
          <Link href={url({ ver: "professores", q: undefined })}
                className={`px-3 py-1.5 ${visao === "professores" ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-muted"}`}>
            Por professor
          </Link>
          <Link href={url({ ver: "alunos", q: undefined })}
                className={`px-3 py-1.5 ${visao === "alunos" ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-muted"}`}>
            Por aluno
          </Link>
        </div>
        <form action="/colaborador/aulas-dadas" className="flex flex-wrap items-center gap-2">
          {escala !== "semana" && <input type="hidden" name="escala" value={escala} />}
          {sp.data && <input type="hidden" name="data" value={sp.data} />}
          {visao === "alunos" && <input type="hidden" name="ver" value="alunos" />}
          <select name="prof" defaultValue={sp.prof ?? ""} className="h-9 rounded-md border bg-background px-2 text-sm">
            <option value="">Todos os professores</option>
            {professores.map((t) => <option key={t.id} value={t.id}>{t.user.name}</option>)}
          </select>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <input name="q" defaultValue={sp.q ?? ""} placeholder={visao === "alunos" ? "Buscar aluno" : "Buscar professor"}
                   className="h-9 w-48 rounded-md border bg-background pl-9 pr-2 text-sm" />
          </div>
          <button type="submit" className="h-9 px-3 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary/90">Filtrar</button>
          {(sp.prof || sp.q) && (
            <Link href={url({ prof: undefined, q: undefined })} className="text-sm text-muted-foreground hover:text-foreground">Limpar</Link>
          )}
        </form>
      </div>

      {/* Lista */}
      <div className="rounded-xl border bg-card divide-y">
        <div className="hidden sm:grid grid-cols-[1fr_90px_90px_90px_70px_20px] gap-2 px-4 py-2 text-xs text-muted-foreground">
          <span>{visao === "alunos" ? "Aluno" : "Professor"}</span>
          <span className="text-right">Realizadas</span>
          <span className="text-right">Abertas</span>
          <span className="text-right">Canceladas</span>
          <span className="text-right">Faltas</span>
          <span />
        </div>
        {linhas.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nenhuma aula neste período.</p>
        )}
        {linhas.map((g) => (
          <details key={g.id} className="group">
            <summary className="grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_90px_90px_90px_70px_20px] gap-2 items-center px-4 py-2.5 cursor-pointer list-none hover:bg-muted/30">
              <div className="min-w-0">
                <div className="font-medium truncate">{g.nome}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {visao === "professores"
                    ? `${g.extra.size} aluno${g.extra.size !== 1 ? "s" : ""}`
                    : [...g.extra].join(", ")}
                  <span className="sm:hidden"> · {g.total.abertas} abertas · {g.total.canceladas} canc. · {g.total.faltas} faltas</span>
                </div>
              </div>
              <span className="text-right font-mono font-semibold">
                {aulas(g.total.realizadasMin)}
                <span className="sm:hidden text-xs font-normal text-muted-foreground"> aulas</span>
              </span>
              <span className="hidden sm:block text-right font-mono text-muted-foreground">{g.total.abertas}</span>
              <span className="hidden sm:block text-right font-mono text-muted-foreground">{g.total.canceladas}</span>
              <span className="hidden sm:block text-right font-mono text-muted-foreground">{g.total.faltas}</span>
              <ChevronDown className="hidden sm:block w-4 h-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <ul className="px-4 pb-3 pt-1 space-y-1 bg-muted/20">
              {g.aulas.map((l) => {
                const quem = visao === "professores"
                  ? (l.participants.map((pt) => pt.student.name).join(", ") || l.title || "Sem aluno")
                  : l.teacher.user.name
                const st = STATUS_LABEL[l.status]
                return (
                  <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm py-1">
                    <Link href={`/colaborador/agenda?date=${formatBR(l.scheduledAt, "yyyy-MM-dd")}`}
                          className="font-mono text-xs text-muted-foreground hover:underline w-28 shrink-0">
                      {formatBR(l.scheduledAt, "dd/MM EEE HH:mm", { locale: ptBR })}
                    </Link>
                    <span className="min-w-0 flex-1 truncate">{quem}</span>
                    <span className="text-xs text-muted-foreground">{l.subject?.name ?? "—"}</span>
                    <span className="text-xs text-muted-foreground font-mono">{l.duration} min</span>
                    <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                  </li>
                )
              })}
            </ul>
          </details>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Clique num nome para ver as aulas uma a uma. &quot;Abertas&quot; são aulas agendadas ou que já passaram e ainda não tiveram presença marcada.
        Na visão por aluno, a aula em grupo conta para cada aluno que participou.
      </p>
    </div>
  )
}

function Card({ label, valor, sub, destaque }: { label: string; valor: string; sub?: string; destaque?: boolean }) {
  return (
    <div className={`rounded-xl border bg-card p-3 ${destaque ? "border-primary/40" : ""}`}>
      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">{label}</p>
      <p className={`text-2xl font-semibold font-mono ${destaque ? "text-primary" : ""}`}>{valor}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  )
}
