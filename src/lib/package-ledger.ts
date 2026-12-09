// Regra única de saldo de pacote: quanto o aluno tem, de onde a aula sai e
// quais aulas mexem no pacote.
//
// ── Por que existe ────────────────────────────────────────────────────────────
// Antes, cada tela escolhia "o pacote" do seu jeito: o perfil mostrava o ativo
// MAIS ANTIGO, o agendamento debitava do ativo MAIS NOVO, e nenhum dos dois
// olhava o prazo nem somava os pacotes. Com dois pacotes ativos (renovou antes
// de acabar, ou um cancelamento devolveu aula ao pacote antigo), o perfil dizia
// "sem saldo" e travava o agendamento, ou o saldo de um pacote ficava preso.
//
// Agora:
//   • Saldo do aluno = soma dos pacotes UTILIZÁVEIS (ativo, com saldo, no prazo).
//   • A aula sai do pacote utilizável MAIS ANTIGO primeiro (o que vence antes),
//     e pode dividir entre dois pacotes se um só não cobrir.
//   • A devolução (package-refund.ts) faz o caminho inverso: preenche o espaço
//     usado do pacote mais novo para o mais antigo, sem passar do total.

import { prisma } from "@/lib/prisma"
import { wherePacoteUtilizavel } from "@/lib/packages"
import { aulasDe, fmtAulas } from "@/lib/lessons"

const r1 = (n: number) => Math.round(n * 10) / 10

/**
 * A aula desconta do pacote do aluno? Aula individual e aula em grupo de
 * pacote (dupla) sim. Aula de turma (contrato por período), aulão e aula em
 * grupo avulsa (cobrada por fora, `priceOverride`) não.
 */
export function consomePacote(aula: {
  lessonType:     string
  courseId?:      string | null
  priceOverride?: unknown
}): boolean {
  if (aula.lessonType !== "INDIVIDUAL" && aula.lessonType !== "GROUP") return false
  if (aula.courseId) return false
  if (aula.priceOverride != null) return false
  return true
}

export interface PacoteSaldo {
  id:        string
  total:     number
  restante:  number
  compra:    Date
  expiraEm:  Date | null
}

export interface SaldoAluno {
  /** Soma de todos os pacotes utilizáveis. */
  total:   number
  /** Pacotes utilizáveis, na ordem em que serão consumidos (mais antigo primeiro). */
  pacotes: PacoteSaldo[]
}

/** Saldo utilizável de cada aluno (alunos sem pacote voltam com total 0). */
export async function saldosDosAlunos(studentIds: string[]): Promise<Map<string, SaldoAluno>> {
  const ids = [...new Set(studentIds)]
  const pacotes = await prisma.lessonPackage.findMany({
    where:   { studentId: { in: ids }, ...wherePacoteUtilizavel() },
    orderBy: [{ purchaseDate: "asc" }, { id: "asc" }],
    select:  { id: true, studentId: true, totalLessons: true, remainingLessons: true, purchaseDate: true, expiresAt: true },
  })
  const mapa = new Map<string, SaldoAluno>(ids.map((id) => [id, { total: 0, pacotes: [] }]))
  for (const p of pacotes) {
    const s = mapa.get(p.studentId)!
    const restante = Number(p.remainingLessons)
    s.pacotes.push({ id: p.id, total: Number(p.totalLessons), restante, compra: p.purchaseDate, expiraEm: p.expiresAt })
    s.total = r1(s.total + restante)
  }
  return mapa
}

export async function saldoDoAluno(studentId: string): Promise<SaldoAluno> {
  return (await saldosDosAlunos([studentId])).get(studentId)!
}

/**
 * Operações que debitam `custo` aulas do saldo do aluno, do pacote mais antigo
 * para o mais novo. Lança erro (sem gravar nada) se o saldo não cobre.
 * Devolve operações para pôr no mesmo `$transaction` da criação da aula.
 *
 * `nome` só entra na mensagem de erro (útil em aula com vários alunos).
 */
export function operacoesDeDebitoComSaldo(saldo: SaldoAluno, custo: number, nome?: string) {
  const c = r1(custo)
  if (c <= 0) return []
  if (saldo.total < c) {
    const quem = nome ? `${nome} tem` : "O aluno tem"
    throw new Error(
      saldo.total <= 0
        ? `${nome ?? "Aluno"} sem saldo de aulas disponível — adicione um pacote primeiro`
        : `Saldo insuficiente: ${quem} ${fmtAulas(saldo.total)} aula(s) e isto precisa de ${fmtAulas(c)}.`,
    )
  }
  let falta = c
  const ops = []
  for (const p of saldo.pacotes) {
    if (falta <= 0) break
    const parte = Math.min(p.restante, falta)
    if (parte <= 0) continue
    const novo = r1(p.restante - parte)
    ops.push(prisma.lessonPackage.update({
      where: { id: p.id },
      data:  { remainingLessons: novo, status: novo <= 0 ? "EXHAUSTED" : "ACTIVE" },
    }))
    // Mantém o objeto em dia: a mesma `saldo` pode ser usada para outro débito.
    p.restante = novo
    falta = r1(falta - parte)
  }
  saldo.total = r1(saldo.total - c)
  saldo.pacotes = saldo.pacotes.filter((p) => p.restante > 0)
  return ops
}

export async function operacoesDeDebito(studentId: string, custo: number, nome?: string) {
  return operacoesDeDebitoComSaldo(await saldoDoAluno(studentId), custo, nome)
}

/**
 * Débito de um pacote escolhido a dedo (o atendente escolheu "deste pacote").
 * Não olha os outros pacotes.
 */
export async function operacoesDeDebitoNoPacote(packageId: string, custo: number) {
  const pkg = await prisma.lessonPackage.findUnique({ where: { id: packageId } })
  if (!pkg) throw new Error("Pacote não encontrado")
  const restante = Number(pkg.remainingLessons)
  const c = r1(custo)
  if (restante < c) {
    throw new Error(`Saldo insuficiente nesse pacote: tem ${fmtAulas(restante)} aula(s) e isto precisa de ${fmtAulas(c)}.`)
  }
  const novo = r1(restante - c)
  return [prisma.lessonPackage.update({
    where: { id: packageId },
    data:  { remainingLessons: novo, status: novo <= 0 ? "EXHAUSTED" : "ACTIVE" },
  })]
}

/** Custo em aulas de uma aula, pela duração (60 min = 1 aula). */
export const custoDaAula = aulasDe
