// Resumo do ano: o retrato anual da escola em números de aula e de alunos.
//
// "Aula" segue a regra da casa: 60 min = 1 aula (uma de 90 min conta 1,5).
// Só entram aulas REALIZADAS e nunca COMPROMISSO (anotação de agenda).
// Aula em grupo conta uma vez no total da escola, mas conta para cada aluno
// que participou no total do aluno.

import { prisma } from "@/lib/prisma"
import { monthKeyFromDb } from "./period"

export function limitesDoAno(ano: number) {
  return {
    start: new Date(ano, 0, 1, 0, 0, 0, 0),
    end:   new Date(ano, 11, 31, 23, 59, 59, 999),
  }
}

export interface MesDoAno {
  key:       string
  aulas:     number
  alunos:    number
  novos:     number
}

export interface AlunoDoAno {
  studentId: string
  name:      string
  ra:        string
  grade:     string
  aulas:     number
  meses:     number
}

export interface ResumoAnual {
  ano:            number
  /** Aulas dadas pela escola (grupo conta uma vez). */
  aulas:          number
  /** Alunos distintos que tiveram pelo menos uma aula realizada no ano. */
  alunos:         number
  /** Soma das aulas de cada aluno (grupo conta para cada participante). */
  aulasPorAlunoTotal: number
  /** Meses com pelo menos uma aula realizada (para a média mensal). */
  mesesComAula:   number
  novos:          number
  /** Tiveram aula no ano e também no ano anterior. */
  voltaram:       number
  /** Tiveram aula no ano anterior e nenhuma neste. */
  naoVoltaram:    number
  meses:          Map<string, MesDoAno>
  porAluno:       AlunoDoAno[]
  porSerie:       { grade: string; alunos: number; aulas: number }[]
  porMateria:     { subject: string; aulas: number; alunos: number }[]
}

/**
 * `ate` corta o ano numa data (ex.: comparar 2025 só até o mesmo dia de hoje,
 * para o ano em andamento não parecer pior só por ainda não ter acabado).
 */
