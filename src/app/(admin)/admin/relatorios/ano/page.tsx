import Link from "next/link"
import { nowBrazil } from "@/lib/datetime"
import { monthsIn } from "@/lib/reports/period"
import { brl, brlRound, pct, num, delta } from "@/lib/reports/format"
import { fmtAulas } from "@/lib/lessons"
import { getResumoAnual, limitesDoAno, anosComAulas } from "@/lib/reports/annual"
import { getLessonStats } from "@/lib/reports/operations"
import { getDRE } from "@/lib/reports/dre"
import { getReceivables, getDebtors } from "@/lib/reports/receivables"
import { getTeacherPerformance } from "@/lib/reports/teachers"
import { SimpleBarChart } from "@/components/charts/bar-chart"
import { Panel, StatGrid, Stat, Table, Th, Td, Empty, Note, Bar } from "../ui"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

const media = (total: number, n: number) => (n > 0 ? total / n : 0)
const um = (v: number) => v.toFixed(1).replace(".", ",")

export default async function ResumoDoAnoPage({
  searchParams,
}: {
  searchParams: Promise<{ ano?: string }>
}) {
  const sp  = await searchParams
  const now = nowBrazil()
  const anoAtual = now.getFullYear()
  const pedido = Number(sp.ano)
  const ano = Number.isInteger(pedido) && pedido >= 2000 && pedido <= anoAtual ? pedido : anoAtual

  const emAndamento = ano === anoAtual
  const { start } = limitesDoAno(ano)
  const end = emAndamento ? now : limitesDoAno(ano).end
  // Comparação justa: o ano anterior até o mesmo dia, se este ainda não acabou.
  const corteAnterior = emAndamento
    ? new Date(ano - 1, now.getMonth(), now.getDate(), 23, 59, 59, 999)
    : undefined

  const pontos = monthsIn(start, limitesDoAno(ano).end)

  const [r, ant, stats, dre, aReceber, devedores, profs, anos] = await Promise.all([
    getResumoAnual(ano),
    getResumoAnual(ano - 1, corteAnterior),
    getLessonStats(start, end),
    getDRE(start, end, pontos),
    getReceivables(now),
    getDebtors(now, 15),
    getTeacherPerformance(start, end),
    anosComAulas(),
  ])

  const listaAnos = [...new Set([anoAtual, ...anos])].filter((a) => a <= anoAtual).sort((a, b) => b - a)

  // Médias. "Por mês" divide pelos meses que tiveram aula (no ano corrente,
  // pelos meses até agora), para não puxar a média para baixo com meses futuros.
  const mediaMes      = media(r.aulas, r.mesesComAula)
  const mediaMesAnt   = media(ant.aulas, ant.mesesComAula)
  const mediaAluno    = media(r.aulasPorAlunoTotal, r.alunos)
  const mediaAlunoAnt = media(ant.aulasPorAlunoTotal, ant.alunos)
  const profit        = dre.total.profit

  const linhas = pontos.map((p) => {
    const m = r.meses.get(p.key)
    const d = dre.months.find((x) => x.key === p.key)
    return {
      ...p,
      aulas:   m?.aulas ?? 0,
      alunos:  m?.alunos ?? 0,
      novos:   m?.novos ?? 0,
      receita: d?.netRevenue ?? 0,
      lucro:   d?.profit ?? 0,
      futuro:  p.start > now,
    }
  })
  const maxAulas = Math.max(1, ...linhas.map((l) => l.aulas))
  const topAlunos = r.porAluno.slice(0, 15)
  const maxAlunoAulas = Math.max(1, ...topAlunos.map((a) => a.aulas))
  const maxSerie = Math.max(1, ...r.porSerie.map((s) => s.aulas))
  const maxMateria = Math.max(1, ...r.porMateria.map((s) => s.aulas))
  const profRows = profs.rows.filter((p) => p.lessons > 0).sort((a, b) => b.hours - a.hours)
  const maxProf = Math.max(1, ...profRows.map((p) => p.hours))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[11.5px] text-muted-foreground">
          {emAndamento
            ? <>Ano de <strong className="font-medium text-[var(--text)]">{ano}</strong>, até hoje. As comparações usam {ano - 1} até o mesmo dia.</>
            : <>Ano de <strong className="font-medium text-[var(--text)]">{ano}</strong> completo, comparado com {ano - 1}.</>}
          {" "}Conta só aulas realizadas (60 min = 1 aula).
        </p>
        <nav className="flex gap-1 print:hidden">
          {listaAnos.map((a) => (
            <Link
              key={a}
              href={`/admin/relatorios/ano?ano=${a}`}
              className={cn(
                "rounded-md border px-2.5 py-1 text-[12px] font-medium",
                a === ano ? "border-primary bg-primary/10 text-[var(--text)]" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {a}
            </Link>
          ))}
        </nav>
      </div>

      <StatGrid cols={4}>
        <Stat label="Alunos que fizeram aula" value={num(r.alunos)} delta={delta(r.alunos, ant.alunos)}
          sub={`${num(r.voltaram)} já eram alunos em ${ano - 1}`} />
        <Stat label="Aulas dadas" value={fmtAulas(Math.round(r.aulas * 10) / 10)} delta={delta(r.aulas, ant.aulas)}
          spark={linhas.filter((l) => !l.futuro).map((l) => l.aulas)}
          sub={`${pct(stats.completionPct, 0)} das aulas marcadas aconteceram`} />
        <Stat label="Média de aulas por mês" value={um(mediaMes)} delta={delta(mediaMes, mediaMesAnt)}
          sub={`em ${r.mesesComAula} ${r.mesesComAula === 1 ? "mês" : "meses"} com aula`} />
        <Stat label="Média de aulas por aluno" value={um(mediaAluno)} delta={delta(mediaAluno, mediaAlunoAnt)}
          sub={`no ano · ${um(media(mediaAluno, r.mesesComAula))} por mês`} />
      </StatGrid>

      <StatGrid cols={4}>
        <Stat label="Alunos novos" value={num(r.novos)} delta={delta(r.novos, ant.novos)}
          sub="cadastrados no ano" />
        <Stat label="Receita líquida" value={brlRound(dre.total.netRevenue)}
          sub={`${brl(media(dre.total.netRevenue, Math.max(1, linhas.filter((l) => !l.futuro).length)))} por mês`} />
        <Stat label="Lucro" value={brlRound(profit)} tone={profit >= 0 ? "positive" : "negative"}
          sub={`${pct(dre.total.profitPct, 0)} da receita`} />
        <Stat label="Em atraso hoje" value={brlRound(aReceber.overdueTotal)}
          tone={aReceber.overdueTotal > 0 ? "negative" : undefined}
          sub={`${num(aReceber.overdueStudents)} ${aReceber.overdueStudents === 1 ? "aluno deve" : "alunos devem"} · ${num(aReceber.overdueCount)} cobranças`} />
      </StatGrid>

      <Panel title="Aulas por mês" subtitle="Aulas realizadas em cada mês (aula em grupo conta uma vez)">
        {r.aulas > 0
          ? <SimpleBarChart data={linhas.map((l) => ({ label: l.label, value: Math.round(l.aulas * 10) / 10 }))} height={220} />
          : <Empty label={`Nenhuma aula realizada em ${ano}`} />}
      </Panel>

      <Panel title="Mês a mês" subtitle="Aulas, alunos atendidos, cadastros novos e dinheiro de cada mês">
        <Table>
          <thead>
            <tr>
              <Th>Mês</Th>
              <Th align="right">Aulas</Th>
              <Th className="w-[22%]" />
              <Th align="right">Alunos</Th>
              <Th align="right">Média/aluno</Th>
              <Th align="right">Novos</Th>
              <Th align="right">Receita líquida</Th>
              <Th align="right">Lucro</Th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.key} className={cn("border-b border-border/60", l.futuro && "text-muted-foreground/50")}>
                <Td className="capitalize">{l.label}</Td>
                <Td align="right" mono>{fmtAulas(Math.round(l.aulas * 10) / 10)}</Td>
                <Td><Bar ratio={l.aulas / maxAulas} /></Td>
                <Td align="right" mono>{num(l.alunos)}</Td>
                <Td align="right" mono>{l.alunos ? um(l.aulas / l.alunos) : "—"}</Td>
                <Td align="right" mono>{num(l.novos)}</Td>
                <Td align="right" mono>{brlRound(l.receita)}</Td>
                <Td align="right" mono className={cn(l.lucro < 0 && "text-[var(--danger)]")}>{brlRound(l.lucro)}</Td>
              </tr>
            ))}
            <tr className="font-semibold">
              <Td>Total</Td>
              <Td align="right" mono>{fmtAulas(Math.round(r.aulas * 10) / 10)}</Td>
              <Td />
              <Td align="right" mono>{num(r.alunos)}</Td>
              <Td align="right" mono>{um(mediaAluno)}</Td>
              <Td align="right" mono>{num(r.novos)}</Td>
              <Td align="right" mono>{brlRound(dre.total.netRevenue)}</Td>
              <Td align="right" mono className={cn(profit < 0 && "text-[var(--danger)]")}>{brlRound(profit)}</Td>
            </tr>
          </tbody>
        </Table>
        <Note>
          Na coluna Alunos, o mesmo aluno conta em todos os meses em que teve aula; no total ele conta uma vez só.
          A média por aluno do total é a média do ano inteiro.
        </Note>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Como as aulas terminaram" subtitle="Das aulas que já passaram">
          <Table>
            <tbody>
              {[
                { l: "Realizadas", v: stats.completed, p: stats.completionPct, c: "var(--success)" },
                { l: "Canceladas", v: stats.cancelled, p: stats.cancelPct,     c: "#ef4444" },
                { l: "Faltas",     v: stats.missed,    p: stats.missPct,       c: "#f97316" },
              ].map((x) => (
                <tr key={x.l} className="border-b border-border/60">
                  <Td>{x.l}</Td>
                  <Td align="right" mono>{num(x.v)}</Td>
                  <Td className="w-[40%]"><Bar ratio={x.p / 100} color={x.c} /></Td>
                  <Td align="right" mono>{pct(x.p, 0)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Note>Aqui cada aula marcada conta uma vez, qualquer que seja a duração.</Note>
        </Panel>

        <Panel title="Por série" subtitle={`Série que o aluno tinha em ${ano}`}>
          {r.porSerie.length === 0 ? <Empty label="Sem aulas no ano" /> : (
            <Table>
              <thead><tr><Th>Série</Th><Th align="right">Alunos</Th><Th align="right">Aulas</Th><Th className="w-[35%]" /></tr></thead>
              <tbody>
                {r.porSerie.map((s) => (
                  <tr key={s.grade} className="border-b border-border/60">
                    <Td>{s.grade}</Td>
                    <Td align="right" mono>{num(s.alunos)}</Td>
                    <Td align="right" mono>{fmtAulas(Math.round(s.aulas * 10) / 10)}</Td>
                    <Td><Bar ratio={s.aulas / maxSerie} color="var(--secondary, #219EBC)" /></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>

        <Panel title="Por matéria" subtitle="Aulas realizadas e alunos atendidos">
          {r.porMateria.length === 0 ? <Empty label="Sem aulas no ano" /> : (
            <Table>
              <thead><tr><Th>Matéria</Th><Th align="right">Alunos</Th><Th align="right">Aulas</Th><Th className="w-[35%]" /></tr></thead>
              <tbody>
                {r.porMateria.slice(0, 12).map((s) => (
                  <tr key={s.subject} className="border-b border-border/60">
                    <Td>{s.subject}</Td>
                    <Td align="right" mono>{num(s.alunos)}</Td>
                    <Td align="right" mono>{fmtAulas(Math.round(s.aulas * 10) / 10)}</Td>
                    <Td><Bar ratio={s.aulas / maxMateria} /></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Alunos que mais fizeram aula" subtitle={`Os ${topAlunos.length} primeiros de ${num(r.alunos)}`}>
          {topAlunos.length === 0 ? <Empty label="Sem aulas no ano" /> : (
            <Table>
              <thead><tr><Th>Aluno</Th><Th>Série</Th><Th align="right">Aulas</Th><Th align="right">Meses</Th><Th className="w-[25%]" /></tr></thead>
              <tbody>
                {topAlunos.map((a) => (
                  <tr key={a.studentId} className="border-b border-border/60">
                    <Td><Link href={`/colaborador/alunos/${a.studentId}`} className="hover:underline">{a.name}</Link></Td>
                    <Td className="whitespace-nowrap text-muted-foreground">{a.grade}</Td>
                    <Td align="right" mono>{fmtAulas(Math.round(a.aulas * 10) / 10)}</Td>
                    <Td align="right" mono>{a.meses}</Td>
                    <Td><Bar ratio={a.aulas / maxAlunoAulas} /></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <Note>
            {num(r.voltaram)} {r.voltaram === 1 ? "aluno já fazia" : "alunos já faziam"} aula em {ano - 1}.{" "}
            {num(r.naoVoltaram)} {r.naoVoltaram === 1 ? "aluno que fez" : "alunos que fizeram"} aula em {ano - 1} não {r.naoVoltaram === 1 ? "teve" : "tiveram"} nenhuma em {ano}.
          </Note>
        </Panel>

        <Panel title="Professores" subtitle="Aulas realizadas e alunos atendidos no ano">
          {profRows.length === 0 ? <Empty label="Sem aulas no ano" /> : (
            <Table>
              <thead><tr><Th>Professor</Th><Th align="right">Aulas</Th><Th align="right">Alunos</Th><Th align="right">Cancel.</Th><Th className="w-[25%]" /></tr></thead>
              <tbody>
                {profRows.map((p) => (
                  <tr key={p.teacherId} className="border-b border-border/60">
                    <Td>{p.name}</Td>
                    <Td align="right" mono>{fmtAulas(Math.round(p.hours * 10) / 10)}</Td>
                    <Td align="right" mono>{num(p.students)}</Td>
                    <Td align="right" mono>{pct(p.cancelPct, 0)}</Td>
                    <Td><Bar ratio={p.hours / maxProf} color="var(--secondary, #219EBC)" /></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </div>

      <Panel
        title="Quem está devendo"
        subtitle={`Hoje: ${brl(aReceber.overdueTotal)} em atraso e ${brl(aReceber.pendingTotal)} a vencer`}
        action={<Link href="/admin/relatorios/cobranca" className="text-[12px] text-primary hover:underline print:hidden">Ver cobrança</Link>}
      >
        {devedores.length === 0 ? <Empty label="Ninguém com pagamento atrasado" /> : (
          <Table>
            <thead><tr><Th>Aluno</Th><Th>Responsável</Th><Th>Telefone</Th><Th align="right">Cobranças</Th><Th align="right">Atraso</Th><Th align="right">Valor</Th></tr></thead>
            <tbody>
              {devedores.map((d) => (
                <tr key={d.studentId} className="border-b border-border/60">
                  <Td><Link href={`/colaborador/alunos/${d.studentId}`} className="hover:underline">{d.name}</Link></Td>
                  <Td className="text-muted-foreground">{d.guardianName ?? "—"}</Td>
                  <Td className="whitespace-nowrap">{d.phone ?? "—"}</Td>
                  <Td align="right" mono>{d.count}</Td>
                  <Td align="right" mono>{d.oldestDays} dias</Td>
                  <Td align="right" mono className="text-[var(--danger)]">{brl(d.total)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {aReceber.overdueStudents > devedores.length && (
          <Note>Mostrando os {devedores.length} atrasos mais antigos de {aReceber.overdueStudents}. A lista completa está em Cobrança.</Note>
        )}
      </Panel>
    </div>
  )
}
