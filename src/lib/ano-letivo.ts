// Virada do ano letivo: qual série vem depois de qual.
// Só as séries escolares avançam. Vestibular, ENEM, ETEC, Concurso e Superior não mudam.

import type { EducationLevel } from "@prisma/client"

/** Série seguinte. "FORMADO" = saiu do 3º EM. */
export const PROXIMA_SERIE: Record<string, string> = {
  "6º EF": "7º EF",
  "7º EF": "8º EF",
  "8º EF": "9º EF",
  "9º EF": "1º EM",
  "1º EM": "2º EM",
  "2º EM": "3º EM",
  "3º EM": "FORMADO",
}

export const SERIES_QUE_AVANCAM = Object.keys(PROXIMA_SERIE)

/**
 * Ano letivo que está terminando (o "de" da virada).
 * De março a dezembro é o ano atual; em janeiro e fevereiro ainda é o ano
 * anterior — a virada costuma ser feita entre dezembro e o começo das aulas.
 */
export function anoLetivoTerminando(agora = new Date()): number {
  const ano = agora.getFullYear()
  return agora.getMonth() <= 1 ? ano - 1 : ano
}

/** Época de fazer a virada (dezembro a fevereiro) — usado para o aviso na tela de alunos. */
export function epocaDeVirada(agora = new Date()): boolean {
  const m = agora.getMonth()
  return m === 11 || m <= 1
}

/** Nível de ensino depois de avançar (só muda de EF2 para EM ao sair do 9º ano). */
export function nivelDepois(serieAntes: string, nivelAtual: EducationLevel | null): EducationLevel | null {
  if (serieAntes === "9º EF" && (nivelAtual === "EF2" || nivelAtual === null)) return "EM"
  return nivelAtual
}

export interface AlunoNaVirada {
  id: string
  grade: string
}

export interface PlanoDaVirada {
  avancam:   { id: string; de: string; para: string }[]
  formados:  { id: string }[]
  ficam:     { id: string; serie: string }[]
}

/** Monta o que vai acontecer com cada aluno. `ficamIds` = quem repetiu (não avança). */
export function planejarVirada(alunos: AlunoNaVirada[], ficamIds: Set<string>): PlanoDaVirada {
  const plano: PlanoDaVirada = { avancam: [], formados: [], ficam: [] }
  for (const a of alunos) {
    const proxima = PROXIMA_SERIE[a.grade]
    if (!proxima) continue
    if (ficamIds.has(a.id))        plano.ficam.push({ id: a.id, serie: a.grade })
    else if (proxima === "FORMADO") plano.formados.push({ id: a.id })
    else                            plano.avancam.push({ id: a.id, de: a.grade, para: proxima })
  }
  return plano
}