export async function getResumoAnual(ano: number, ate?: Date): Promise<ResumoAnual> {
  const { start, end: fim } = limitesDoAno(ano)
  const end = ate && ate < fim ? ate : fim
  const anterior = limitesDoAno(ano - 1)

  const [totais, mesesAulas, mesesNovos, porAluno, porMateria, retencao] = await Promise.all([
    prisma.$queryRaw<{ minutes: number; months: number }[]>`
      SELECT COALESCE(SUM(duration), 0)::int                       AS minutes,
             COUNT(DISTINCT DATE_TRUNC('month', "scheduledAt"))::int AS months
      FROM lessons
      WHERE "lessonType" <> 'COMPROMISSO' AND status = 'COMPLETED'
        AND "scheduledAt" >= ${start} AND "scheduledAt" <= ${end}
    `,
    prisma.$queryRaw<{ month: Date; minutes: number; students: number }[]>`
      SELECT DATE_TRUNC('month', l."scheduledAt")                   AS month,
             COALESCE(SUM(l.duration) FILTER (WHERE lp.rn IS NULL OR lp.rn = 1), 0)::int AS minutes,
             COUNT(DISTINCT lp."studentId")::int                   AS students
      FROM lessons l
      LEFT JOIN (
        SELECT "lessonId", "studentId",
               ROW_NUMBER() OVER (PARTITION BY "lessonId" ORDER BY "studentId") AS rn
        FROM lesson_participants
      ) lp ON lp."lessonId" = l.id
      WHERE l."lessonType" <> 'COMPROMISSO' AND l.status = 'COMPLETED'
        AND l."scheduledAt" >= ${start} AND l."scheduledAt" <= ${end}
      GROUP BY DATE_TRUNC('month', l."scheduledAt")
    `,
    prisma.$queryRaw<{ month: Date; count: number }[]>`
      SELECT DATE_TRUNC('month', "createdAt") AS month, COUNT(*)::int AS count
      FROM students
      WHERE "createdAt" >= ${start} AND "createdAt" <= ${end}
      GROUP BY DATE_TRUNC('month', "createdAt")
    `,
    // Série do aluno NAQUELE ano: se a virada já rodou, está no histórico.
    prisma.$queryRaw<AlunoDoAno[]>`
      SELECT s.id                                        AS "studentId",
             s.name                                      AS name,
             s.ra                                        AS ra,
             COALESCE(h.grade, s.grade)                  AS grade,
             (SUM(l.duration) / 60.0)::float8            AS aulas,
             COUNT(DISTINCT DATE_TRUNC('month', l."scheduledAt"))::int AS meses
      FROM lesson_participants lp
      JOIN lessons l  ON l.id = lp."lessonId"
      JOIN students s ON s.id = lp."studentId"
      LEFT JOIN student_grade_history h ON h."studentId" = s.id AND h.year = ${ano}
      WHERE l."lessonType" <> 'COMPROMISSO' AND l.status = 'COMPLETED'
        AND l."scheduledAt" >= ${start} AND l."scheduledAt" <= ${end}
      GROUP BY s.id, s.name, s.ra, COALESCE(h.grade, s.grade)
      ORDER BY aulas DESC, s.name
    `,
    prisma.$queryRaw<{ subject: string; aulas: number; alunos: number }[]>`
      SELECT COALESCE(sub.name, 'Sem matéria')           AS subject,
             (COALESCE(SUM(l.duration) FILTER (WHERE lp.rn IS NULL OR lp.rn = 1), 0) / 60.0)::float8 AS aulas,
             COUNT(DISTINCT lp."studentId")::int         AS alunos
      FROM lessons l
      LEFT JOIN subjects sub ON sub.id = l."subjectId"
      LEFT JOIN (
        SELECT "lessonId", "studentId",
               ROW_NUMBER() OVER (PARTITION BY "lessonId" ORDER BY "studentId") AS rn
        FROM lesson_participants
      ) lp ON lp."lessonId" = l.id
      WHERE l."lessonType" <> 'COMPROMISSO' AND l.status = 'COMPLETED'
        AND l."scheduledAt" >= ${start} AND l."scheduledAt" <= ${end}
      GROUP BY COALESCE(sub.name, 'Sem matéria')
      ORDER BY aulas DESC
    `,
    prisma.$queryRaw<{ voltaram: number; nao_voltaram: number }[]>`
      WITH este AS (
        SELECT DISTINCT lp."studentId" FROM lesson_participants lp
        JOIN lessons l ON l.id = lp."lessonId"
        WHERE l."lessonType" <> 'COMPROMISSO' AND l.status = 'COMPLETED'
          AND l."scheduledAt" >= ${start} AND l."scheduledAt" <= ${end}
      ), antes AS (
        SELECT DISTINCT lp."studentId" FROM lesson_participants lp
        JOIN lessons l ON l.id = lp."lessonId"
        WHERE l."lessonType" <> 'COMPROMISSO' AND l.status = 'COMPLETED'
          AND l."scheduledAt" >= ${anterior.start} AND l."scheduledAt" <= ${anterior.end}
      )
      SELECT (SELECT COUNT(*) FROM este  WHERE "studentId" IN (SELECT "studentId" FROM antes))::int AS voltaram,
             (SELECT COUNT(*) FROM antes WHERE "studentId" NOT IN (SELECT "studentId" FROM este))::int AS nao_voltaram
    `,
  ])

  const meses = new Map<string, MesDoAno>()
  const mes = (key: string) => {
    let m = meses.get(key)
    if (!m) { m = { key, aulas: 0, alunos: 0, novos: 0 }; meses.set(key, m) }
    return m
  }
  for (const r of mesesAulas) {
    const m = mes(monthKeyFromDb(r.month))
    m.aulas  = r.minutes / 60
    m.alunos = r.students
  }
  for (const r of mesesNovos) mes(monthKeyFromDb(r.month)).novos = r.count

  const series = new Map<string, { alunos: number; aulas: number }>()
  for (const a of porAluno) {
    const s = series.get(a.grade) ?? { alunos: 0, aulas: 0 }
    s.alunos += 1
    s.aulas  += a.aulas
    series.set(a.grade, s)
  }

  return {
    ano,
    aulas:        (totais[0]?.minutes ?? 0) / 60,
    alunos:       porAluno.length,
    aulasPorAlunoTotal: porAluno.reduce((s, a) => s + a.aulas, 0),
    mesesComAula: totais[0]?.months ?? 0,
    novos:        mesesNovos.reduce((s, r) => s + r.count, 0),
    voltaram:     retencao[0]?.voltaram ?? 0,
    naoVoltaram:  retencao[0]?.nao_voltaram ?? 0,
    meses,
    porAluno,
    porSerie: [...series].map(([grade, v]) => ({ grade, ...v })).sort((a, b) => ordemSerie(a.grade) - ordemSerie(b.grade)),
    porMateria,
  }
}

const ORDEM = ["6º EF", "7º EF", "8º EF", "9º EF", "1º EM", "2º EM", "3º EM", "Vestibular", "ENEM", "ETEC", "Concurso", "Superior"]
function ordemSerie(g: string) {
  const i = ORDEM.indexOf(g)
  return i === -1 ? ORDEM.length : i
}

/** Anos que têm alguma aula registrada, do mais recente ao mais antigo. */
export async function anosComAulas(): Promise<number[]> {
  const rows = await prisma.$queryRaw<{ ano: number }[]>`
    SELECT DISTINCT EXTRACT(YEAR FROM "scheduledAt")::int AS ano
    FROM lessons WHERE "lessonType" <> 'COMPROMISSO'
    ORDER BY ano DESC
  `
  return rows.map((r) => r.ano)
}
