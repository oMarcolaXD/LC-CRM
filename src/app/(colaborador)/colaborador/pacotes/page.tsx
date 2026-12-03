// Pacotes de aulas de todos os alunos, num lugar só: ver, filtrar quem ainda
// tem aula para usar e editar (o mesmo diálogo do perfil do aluno).
import { prisma } from "@/lib/prisma"
import { PageHeader } from "@/components/shared/page-header"
import { formatBR } from "@/lib/datetime"
import { PacotesLista, type LinhaPacote } from "./pacotes-lista"

export const dynamic = "force-dynamic"

export default async function PacotesPage() {
  const [pacotes, ultimas] = await Promise.all([
    prisma.lessonPackage.findMany({
      orderBy: { purchaseDate: "desc" },
      select: {
        id: true, totalLessons: true, remainingLessons: true, pricePerLesson: true,
        purchaseDate: true, expiresAt: true, status: true,
        student: {
          select: {
            id: true, name: true, ra: true, grade: true, status: true,
            user:     { select: { phone: true, active: true } },
            guardian: { select: { user: { select: { name: true, phone: true } } } },
          },
        },
      },
    }),
    // Última aula realizada de cada aluno: ajuda a ver quem tem saldo e sumiu.
    prisma.$queryRaw<{ studentId: string; ultima: Date }[]>`
      SELECT lp."studentId" AS "studentId", MAX(l."scheduledAt") AS ultima
      FROM lesson_participants lp
      JOIN lessons l ON l.id = lp."lessonId"
      WHERE l.status = 'COMPLETED' AND l."lessonType" <> 'COMPROMISSO'
      GROUP BY lp."studentId"
    `,
  ])

  const ultimaPorAluno = new Map(ultimas.map((u) => [u.studentId, u.ultima]))

  const linhas: LinhaPacote[] = pacotes.map((p) => {
    const s = p.student
    const ultima = ultimaPorAluno.get(s.id)
    return {
      id:           p.id,
      studentId:    s.id,
      aluno:        s.name,
      ra:           s.ra,
      serie:        s.grade,
      exAluno:      s.status === "FORMER" || s.user?.active === false,
      formado:      s.status === "GRADUATED",
      responsavel:  s.guardian?.user.name ?? null,
      telefone:     s.guardian?.user.phone ?? s.user?.phone ?? null,
      total:        Number(p.totalLessons),
      restantes:    Number(p.remainingLessons),
      precoAula:    Number(p.pricePerLesson),
      status:       p.status,
      // Datas de pacote são gravadas como meia-noite UTC ("2026-03-01"): ler em UTC.
      compradoEm:   p.purchaseDate.toISOString().slice(0, 10),
      venceEm:      p.expiresAt ? p.expiresAt.toISOString().slice(0, 10) : null,
      ultimaAula:   ultima ? formatBR(ultima, "yyyy-MM-dd") : null,
    }
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="PACOTES"
        description="Pacotes de aulas de todos os alunos: quem ainda tem aula para usar, quanto falta e edição"
      />
      <PacotesLista linhas={linhas} />
    </div>
  )
}
