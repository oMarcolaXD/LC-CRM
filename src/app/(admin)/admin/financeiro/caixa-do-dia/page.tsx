// Caixa do dia (só admin): tudo o que entrou e saiu num dia, num lugar só.
// Pedido da equipe: conferir a gaveta e a maquininha no fim do dia sem montar
// período personalizado em três relatórios diferentes.
//
// Entradas = cobranças pagas (aulas, pacotes, turmas, aulões) + cantina paga.
// Saídas   = despesas quitadas + repasses de professor pagos.
// O dia é o de Brasília. Valores brutos (o que a pessoa pagou); a taxa da
// maquininha aparece à parte, como estimativa.
import Link from "next/link"
import { addDays, format, isValid, parseISO } from "date-fns"
import { ptBR } from "date-fns/locale"
import { ChevronLeft, ChevronRight, Plus } from "lucide-react"
import { prisma } from "@/lib/prisma"
import { formatBR, nowBrazil } from "@/lib/datetime"
import { EXPENSE_CATEGORY_LABEL } from "@/lib/expenses"
import { PageHeader } from "@/components/shared/page-header"
import { LinkButton } from "@/components/shared/link-button"

export const dynamic = "force-dynamic"

const SEM_FORMA = "Sem forma informada"

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const ymd = (d: Date) => format(d, "yyyy-MM-dd")

/**
 * Dia (yyyy-MM-dd) a que um lançamento pertence. Algumas telas gravam só a data
 * ("2026-12-09" vira 00:00 UTC, que em Brasília é 21h do dia ANTERIOR). Esse
 * horário exato é tratado como data pura; o resto segue o relógio de Brasília.
 */
function diaDe(d: Date): string {
  const soData = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0
  return soData ? d.toISOString().slice(0, 10) : formatBR(d, "yyyy-MM-dd")
}

interface Entrada {
  id:        string
  origem:    "Aula" | "Cantina"
  aluno:     string
  studentId: string
  descricao: string
  forma:     string
  valor:     number
  taxa:      number
}

interface Saida {
  id:        string
  tipo:      "Despesa" | "Repasse"
  descricao: string
  detalhe:   string
  valor:     number
}

