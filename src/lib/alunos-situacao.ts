// Filtros de cada aba da lista de alunos (Ativos, Formados, Ex-alunos).
// Ex-aluno = marcado como ex-aluno OU (jeito antigo) com a conta desativada.

import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"

export type AbaAlunos = "ativos" | "formados" | "inativos" | "todos"

export const ONDE_ATIVOS: Prisma.StudentWhereInput = {
  status: "ACTIVE",
  OR: [{ userId: null }, { user: { active: true } }],
}

export const ONDE_FORMADOS: Prisma.StudentWhereInput = { status: "GRADUATED" }

export const ONDE_EX_ALUNOS: Prisma.StudentWhereInput = {
  OR: [{ status: "FORMER" }, { status: "ACTIVE", user: { active: false } }],
}

export function ondeDaAba(aba: AbaAlunos): Prisma.StudentWhereInput | undefined {
  if (aba === "formados") return ONDE_FORMADOS
  if (aba === "inativos") return ONDE_EX_ALUNOS
  if (aba === "todos")    return undefined
  return ONDE_ATIVOS
}

export function lerAba(valor: string | undefined): AbaAlunos {
  return valor === "formados" || valor === "inativos" || valor === "todos" ? valor : "ativos"
}

export interface ContagemAbas { ativos: number; formados: number; inativos: number; todos: number }

export async function contarAbas(): Promise<ContagemAbas> {
  const [ativos, formados, inativos, todos] = await Promise.all([
    prisma.student.count({ where: ONDE_ATIVOS }),
    prisma.student.count({ where: ONDE_FORMADOS }),
    prisma.student.count({ where: ONDE_EX_ALUNOS }),
    prisma.student.count(),
  ])
  return { ativos, formados, inativos, todos }
}
