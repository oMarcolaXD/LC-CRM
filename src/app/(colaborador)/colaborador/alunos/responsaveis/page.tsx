// Conferência de responsáveis: cadastros repetidos e irmãos sem responsável.
import { prisma } from "@/lib/prisma"
import { PageHeader } from "@/components/shared/page-header"
import { contarAbas } from "@/lib/alunos-situacao"
import { conferirResponsaveis, type AlunoConferencia } from "@/lib/responsaveis"
import { AlunosTabs } from "../_components/alunos-tabs"
import { Conferencia } from "./conferencia"
import type { Prisma } from "@prisma/client"

const ALUNO = {
  id: true, name: true, ra: true, grade: true, status: true,
  user: { select: { phone: true, email: true, active: true } },
} satisfies Prisma.StudentSelect

function aluno(a: Prisma.StudentGetPayload<{ select: typeof ALUNO }>): AlunoConferencia {
  return {
    id: a.id, nome: a.name, ra: a.ra, serie: a.grade,
    ativo:    a.status === "ACTIVE" && a.user?.active !== false,
    telefone: a.user?.phone ?? null,
    email:    a.user?.email ?? null,
  }
}

export default async function ResponsaveisPage({ searchParams }: { searchParams: Promise<{ voltar?: string }> }) {
  const { voltar } = await searchParams
  const base = voltar === "/admin/alunos" ? "/admin/alunos" : "/colaborador/alunos"

  const [contagens, guardians, orfaos] = await Promise.all([
    contarAbas(),
    // Aluno que responde por si mesmo (papel de aluno) fica de fora
    prisma.guardian.findMany({
      where:   { user: { role: "GUARDIAN" }, students: { some: {} } },
      select:  { id: true, user: { select: { name: true, phone: true, email: true } }, students: { select: ALUNO, orderBy: { name: "asc" } } },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.student.findMany({ where: { guardianId: null }, select: ALUNO, orderBy: { name: "asc" } }),
  ])

  const { repetidos, semResponsavel } = conferirResponsaveis(
    guardians.map((g) => ({
      id: g.id, nome: g.user.name, telefone: g.user.phone, email: g.user.email, alunos: g.students.map(aluno),
    })),
    orfaos.map(aluno).filter((a) => a.ativo),
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="ALUNOS"
        description="Responsáveis cadastrados duas vezes e irmãos em que só um tem responsável"
      />
      <div className="space-y-4">
        <AlunosTabs base={base} ativa="responsaveis" contagens={contagens} />
        <Conferencia repetidos={repetidos} semResponsavel={semResponsavel} />
      </div>
    </div>
  )
}
