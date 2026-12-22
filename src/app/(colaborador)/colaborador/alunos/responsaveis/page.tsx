// Conferência de responsáveis: cadastros repetidos e irmãos sem responsável.
import { prisma } from "@/lib/prisma"
import { PageHeader } from "@/components/shared/page-header"
import { contarAbas } from "@/lib/alunos-situacao"
import { conferirResponsaveis, temAdesivo, type AlunoConferencia, type Presencas } from "@/lib/responsaveis"
import { formatBR } from "@/lib/datetime"
import { acharAlunosRepetidos } from "@/lib/alunos-repetidos"
import { AlunosTabs } from "../_components/alunos-tabs"
import { Conferencia, type FichaRepetida, type AlunoRepetido } from "./conferencia"
import type { Prisma } from "@prisma/client"

const ALUNO = {
  id: true, name: true, ra: true, grade: true, status: true, school: true, createdAt: true, notes: true,
  studentNotes: { select: { content: true } },
  user: { select: { phone: true, email: true, active: true } },
} satisfies Prisma.StudentSelect

function aluno(a: Prisma.StudentGetPayload<{ select: typeof ALUNO }>): AlunoConferencia {
  return {
    id: a.id, nome: a.name, ra: a.ra, serie: a.grade,
    ativo:    a.status === "ACTIVE" && a.user?.active !== false,
    telefone: a.user?.phone ?? null,
    email:    a.user?.email ?? null,
    escola:   a.school,
    criadoEm: formatBR(a.createdAt, "yyyy-MM-dd"),
    notas:    [a.notes, ...a.studentNotes.map((n) => n.content)].filter(Boolean).join("\n"),
  }
}

/** Aulas particulares e em dupla de cada aluno. Aulão e turma ficam fora: juntam quem não se conhece. */
async function buscarPresencas(ids: string[]): Promise<Presencas> {
  const linhas = ids.length === 0 ? [] : await prisma.lessonParticipant.findMany({
    where: {
      studentId: { in: ids },
      lesson:    { lessonType: { in: ["INDIVIDUAL", "GROUP"] }, courseId: null, status: { not: "CANCELLED" } },
    },
    select: { studentId: true, lessonId: true, lesson: { select: { scheduledAt: true } } },
  })
  const presencas: Presencas = new Map()
  for (const l of linhas) {
    const p = presencas.get(l.studentId) ?? { aulas: new Set<string>(), dias: new Set<string>() }
    p.aulas.add(l.lessonId)
    p.dias.add(formatBR(l.lesson.scheduledAt, "yyyy-MM-dd"))
    presencas.set(l.studentId, p)
  }
  return presencas
}

const contar = (n: number, um: string, muitos: string) => (n === 0 ? null : `${n} ${n === 1 ? um : muitos}`)