export default async function CaixaDoDiaPage({ searchParams }: { searchParams: Promise<{ data?: string }> }) {
  const { data } = await searchParams
  const hoje = ymd(nowBrazil())
  const parsed = data ? parseISO(data) : null
  const dia = parsed && isValid(parsed) ? ymd(parsed) : hoje
  const ref = parseISO(dia)

  // Busca com folga (do 00:00 UTC do dia até 03:00 UTC do dia seguinte) e filtra
  // por diaDe — cobre tanto "só a data" quanto horários de Brasília.
  const ini = new Date(`${dia}T00:00:00.000Z`)
  const fim = new Date(ini.getTime() + 27 * 3600_000)
  const janela = { gte: ini, lt: fim }

  const [pagamentos, cantina, despesas, repasses] = await Promise.all([
    prisma.payment.findMany({
      where:   { status: "PAID", paidAt: janela },
      select:  { id: true, amount: true, feeAmount: true, method: true, description: true, paidAt: true,
                 studentId: true, student: { select: { name: true } } },
      orderBy: { paidAt: "asc" },
    }),
    prisma.canteenSale.findMany({
      where:   { status: "PAID", paidAt: janela },
      select:  { id: true, amount: true, method: true, description: true, paidAt: true,
                 studentId: true, student: { select: { name: true } } },
      orderBy: { paidAt: "asc" },
    }),
    prisma.expense.findMany({
      where:   { paidAt: janela },
      select:  { id: true, description: true, category: true, amount: true, paidAt: true },
      orderBy: { paidAt: "asc" },
    }),
    prisma.teacherPayout.findMany({
      where:   { status: "PAID", paidAt: janela },
      select:  { id: true, month: true, year: true, totalAmount: true, paidAt: true,
                 teacher: { select: { user: { select: { name: true } } } } },
    }),
  ])

  const doDia = <T extends { paidAt: Date | null }>(l: T[]) => l.filter((x) => x.paidAt && diaDe(x.paidAt) === dia)

  const entradas: Entrada[] = [
    ...doDia(pagamentos).map((p) => ({
      id: p.id, origem: "Aula" as const, aluno: p.student.name ?? "Aluno", studentId: p.studentId,
      descricao: p.description?.trim() || "Cobrança", forma: p.method?.trim() || SEM_FORMA,
      valor: Number(p.amount), taxa: Number(p.feeAmount ?? 0),
    })),
    ...doDia(cantina).map((c) => ({
      id: c.id, origem: "Cantina" as const, aluno: c.student.name ?? "Aluno", studentId: c.studentId,
      descricao: c.description, forma: c.method?.trim() || SEM_FORMA,
      valor: Number(c.amount), taxa: 0,
    })),
  ].sort((a, b) => a.forma.localeCompare(b.forma) || a.aluno.localeCompare(b.aluno))

  const saidas: Saida[] = [
    ...doDia(despesas).map((d) => ({
      id: d.id, tipo: "Despesa" as const, descricao: d.description,
      detalhe: EXPENSE_CATEGORY_LABEL[d.category], valor: Number(d.amount),
    })),
    ...doDia(repasses).map((r) => ({
      id: r.id, tipo: "Repasse" as const, descricao: r.teacher.user.name,
      detalhe: `Repasse de ${String(r.month).padStart(2, "0")}/${r.year}`, valor: Number(r.totalAmount),
    })),
  ]

  const totalEntradas = entradas.reduce((s, e) => s + e.valor, 0)
  const totalTaxas    = entradas.reduce((s, e) => s + e.taxa, 0)
  const totalSaidas   = saidas.reduce((s, e) => s + e.valor, 0)
  const saldo         = totalEntradas - totalSaidas

  // Por forma de pagamento — é o quadro de conferir gaveta e maquininha
  const porForma = new Map<string, { qtd: number; total: number }>()
  for (const e of entradas) {
    const f = porForma.get(e.forma) ?? { qtd: 0, total: 0 }
    f.qtd++; f.total += e.valor
    porForma.set(e.forma, f)
  }
  const formas = [...porForma].sort(([a, x], [b, y]) =>
    (a === SEM_FORMA ? 1 : 0) - (b === SEM_FORMA ? 1 : 0) || y.total - x.total)

  const rotulo   = cap(format(ref, "EEEE, dd 'de' MMMM 'de' yyyy", { locale: ptBR }))
  const anterior = ymd(addDays(ref, -1))
  const proximo  = ymd(addDays(ref, 1))

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <PageHeader title="Caixa do dia" description="Tudo o que entrou e saiu no dia" backHref="/admin/financeiro">
        <LinkButton href="/admin/financeiro/lancar" size="sm">
          <Plus className="w-4 h-4 mr-1" /> Lançar recebimento
        </LinkButton>
      </PageHeader>

      {/* Navegação do dia */}
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`?data=${anterior}`} aria-label="Dia anterior"
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-border hover:bg-accent">
          <ChevronLeft className="w-4 h-4" />
        </Link>
        <form className="flex items-center gap-2">
          <input type="date" name="data" defaultValue={dia}
            className="h-9 rounded-lg border border-border bg-background px-2 text-sm" />
          <button type="submit" className="h-9 px-3 rounded-lg border border-border text-sm hover:bg-accent">Ver</button>
        </form>
        <Link href={`?data=${proximo}`} aria-label="Próximo dia"
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-border hover:bg-accent">
          <ChevronRight className="w-4 h-4" />
        </Link>
        {dia !== hoje && (
          <Link href="?" className="h-9 px-3 inline-flex items-center rounded-lg text-sm text-primary hover:bg-accent">Hoje</Link>
        )}
        <span className="text-sm font-medium ml-1">{rotulo}{dia === hoje && " · hoje"}</span>
      </div>

      {/* Resumo */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Resumo titulo="Entrou" valor={brl(totalEntradas)} cls="text-green-600"
          sub={`${entradas.length} lançamento${entradas.length === 1 ? "" : "s"}${totalTaxas > 0 ? ` · taxas ~${brl(totalTaxas)}` : ""}`} />
        <Resumo titulo="Saiu" valor={brl(totalSaidas)} cls="text-red-600"
          sub={`${saidas.length} pagamento${saidas.length === 1 ? "" : "s"}`} />
        <Resumo titulo="Saldo do dia" valor={brl(saldo)} cls={saldo >= 0 ? "text-primary" : "text-red-600"}
          sub="entrou − saiu" />
      </div>

      {/* Por forma de pagamento */}
      <section className="rounded-xl border border-border bg-card">
        <h2 className="px-4 pt-4 pb-2 font-sub font-semibold">Por forma de pagamento</h2>
        <p className="px-4 pb-3 text-xs text-muted-foreground">Para conferir a gaveta, a maquininha e o extrato.</p>
        {formas.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">Nenhuma entrada neste dia.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {formas.map(([forma, f]) => (
                <tr key={forma} className="border-t border-border">
                  <td className={`px-4 py-2 font-medium ${forma === SEM_FORMA ? "text-orange-600" : ""}`}>
                    {forma}
                    {forma === SEM_FORMA && (
                      <span className="block text-[11px] font-normal text-muted-foreground">
                        Pagamentos marcados como pagos sem dizer como — edite a cobrança para informar
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-muted-foreground text-right">{f.qtd}×</td>
                  <td className="px-4 py-2 text-right font-semibold tabular-nums">{brl(f.total)}</td>
                </tr>
              ))}
              <tr className="border-t border-border bg-muted/40">
                <td className="px-4 py-2 font-semibold">Total</td>
                <td />
                <td className="px-4 py-2 text-right font-bold tabular-nums">{brl(totalEntradas)}</td>
              </tr>
            </tbody>
          </table>
        )}
      </section>

      {/* Entradas */}
      <section className="rounded-xl border border-border bg-card">
        <h2 className="px-4 py-3 font-sub font-semibold">Entradas</h2>
        {entradas.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">Nada recebido neste dia.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr className="border-t border-border">
                  <th className="px-4 py-2 text-left font-medium">Aluno</th>
                  <th className="px-4 py-2 text-left font-medium">O quê</th>
                  <th className="px-4 py-2 text-left font-medium">Forma</th>
                  <th className="px-4 py-2 text-right font-medium">Valor</th>
                </tr>
              </thead>
              <tbody>
                {entradas.map((e) => (
                  <tr key={`${e.origem}-${e.id}`} className="border-t border-border">
                    <td className="px-4 py-2">
                      <Link href={`/admin/financeiro/alunos/${e.studentId}`} className="font-medium hover:underline">{e.aluno}</Link>
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {e.origem === "Cantina" && <span className="mr-1">🍪</span>}{e.descricao}
                    </td>
                    <td className={`px-4 py-2 ${e.forma === SEM_FORMA ? "text-orange-600" : ""}`}>{e.forma}</td>
                    <td className="px-4 py-2 text-right font-medium tabular-nums">{brl(e.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Saídas */}
      <section className="rounded-xl border border-border bg-card">
        <h2 className="px-4 py-3 font-sub font-semibold">Saídas</h2>
        {saidas.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">Nada pago neste dia.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {saidas.map((s) => (
                <tr key={`${s.tipo}-${s.id}`} className="border-t border-border">
                  <td className="px-4 py-2 font-medium">{s.descricao}</td>
                  <td className="px-4 py-2 text-muted-foreground">{s.detalhe}</td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums text-red-600">{brl(s.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

function Resumo({ titulo, valor, sub, cls }: { titulo: string; valor: string; sub: string; cls: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{titulo}</p>
      <p className={`text-2xl font-bold tabular-nums mt-1 ${cls}`}>{valor}</p>
      <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>
    </div>
  )
}
