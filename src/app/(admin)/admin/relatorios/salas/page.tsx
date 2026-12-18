import Link from "next/link"
import { nowBrazil } from "@/lib/datetime"
import { getPeriodBounds, parsePeriodo, type ReportSearchParams } from "@/lib/reports/period"
import { getDailyRoomPeaks } from "@/lib/reports/operations"
import { getRoomCount } from "@/lib/config"
import { SimpleBarChart } from "@/components/charts/bar-chart"
import { Panel, StatGrid, Stat, Table, Th, Td, Empty, Note, Bar } from "../ui"

export const dynamic = "force-dynamic"

const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"]
const WEEKDAY_LONG  = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"]
const WEEK_ORDER    = [1, 2, 3, 4, 5, 6, 0] // segunda → domingo

const FULL_COLOR = "#ef4444"
const WARN_COLOR = "#f59e0b"
const OK_COLOR   = "#219EBC"

/** "2027-03-09" → { dow, label: "09/03" } sem depender do fuso do servidor. */
function parseDay(date: string) {
  const [y, m, d] = date.split("-").map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return { dow, label: `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}` }
}

function fmtAvg(n: number): string {
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
}

export default async function SalasPage({
  searchParams,
}: {
  searchParams: Promise<ReportSearchParams>
}) {
  const sp      = await searchParams
  const periodo = parsePeriodo(sp)
  const now     = nowBrazil()
  const b       = getPeriodBounds(periodo, now, { de: sp.de, ate: sp.ate })

  const [days, roomCount] = await Promise.all([
    getDailyRoomPeaks(b.start, b.end),
    getRoomCount(),
  ])

  const rows = days.map((d) => ({ ...d, ...parseDay(d.date) }))

  const tone = (peak: number) =>
    peak >= roomCount ? FULL_COLOR : peak === roomCount - 1 ? WARN_COLOR : OK_COLOR

  const top      = rows.reduce<(typeof rows)[number] | null>((m, r) => (!m || r.peak > m.peak ? r : m), null)
  const avgPeak  = rows.length ? rows.reduce((s, r) => s + r.peak, 0) / rows.length : 0
  const fullDays = rows.filter((r) => r.peak >= roomCount).length
  const over     = rows.filter((r) => r.peak > roomCount).length

  const byWeekday = WEEK_ORDER.map((dow) => {
    const list = rows.filter((r) => r.dow === dow)
    return {
      dow,
      days: list.length,
      max:  list.reduce((m, r) => Math.max(m, r.peak), 0),
      avg:  list.length ? list.reduce((s, r) => s + r.peak, 0) / list.length : 0,
    }
  }).filter((w) => w.days > 0)

  const showChart = rows.length > 0 && rows.length <= 62

  return (
    <div className="flex flex-col gap-4">
      <p className="-mt-1 text-[11.5px] text-muted-foreground">
        Período: <strong className="font-medium text-[var(--text)]">{b.periodLabel}</strong>
        {" · "}conta aulas presenciais e online com o professor na sede
      </p>

      <StatGrid cols={4}>
        <Stat
          label="Salas cadastradas"
          value={String(roomCount)}
          sub="Número definido em Configurações"
        />
        <Stat
          label="Maior pico"
          value={top ? `${top.peak} de ${roomCount}` : "—"}
          sub={top ? `${WEEKDAY_SHORT[top.dow]}, ${top.label} às ${top.peakStart}` : "Sem aulas no período"}
        />
        <Stat
          label="Média do pico diário"
          value={rows.length ? fmtAvg(avgPeak) : "—"}
          sub={`${rows.length} dia${rows.length !== 1 ? "s" : ""} com aula`}
        />
        <Stat
          label="Dias com todas ocupadas"
          value={String(fullDays)}
          sub={rows.length ? `de ${rows.length} dia${rows.length !== 1 ? "s" : ""} com aula` : undefined}
          tone={fullDays > 0 ? "negative" : undefined}
        />
      </StatGrid>

      {rows.length === 0 ? (
        <Panel title="Salas usadas por dia">
          <Empty
            label="Nenhuma aula ocupando sala neste período."
            hint="Entram aulas presenciais e aulas online em que o professor está na sede."
          />
        </Panel>
      ) : (
        <>
          <Panel
            title="Salas usadas por dia"
            subtitle="Maior número de salas ocupadas ao mesmo tempo em cada dia"
          >
            {showChart ? (
              <SimpleBarChart
                data={rows.map((r) => ({ label: r.label, value: r.peak, color: tone(r.peak) }))}
                height={220}
              />
            ) : (
              <Note>
                O gráfico aparece em períodos de até dois meses. Para períodos maiores,
                use o resumo por dia da semana e a tabela abaixo.
              </Note>
            )}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: OK_COLOR }} /> Com folga
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: WARN_COLOR }} /> Sobrou 1 sala
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: FULL_COLOR }} /> Todas ocupadas
              </span>
            </div>
            {over > 0 && (
              <Note>
                Em {over} dia{over !== 1 ? "s" : ""} o pico passou do número de salas
                cadastradas. Isso acontece com aulas criadas antes de o número de salas
                ser ajustado, ou se o número em Configurações está menor que o real.
              </Note>
            )}
          </Panel>

          <Panel
            title="Por dia da semana"
            subtitle="Quantas salas cada dia da semana costuma precisar"
          >
            <Table>
              <thead>
                <tr>
                  <Th>Dia</Th>
                  <Th align="right">Dias com aula</Th>
                  <Th align="right">Maior pico</Th>
                  <Th align="right">Média do pico</Th>
                </tr>
              </thead>
              <tbody>
                {byWeekday.map((w) => (
                  <tr key={w.dow} className="border-t border-border">
                    <Td className="font-medium">{WEEKDAY_LONG[w.dow]}</Td>
                    <Td align="right" mono>{w.days}</Td>
                    <Td align="right" mono>
                      <span style={{ color: w.max >= roomCount ? FULL_COLOR : undefined }}>
                        {w.max} de {roomCount}
                      </span>
                    </Td>
                    <Td align="right" mono>{fmtAvg(w.avg)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>

          <Panel title="Dia a dia" subtitle="Pico de salas, horário em que acontece e aulas que ocuparam sala">
            <Table>
              <thead>
                <tr>
                  <Th>Data</Th>
                  <Th>Salas no pico</Th>
                  <Th>Horário do pico</Th>
                  <Th align="right">Aulas na sede</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.date} className="border-t border-border">
                    <Td className="whitespace-nowrap font-medium">
                      <span className="text-muted-foreground">{WEEKDAY_SHORT[r.dow]},</span> {r.label}
                    </Td>
                    <Td>
                      <div className="flex min-w-[140px] items-center gap-2.5">
                        <span className="w-12 shrink-0 font-mono" style={{ fontFeatureSettings: '"tnum"' }}>
                          {r.peak} de {roomCount}
                        </span>
                        <Bar ratio={r.peak / roomCount} color={tone(r.peak)} />
                      </div>
                    </Td>
                    <Td mono className="whitespace-nowrap text-muted-foreground">
                      {r.peakStart} às {r.peakEnd}
                    </Td>
                    <Td align="right" mono>{r.lessons}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Note>
              As aulas não ficam presas a uma sala específica: o número é calculado pelos
              horários que se sobrepõem. Entram aulas agendadas, confirmadas, realizadas e
              faltas (a sala ficou reservada); canceladas ficam de fora. Para mudar o número
              de salas, vá em{" "}
              <Link href="/admin/config" className="underline underline-offset-2">Configurações</Link>.
            </Note>
          </Panel>
        </>
      )}
    </div>
  )
}