/** Pares de alunos com o mesmo nome, com o que cada cadastro tem dentro para decidir qual é o bom. */
async function buscarAlunosRepetidos(): Promise<AlunoRepetido[]> {
  const todos = await prisma.student.findMany({
    select: { id: true, name: true, guardianId: true, guardian: { select: { user: { select: { phone: true } } } } },
  })
  const pares = acharAlunosRepetidos(todos.map((a) => ({
    id: a.id, nome: a.name, guardianId: a.guardianId, foneContato: a.guardian?.user.phone ?? null,
  })))
  if (pares.length === 0) return []

  const fichas = await prisma.student.findMany({
    where:  { id: { in: pares.flatMap((p) => p.b ? [p.a, p.b] : [p.a]) } },
    select: {
      id: true, name: true, ra: true, grade: true, school: true, status: true, createdAt: true,
      guardian: { select: { user: { select: { name: true } } } },
      notes: true,
      packages: { where: { status: "ACTIVE" }, select: { remainingLessons: true } },
      // Tudo que sumiria junto se o cadastro fosse excluído
      _count: { select: {
        participations: true, payments: true, packages: true, requests: true,
        studentNotes: true, materials: true, enrollments: true, canteenSales: true,
      } },
      // Aluno adulto que também responde por outro aluno
      user: { select: { guardian: { select: { students: { select: { id: true } } } } } },
    },
  })
  const porId = new Map(fichas.map((f): [string, FichaRepetida] => [f.id, {
    id: f.id, nome: f.name, ra: f.ra, serie: f.grade, escola: f.school,
    exAluno: f.status === "FORMER", criadoEm: formatBR(f.createdAt, "dd/MM/yyyy"),
    responsavel: f.guardian?.user.name ?? null,
    conteudo: [
      contar(f._count.participations, "aula", "aulas"),
      contar(f._count.packages, "pacote", "pacotes"),
      f.packages.length > 0 ? `saldo de ${f.packages.reduce((s, p) => s + Number(p.remainingLessons), 0).toLocaleString("pt-BR")}` : null,
      contar(f._count.payments, "pagamento", "pagamentos"),
      contar(f._count.requests, "pedido de aula", "pedidos de aula"),
      contar(f._count.enrollments, "turma", "turmas"),
      contar(f._count.canteenSales, "compra na cantina", "compras na cantina"),
      contar(f._count.materials, "material", "materiais"),
      contar(f._count.studentNotes + (f.notes?.trim() ? 1 : 0), "observação", "observações"),
      f.user?.guardian?.students.some((s) => s.id !== f.id) ? "é responsável por outro aluno" : null,
    ].filter((x) => x !== null),
  }]))
  return pares.flatMap((p) => {
    const achadas = [porId.get(p.a), p.b ? porId.get(p.b) : undefined].filter((f) => f !== undefined)
    return achadas.length > 0 ? [{ fichas: achadas, provavel: p.provavel, pistas: p.pistas }] : []
  })
}

export default async function ResponsaveisPage({ searchParams }: { searchParams: Promise<{ voltar?: string }> }) {
  const { voltar } = await searchParams
  const base = voltar === "/admin/alunos" ? "/admin/alunos" : "/colaborador/alunos"

  const [alunosRepetidos, contagens, guardians, orfaos] = await Promise.all([
    buscarAlunosRepetidos(),
    contarAbas(),
    // Aluno que responde por si mesmo (papel de aluno) fica de fora
    prisma.guardian.findMany({
      where:   { user: { role: "GUARDIAN" }, students: { some: {} } },
      select:  { id: true, user: { select: { name: true, phone: true, email: true } }, students: { select: ALUNO, orderBy: { name: "asc" } } },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.student.findMany({ where: { guardianId: null }, select: ALUNO, orderBy: { name: "asc" } }),
  ])

  const responsaveis = guardians.map((g) => ({
    id: g.id, nome: g.user.name, telefone: g.user.phone, email: g.user.email, alunos: g.students.map(aluno),
  }))
  const soltos = orfaos.map(aluno).filter((a) => a.ativo && !temAdesivo(a.nome))

  // Primeiro os candidatos; só para eles vale buscar as aulas e conferir de novo
  const previa = conferirResponsaveis(responsaveis, soltos)
  const ids = new Set([
    ...previa.repetidos.flatMap((g) => g.responsaveis.flatMap((r) => r.alunos.map((a) => a.id))),
    ...previa.semResponsavel.filter((o) => o.sugestoes.length > 0)
      .flatMap((o) => [o.aluno.id, ...o.sugestoes.flatMap((s) => s.responsavel.alunos.map((a) => a.id))]),
  ])
  const { repetidos, semResponsavel } = conferirResponsaveis(responsaveis, soltos, await buscarPresencas([...ids]))

  return (
    <div className="space-y-6">
      <PageHeader
        title="ALUNOS"
        description="Alunos e responsáveis cadastrados duas vezes, e irmãos em que só um tem responsável"
      />
      <div className="space-y-4">
        <AlunosTabs base={base} ativa="responsaveis" contagens={contagens} />
        <Conferencia alunosRepetidos={alunosRepetidos} repetidos={repetidos} semResponsavel={semResponsavel} />
      </div>
    </div>
  )
}
