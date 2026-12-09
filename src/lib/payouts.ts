/**
 * Cálculo do repasse dos professores. Só para uso no servidor (páginas e
 * actions que já conferiram o perfil). Ficava em actions/financeiro.ts, um
 * arquivo "use server": ali qualquer usuário logado — professor ou aluno —
 * podia chamar e ler quanto cada professor recebe.
 */
import { prisma } from "@/lib/prisma"
import { loadRateHistory, rateAt } from "@/lib/teacher-rates"

/**
 * Calcula (sem persistir) o repasse de um professor num mês/ano: soma as horas
 * das aulas COMPLETED × hourlyRate. Reutilizado na tela de repasses e ao marcar
 * como pago. Retorna também `hourlyRate` para exibição.
 */
export async function computePayout(teacherId: string, month: number, year: number) {
  const payouts = await computePayouts([teacherId], month, year)
  return payouts.get(teacherId)!
}

/**
 * `computePayout` de vários professores de uma vez: 3 consultas no total, seja
 * qual for o número de professores. Antes eram 3 consultas POR professor (N+1),
 * o que deixava a tela de repasses e o hub financeiro lentos.
 */
export async function computePayouts(teacherIds: string[], month: number, year: number) {
  const start = new Date(year, month - 1, 1)
  const end   = new Date(year, month, 0, 23, 59, 59)

  const [teachers, lessons, history] = await Promise.all([
    prisma.teacher.findMany({ where: { id: { in: teacherIds } }, select: { id: true, hourlyRate: true } }),
    prisma.lesson.findMany({
      where:  { teacherId: { in: teacherIds }, status: "COMPLETED", scheduledAt: { gte: start, lte: end } },
      select: { teacherId: true, duration: true, scheduledAt: true },
    }),
    loadRateHistory(teacherIds),
  ])

  const rateById    = new Map(teachers.map((t) => [t.id, Number(t.hourlyRate ?? 0)]))
  const lessonsById = new Map<string, typeof lessons>()
  for (const l of lessons) {
    const list = lessonsById.get(l.teacherId) ?? []
    list.push(l)
    lessonsById.set(l.teacherId, list)
  }

  const result = new Map<string, { totalLessons: number; totalAmount: number; hourlyRate: number; lessonCount: number }>()
  for (const teacherId of teacherIds) {
    // Cada aula vale a taxa vigente NA DATA DELA. Antes tudo usava o valor atual,
    // então um reajuste reescrevia o custo de meses já trabalhados.
    const hourlyRate = rateById.get(teacherId) ?? 0
    const faixas     = history.get(teacherId)
    const doMes      = lessonsById.get(teacherId) ?? []
    const totalUnits = doMes.reduce((sum, l) => sum + l.duration / 60, 0)
    const totalAmount = doMes.reduce(
      (sum, l) => sum + (l.duration / 60) * rateAt(faixas, l.scheduledAt, hourlyRate),
      0,
    )
    result.set(teacherId, { totalLessons: totalUnits, totalAmount, hourlyRate, lessonCount: doMes.length })
  }
  return result
}

/**
 * Repasses pendentes com dia de pagamento próximo/na janela (mês corrente).
 * Usado nos avisos in-app do hub financeiro e da tela de repasses. Considera
 * "próximo" quando hoje já passou de (payDayStart − 3).
 */
export async function getPayoutAlerts() {
  const now   = new Date()
  const month = now.getMonth() + 1
  const year  = now.getFullYear()
  const today = now.getDate()

  const teachers = await prisma.teacher.findMany({
    where:   { payDayStart: { not: null } },
    include: { user: { select: { name: true } } },
  })

  const paidThisMonth = await prisma.teacherPayout.findMany({
    where:  { month, year, status: "PAID" },
    select: { teacherId: true },
  })
  const paidSet = new Set(paidThisMonth.map((p) => p.teacherId))

  const alerts: {
    teacherId: string; name: string; totalAmount: number
    payDayStart: number; payDayEnd: number; overdue: boolean
  }[] = []

  const naJanela = teachers.filter(
    (t) => !paidSet.has(t.id) && today >= t.payDayStart! - 3,   // fora disso: ainda longe da janela
  )
  const payouts = naJanela.length > 0
    ? await computePayouts(naJanela.map((t) => t.id), month, year)
    : new Map()

  for (const t of naJanela) {
    const start = t.payDayStart!
    const end   = t.payDayEnd ?? t.payDayStart!
    const { totalAmount } = payouts.get(t.id)!
    if (totalAmount <= 0) continue
    alerts.push({
      teacherId:   t.id,
      name:        t.user.name,
      totalAmount,
      payDayStart: start,
      payDayEnd:   end,
      overdue:     today > end,
    })
  }

  return alerts.sort((a, b) => a.payDayEnd - b.payDayEnd)
}
