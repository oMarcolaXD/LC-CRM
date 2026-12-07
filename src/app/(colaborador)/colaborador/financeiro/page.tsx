import { prisma }        from "@/lib/prisma"
import { fmtAulas }         from "@/lib/lessons"
import { situacao, diasDeAtraso, whereSituacao, SITUACAO_LABEL, SITUACAO_VARIANT, type SituacaoCobranca } from "@/lib/payments"
import { linkWhatsapp } from "@/lib/whatsapp-link"
import Link from "next/link"
import { nowBrazil }     from "@/lib/datetime"
import { wherePacoteUtilizavel } from "@/lib/packages"
import { PageHeader }    from "@/components/shared/page-header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge }         from "@/components/ui/badge"
import { PaymentActions }    from "./payment-actions"
import { EditPaymentDialog } from "./edit-payment-dialog"
import { DollarSign, BookOpen, AlertCircle, MessageCircle } from "lucide-react"
import { LinkButton }    from "@/components/shared/link-button"
import { format }        from "date-fns"
import { ptBR }          from "date-fns/locale"

function brl(v: number) { return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) }

// Situação derivada da data, não do status gravado. Ver src/lib/payments.ts.

interface FinanceiroPageProps {
  searchParams: Promise<{ filter?: string }>
}

export default async function ColaboradorFinanceiroPage({ searchParams }: FinanceiroPageProps) {
  const { filter } = await searchParams
  const now = nowBrazil()
  const aba = (["PENDING", "PAID", "OVERDUE"] as const).includes(filter as SituacaoCobranca)
    ? (filter as SituacaoCobranca)
    : null

  const [payments, packages, totalRows] = await Promise.all([
    prisma.payment.findMany({
      where:   aba ? whereSituacao(aba, now) : undefined,
      include: { student: { include: { user: true, guardian: { include: { user: true } } } } },
      orderBy: { dueDate: "asc" },
      // Vencidas vêm todas: agrupadas por aluno, cortar no meio daria total errado
      take:    aba === "OVERDUE" ? undefined : 100,
    }),
    prisma.lessonPackage.findMany({
      where:   wherePacoteUtilizavel(now),
      include: { student: { include: { user: true } } },
      orderBy: { remainingLessons: "asc" },
    }),
    // Totais sobre a base inteira: antes somavam só as 100 linhas exibidas e
    // mudavam conforme a aba selecionada.
    prisma.payment.findMany({ select: { amount: true, status: true, dueDate: true } }),
  ])

  const totals: Record<SituacaoCobranca, number> = { PENDING: 0, PAID: 0, OVERDUE: 0 }
  totalRows.forEach((p) => { totals[situacao(p, now)] += Number(p.amount) })

  type Cobranca = (typeof payments)[number]
  const linha = (p: Cobranca, agrupado = false) => (
                <div key={p.id}
                  className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${
                    !agrupado && situacao(p, now) === "OVERDUE" ? "border-destructive/30 bg-destructive/5" : "border-border"
                  }`}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {!agrupado && <p className="text-sm font-medium">{p.student.name ?? "Aluno"}</p>}
                      {!agrupado && situacao(p, now) === "OVERDUE" && (
                        <AlertCircle className="w-3.5 h-3.5 text-destructive" />
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {p.description ?? "Cobrança"} ·{" "}
                      {p.status === "PAID" && p.paidAt
                        ? `Pago em ${format(p.paidAt, "dd/MM/yyyy", { locale: ptBR })}`
                        : `Vence ${format(p.dueDate, "dd/MM/yyyy", { locale: ptBR })}`
                      }
                      {p.method && ` · ${p.method}`}
                      {p.installmentTotal && p.installmentTotal > 1 &&
                        ` · Parcela ${p.installmentNumber}/${p.installmentTotal}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <p className="text-sm font-bold">{brl(Number(p.amount))}</p>
                    {!agrupado && <Badge variant={SITUACAO_VARIANT[situacao(p, now)]}>{SITUACAO_LABEL[situacao(p, now)]}</Badge>}
                    <PaymentActions id={p.id} status={p.status} method={p.method} />
                    <EditPaymentDialog
                      studentName={p.student.name ?? "Aluno"}
                      payment={{
                        id:          p.id,
                        amount:      Number(p.amount),
                        dueDate:     format(p.dueDate, "yyyy-MM-dd"),
                        paidAt:      p.paidAt ? format(p.paidAt, "yyyy-MM-dd") : null,
                        description: p.description ?? null,
                        method:      p.method      ?? null,
                        status:      p.status,
                        installmentNumber:  p.installmentNumber,
                        installmentTotal:   p.installmentTotal,
                        installmentGroupId: p.installmentGroupId,
                      }}
                    />
                  </div>
                </div>
  )

  // Vencidas: agrupadas por aluno, do atraso mais antigo para o mais novo
  const porAluno = new Map<string, { studentId: string; nome: string; ra: string; responsavel: string | null; telefone: string | null; total: number; dias: number; cobrancas: Cobranca[] }>()
  if (aba === "OVERDUE") {
    for (const p of payments) {
      let d = porAluno.get(p.studentId)
      if (!d) {
        d = {
          studentId: p.studentId, nome: p.student.name ?? "Aluno", ra: p.student.ra,
          responsavel: p.student.guardian?.user.name ?? null,
          telefone:    p.student.guardian?.user.phone ?? p.student.user?.phone ?? null,
          total: 0, dias: 0, cobrancas: [],
        }
        porAluno.set(p.studentId, d)
      }
      d.total += Number(p.amount)
      d.dias = Math.max(d.dias, diasDeAtraso(p, now))
      d.cobrancas.push(p)
    }
  }
  const devedores = [...porAluno.values()].sort((a, b) => b.dias - a.dias || b.total - a.total)

  const FILTER_TABS = [
    { v: "",        l: "Todas"    },
    { v: "PENDING", l: "A vencer" },
    { v: "OVERDUE", l: "Vencidas" },
    { v: "PAID",    l: "Pagas"    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="FINANCEIRO"
        description="Verificação de pagamentos e emissão de recibos"
      >
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/colaborador/financeiro/cantina" variant="outline" size="sm">🍪 Cantina</LinkButton>
          <LinkButton href="/colaborador/financeiro/lancar" size="sm">Lançar recebimentos</LinkButton>
        </div>
      </PageHeader>

      {/* Cards de resumo */}
      <div className="grid grid-cols-3 gap-3">
        {(["PENDING", "PAID", "OVERDUE"] as const).map((s) => (
          <Card key={s} className={s === "OVERDUE" && totals.OVERDUE > 0 ? "border-destructive/40" : ""}>
            <CardContent className="p-4 text-center">
              <p className="text-xs text-muted-foreground uppercase tracking-wide">{SITUACAO_LABEL[s]}</p>
              <p className="text-lg font-bold mt-1">{brl(totals[s])}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Lista de pagamentos */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="font-sub text-base flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-primary" />
              Cobranças
            </span>
            <div className="flex gap-1">
              {FILTER_TABS.map(({ v, l }) => (
                <a key={v} href={`?filter=${v}`}
                  className={`text-xs px-2 py-1 rounded-md transition-colors ${
                    filter === v || (v === "" && !filter)
                      ? "bg-primary text-white"
                      : "hover:bg-muted text-muted-foreground"
                  }`}>
                  {l}
                </a>
              ))}
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">Nenhuma cobrança</p>
          ) : (
            <div className="space-y-2">
              {aba === "OVERDUE"
                ? devedores.map((d) => {
                    const wa = linkWhatsapp(d.telefone)
                    return (
                      <div key={d.studentId} className="rounded-lg border border-destructive/30">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-destructive/5 rounded-t-lg">
                          <div className="min-w-0">
                            <Link href={`/colaborador/alunos/${d.studentId}`} className="text-sm font-semibold hover:underline">{d.nome}</Link>
                            <span className="ml-1.5 font-mono text-[10.5px] text-muted-foreground">RA {d.ra}</span>
                            <p className="text-xs text-muted-foreground">
                              {d.responsavel ? `Responsável: ${d.responsavel}` : "Sem responsável"}{d.telefone ? ` · ${d.telefone}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded ${d.dias >= 60 ? "bg-red-100 text-red-700" : d.dias >= 15 ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground"}`}
                                  title="Atraso da cobrança mais antiga">
                              {d.dias} dia{d.dias !== 1 ? "s" : ""}
                            </span>
                            <span className="text-sm font-bold">{brl(d.total)}</span>
                            {wa && (
                              <a href={wa} target="_blank" rel="noopener noreferrer" title="Abrir WhatsApp"
                                 className="inline-flex w-7 h-7 items-center justify-center rounded-full text-green-700 hover:bg-green-50">
                                <MessageCircle className="w-4 h-4" />
                              </a>
                            )}
                          </div>
                        </div>
                        <div className="space-y-1.5 p-2">{d.cobrancas.map((p) => linha(p, true))}</div>
                      </div>
                    )
                  })
                : payments.map((p) => linha(p))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Pacotes ativos */}
      {packages.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="font-sub text-base flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-primary" />
              Pacotes Ativos
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {packages.map((pkg) => {
                const pct = Math.round((Number(pkg.remainingLessons) / Number(pkg.totalLessons)) * 100)
                return (
                  <div key={pkg.id} className="flex items-center gap-4 p-3 rounded-lg border border-border">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium">{pkg.student.name ?? "Aluno"}</p>
                      <p className="text-xs text-muted-foreground">
                        {brl(Number(pkg.pricePerLesson))}/aula
                        {pkg.expiresAt && ` · vence ${format(pkg.expiresAt, "dd/MM/yyyy", { locale: ptBR })}`}
                      </p>
                      {/* Barra de progresso */}
                      <div className="mt-1.5 h-1.5 bg-muted rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct > 40 ? "bg-green-500" :
                            pct > 15 ? "bg-yellow-500" : "bg-red-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`text-lg font-bold ${
                        Number(pkg.remainingLessons) <= 1 ? "text-destructive" :
                        Number(pkg.remainingLessons) <= 2 ? "text-orange-600" : "text-foreground"
                      }`}>
                        {fmtAulas(Number(pkg.remainingLessons))}
                      </p>
                      <p className="text-xs text-muted-foreground">de {fmtAulas(Number(pkg.totalLessons))}</p>
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
