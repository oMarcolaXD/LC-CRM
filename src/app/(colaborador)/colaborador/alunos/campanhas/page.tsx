// Listas de alunos por público, para campanhas (ex.: Cursinho Provão Paulista).
import { prisma } from "@/lib/prisma"
import { PageHeader } from "@/components/shared/page-header"
import { AlunosTabs } from "../_components/alunos-tabs"
import { contarAbas } from "@/lib/alunos-situacao"
import { anoLetivoTerminando } from "@/lib/ano-letivo"
import { CampanhasListas, type ListaCampanha, type PessoaCampanha } from "./campanhas-listas"
import type { Prisma } from "@prisma/client"

const SELECT = {
  id: true, name: true, ra: true, grade: true, status: true,
  user:     { select: { phone: true, active: true } },
  guardian: { select: { user: { select: { name: true, phone: true } } } },
} satisfies Prisma.StudentSelect

type Aluno = Prisma.StudentGetPayload<{ select: typeof SELECT }>

function pessoa(a: Aluno): PessoaCampanha {
  const ex = a.status === "FORMER" || a.user?.active === false
  return {
    id: a.id, nome: a.name, ra: a.ra, serie: a.grade,
    responsavel: a.guardian?.user.name ?? null,
    telefone:    a.guardian?.user.phone ?? a.user?.phone ?? null,
    situacao:    ex ? "Ex-aluno" : a.status === "GRADUATED" ? "Formado" : "Ativo",
  }
}

export default async function CampanhasPage({ searchParams }: { searchParams: Promise<{ voltar?: string }> }) {
  const { voltar } = await searchParams
  const base = voltar === "/admin/alunos" ? "/admin/alunos" : "/colaborador/alunos"

  const deAno = anoLetivoTerminando()
  const [contagens, viradaFeita, no9, em12, em3, formados] = await Promise.all([
    contarAbas(),
    prisma.schoolYearRollover.findUnique({ where: { fromYear: deAno } }),
    prisma.student.findMany({ where: { grade: "9º EF" }, select: SELECT, orderBy: { name: "asc" } }),
    prisma.student.findMany({ where: { grade: { in: ["1º EM", "2º EM"] } }, select: SELECT, orderBy: [{ grade: "asc" }, { name: "asc" }] }),
    prisma.student.findMany({ where: { grade: "3º EM", status: { not: "GRADUATED" } }, select: SELECT, orderBy: { name: "asc" } }),
    prisma.student.findMany({ where: { gradeHistory: { some: { grade: "3º EM" } }, status: { not: "ACTIVE" } }, select: SELECT, orderBy: { name: "asc" } }),
  ])

  // Depois da virada, quem saiu do 9º ano já está no 1º EM: acha pelo histórico.
  const sairamDo9 = viradaFeita
    ? await prisma.student.findMany({
        where:   { grade: "1º EM", gradeHistory: { some: { year: deAno, grade: "9º EF" } } },
        select:  SELECT,
        orderBy: { name: "asc" },
      })
    : []

  const listas: ListaCampanha[] = [
    viradaFeita
      ? {
          id: "entraram-em", titulo: `Entraram no Ensino Médio em ${deAno + 1}`,
          descricao: `Estavam no 9º ano em ${deAno} e agora estão no 1º EM. Público do Cursinho Provão Paulista e Enem.`,
          pessoas: sairamDo9.map(pessoa),
        }
      : {
          id: "vao-para-em", titulo: `Vão para o Ensino Médio em ${deAno + 1}`,
          descricao: `Estão no 9º ano agora. Público do Cursinho Provão Paulista e Enem ${deAno + 1}.`,
          pessoas: no9.map(pessoa),
        },
    {
      id: "em-1-2", titulo: "1º e 2º ano do Ensino Médio",
      descricao: "Também é público do Cursinho Provão Paulista e Enem.",
      pessoas: em12.map(pessoa),
    },
    {
      id: "em-3", titulo: "3º ano do Ensino Médio",
      descricao: "Último ano da escola: público de vestibular, ENEM e Provão Paulista.",
      pessoas: em3.map(pessoa),
    },
    ...(viradaFeita ? [{
      id: "no-9", titulo: "No 9º ano agora",
      descricao: `Vão para o Ensino Médio em ${deAno + 2}. Público do Cursinho ETEC/IF.`,
      pessoas: no9.map(pessoa),
    }] : []),
    {
      id: "formados", titulo: "Formados no Ensino Médio",
      descricao: "Terminaram o 3º EM (em Formados ou já encerrados). Bom para vestibular, ENEM e indicações.",
      pessoas: formados.map(pessoa),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="ALUNOS"
        description="Listas por público, com o contato do responsável, para campanhas e mensagens"
      />
      <div className="space-y-4">
        <AlunosTabs base={base} ativa="campanhas" contagens={contagens} />
        <CampanhasListas listas={listas} />
      </div>
    </div>
  )
}
