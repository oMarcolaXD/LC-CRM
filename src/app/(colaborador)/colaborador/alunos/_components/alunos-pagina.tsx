// Página de alunos — a mesma para o admin (/admin/alunos) e o colaborador (/colaborador/alunos).
import Link from "next/link"
import { CalendarClock } from "lucide-react"
import { prisma }           from "@/lib/prisma"
import { loadLastLessonAt } from "@/lib/last-lesson"
import { PageHeader }       from "@/components/shared/page-header"
import { StudentsBoard }    from "./students-board"
import { AlunosTabs }       from "./alunos-tabs"
import { FormadosLista, type FormadoRow } from "./formados-lista"
import type { StudentRow }  from "./student-board-card"
import { ondeDaAba, contarAbas, type AbaAlunos } from "@/lib/alunos-situacao"
import { anoLetivoTerminando, epocaDeVirada } from "@/lib/ano-letivo"

function descrever(aba: AbaAlunos, n: number): string {
  const s = n !== 1
  if (aba === "inativos") return `${n} ex-aluno${s ? "s" : ""}`
  if (aba === "formados") return `${n} aluno${s ? "s" : ""} em Formados`
  if (aba === "todos")    return `${n} aluno${s ? "s" : ""} no total`
  return `${n} aluno${s ? "s" : ""} ativo${s ? "s" : ""}`
}

export async function AlunosPagina({ aba, base, newStudentHref, ehAdmin, success }: {
  aba:            AbaAlunos
  base:           string
  newStudentHref: string
  ehAdmin:        boolean
  success?:       string
}) {
  const [contagens, viradaFeita] = await Promise.all([
    contarAbas(),
    ehAdmin ? prisma.schoolYearRollover.findUnique({ where: { fromYear: anoLetivoTerminando() } }) : null,
  ])
  const tabs = <AlunosTabs base={base} ativa={aba} contagens={contagens} />
  const total = contagens[aba]

  const deAno = anoLetivoTerminando()
  const avisoVirada = ehAdmin && !viradaFeita && epocaDeVirada() && (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3">
      <div className="flex items-center gap-2 text-sm">
        <CalendarClock className="w-4 h-4 text-primary shrink-0" />
        <span>O ano letivo de {deAno} terminou. Falta fazer a virada para {deAno + 1}: avançar as séries e separar quem saiu do 3º EM.</span>
      </div>
      <Link href="/admin/virada-do-ano" className="text-sm font-medium text-primary hover:underline">
        Fazer a virada do ano →
      </Link>
    </div>
  )

  const header = (
    <>
      <PageHeader
        title="ALUNOS"
        description={descrever(aba, total)}
      >
        {ehAdmin && (
          <Link href="/admin/virada-do-ano" className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5">
            <CalendarClock className="w-4 h-4" /> Virada do ano letivo
          </Link>
        )}
      </PageHeader>
      {avisoVirada}
      {success && (
        <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-lg text-sm">
          {decodeURIComponent(success)}
        </div>
      )}
    </>
  )

  // ── Formados: lista própria, com as decisões ──────────────────────────────
  if (aba === "formados") {
    const formados = await prisma.student.findMany({
      where:   ondeDaAba("formados"),
      orderBy: { name: "asc" },
      select: {
        id: true, name: true, ra: true, statusChangedAt: true,
        user: { select: { phone: true } },
        guardian: { select: { user: { select: { name: true, phone: true } } } },
      },
    })
    const rows: FormadoRow[] = formados.map((f) => ({
      id: f.id, nome: f.name, ra: f.ra,
      responsavel: f.guardian?.user.name ?? null,
      telefone:    f.guardian?.user.phone ?? f.user?.phone ?? null,
      formadoEm:   f.statusChangedAt?.toISOString() ?? null,
    }))
    return (
      <div className="space-y-6">
        {header}
        <div className="space-y-4">
          {tabs}
          <FormadosLista formados={rows} detailBasePath="/colaborador/alunos" />
        </div>
      </div>
    )
  }

  // ── Ativos / Ex-alunos / Todos: o quadro de sempre ────────────────────────
  const students = await prisma.student.findMany({
    where: ondeDaAba(aba),
    include: {
      user: true,
      guardian: { include: { user: true } },
      packages: {
        where:   { status: { in: ["ACTIVE", "EXHAUSTED"] } },
        orderBy: [
          { status: "asc" },        // ACTIVE vem antes de EXHAUSTED no enum
          { purchaseDate: "desc" }, // o mais recente dentro do mesmo status
        ],
        take:    1,
      },
      participations: {
        where:   { lesson: { scheduledAt: { gte: new Date() }, status: { in: ["SCHEDULED", "CONFIRMED"] } } },
        orderBy: { lesson: { scheduledAt: "asc" } },
        take:    1,
        include: { lesson: { include: { subject: true } } },
      },
      // Turmas em andamento: quem acompanha por contrato não é "sem pacote"
      enrollments: {
        where:   { course: { status: "ACTIVE" } },
        include: { course: true },
      },
      payments: {
        orderBy: { dueDate: "desc" },
        take:    1,
      },
      _count: {
        select: {
          packages:       true,
          participations: true,
        },
      },
    },
    orderBy: { name: "asc" },
  })

  // Data da última aula por aluno (para ordenação "aulas mais recentes")
  const lastLessonMap = await loadLastLessonAt(students.map(s => s.id))

  // Decimal → number (obrigatório na passagem Server → Client)
  const serialized: StudentRow[] = students.map(s => ({
    ...s,
    lastLessonAt:   lastLessonMap.get(s.id) ?? null,
    packages:       s.packages.map(p => ({
      ...p,
      totalLessons:     Number(p.totalLessons),
      remainingLessons: Number(p.remainingLessons),
      pricePerLesson:   Number(p.pricePerLesson),
    })),
    payments:       s.payments.map(p => ({
      ...p,
      amount:    Number(p.amount),
      feeAmount: p.feeAmount != null ? Number(p.feeAmount) : null,
    })),
    participations: s.participations.map(part => ({
      ...part,
      lesson: {
        ...part.lesson,
        priceOverride: part.lesson.priceOverride != null ? Number(part.lesson.priceOverride) : null,
      },
    })),
  })) as unknown as StudentRow[]

  const grades = [...new Set(students.map(s => s.grade).filter(Boolean))].sort() as string[]

  return (
    <div className="space-y-6">
      {header}
      <StudentsBoard
        students={serialized}
        grades={grades}
        newStudentHref={newStudentHref}
        importHref="/colaborador/alunos/importar"
        detailBasePath="/colaborador/alunos"
        tabs={tabs}
      />
    </div>
  )
}
