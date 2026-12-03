import { prisma } from "@/lib/prisma"
import { PageHeader } from "@/components/shared/page-header"
import { SERIES_QUE_AVANCAM, PROXIMA_SERIE, anoLetivoTerminando } from "@/lib/ano-letivo"
import { ViradaForm, type GrupoSerie } from "./virada-form"
import { ViradaFeita } from "./virada-feita"

export default async function ViradaDoAnoPage() {
  const deAno = anoLetivoTerminando()
  const [feita, ultima] = await Promise.all([
    prisma.schoolYearRollover.findUnique({ where: { fromYear: deAno } }),
    prisma.schoolYearRollover.findFirst({ orderBy: { fromYear: "desc" } }),
  ])

  if (feita) {
    const quem = feita.appliedById
      ? await prisma.user.findUnique({ where: { id: feita.appliedById }, select: { name: true } })
      : null
    return (
      <div className="space-y-6">
        <PageHeader title="VIRADA DO ANO LETIVO" description={`${deAno} → ${deAno + 1}`} backHref="/admin/alunos" />
        <ViradaFeita
          deAno={deAno}
          feitaEm={feita.appliedAt.toISOString()}
          porQuem={quem?.name ?? null}
          avancaram={feita.promoted}
          formados={feita.graduated}
          repetiram={feita.kept}
          podeDesfazer={ultima?.fromYear === deAno}
        />
      </div>
    )
  }

  const alunos = await prisma.student.findMany({
    where: {
      status: "ACTIVE",
      grade:  { in: SERIES_QUE_AVANCAM },
      OR:     [{ userId: null }, { user: { active: true } }],
    },
    select:  { id: true, name: true, ra: true, grade: true },
    orderBy: { name: "asc" },
  })

  const grupos: GrupoSerie[] = SERIES_QUE_AVANCAM.map((serie) => ({
    serie,
    para:   PROXIMA_SERIE[serie],
    alunos: alunos.filter((a) => a.grade === serie).map((a) => ({ id: a.id, nome: a.name, ra: a.ra })),
  })).filter((g) => g.alunos.length > 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="VIRADA DO ANO LETIVO"
        description={`${deAno} → ${deAno + 1}: avança a série de todos os alunos de uma vez`}
        backHref="/admin/alunos"
      />
      <ViradaForm deAno={deAno} grupos={grupos} />
    </div>
  )
}
