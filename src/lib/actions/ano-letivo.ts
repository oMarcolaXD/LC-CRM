"use server"

import { prisma }         from "@/lib/prisma"
import { auth }           from "@/lib/auth"
import { revalidatePath } from "next/cache"
import type { Prisma }    from "@prisma/client"
import {
  SERIES_QUE_AVANCAM, planejarVirada, nivelDepois, anoLetivoTerminando,
} from "@/lib/ano-letivo"

async function exigirAdmin() {
  const session = await auth()
  if (session?.user?.role !== "ADMIN") throw new Error("Só administradores podem fazer a virada do ano.")
  return session
}

async function exigirEquipe() {
  const session = await auth()
  const role = session?.user?.role
  if (role !== "ADMIN" && role !== "COLLABORATOR") throw new Error("Sem permissão")
  return session!
}

/** Alunos que entram na virada: ativos, numa série escolar (6º EF a 3º EM). */
const ONDE_ENTRA_NA_VIRADA: Prisma.StudentWhereInput = {
  status: "ACTIVE",
  grade:  { in: SERIES_QUE_AVANCAM },
  OR:     [{ userId: null }, { user: { active: true } }],
}

function revalidarAlunos() {
  revalidatePath("/colaborador/alunos", "layout")
  revalidatePath("/admin/alunos")
  revalidatePath("/admin/virada-do-ano")
}

/**
 * Aplica a virada do ano `deAno` → `deAno + 1`.
 * `ficamIds` = alunos que repetiram (continuam na mesma série).
 * Tudo numa transação só: ou aplica para todos, ou para ninguém.
 */
export async function aplicarViradaAction(deAno: number, ficamIds: string[]) {
  const session = await exigirAdmin()
  if (deAno !== anoLetivoTerminando()) throw new Error("Ano da virada inválido. Recarregue a página.")

  const jaFeita = await prisma.schoolYearRollover.findUnique({ where: { fromYear: deAno } })
  if (jaFeita) throw new Error(`A virada de ${deAno} para ${deAno + 1} já foi feita.`)

  const alunos = await prisma.student.findMany({
    where:  ONDE_ENTRA_NA_VIRADA,
    select: { id: true, grade: true, educationLevel: true },
  })
  const plano = planejarVirada(alunos, new Set(ficamIds))
  const agora = new Date()

  const ops: Prisma.PrismaPromise<unknown>[] = [
    // Primeiro: o registro da virada (fromYear é único → uma segunda virada igual falha aqui)
    prisma.schoolYearRollover.create({
      data: {
        fromYear: deAno, appliedById: session.user.id,
        promoted: plano.avancam.length, graduated: plano.formados.length, kept: plano.ficam.length,
      },
    }),
    // Histórico: a série de cada aluno no ano que terminou
    prisma.studentGradeHistory.createMany({
      data: alunos.map((a) => ({ studentId: a.id, year: deAno, grade: a.grade })),
    }),
  ]

  // Avança agrupando por série (uma atualização por série, não uma por aluno)
  const porSerie = new Map<string, string[]>()
  for (const a of plano.avancam) porSerie.set(a.de, [...(porSerie.get(a.de) ?? []), a.id])
  for (const [de, ids] of porSerie) {
    const para = plano.avancam.find((a) => a.de === de)!.para
    ops.push(prisma.student.updateMany({ where: { id: { in: ids }, grade: de }, data: { grade: para } }))
  }
  // Quem saiu do 9º ano passa a ser Ensino Médio
  const do9 = plano.avancam.filter((a) => a.de === "9º EF").map((a) => a.id)
  const nivelNovo = nivelDepois("9º EF", "EF2")
  if (do9.length) {
    ops.push(prisma.student.updateMany({
      where: { id: { in: do9 }, OR: [{ educationLevel: "EF2" }, { educationLevel: null }] },
      data:  { educationLevel: nivelNovo },
    }))
  }
  // 3º EM → Formados
  if (plano.formados.length) {
    ops.push(prisma.student.updateMany({
      where: { id: { in: plano.formados.map((f) => f.id) } },
      data:  { status: "GRADUATED", statusChangedAt: agora },
    }))
  }
  ops.push(prisma.activityLog.create({
    data: {
      userId: session.user.id, action: "VIRADA_ANO_LETIVO", entityType: "SchoolYearRollover", entityId: String(deAno),
      metadata: { de: deAno, para: deAno + 1, avancaram: plano.avancam.length, formados: plano.formados.length, repetiram: plano.ficam.length },
    },
  }))

  await prisma.$transaction(ops)
  revalidarAlunos()
  return { avancaram: plano.avancam.length, formados: plano.formados.length, repetiram: plano.ficam.length }
}

/**
 * Desfaz a última virada: cada aluno volta para a série gravada no histórico
 * e quem tinha ido para Formados volta a ser ativo.
 */
export async function desfazerViradaAction(deAno: number) {
  const session = await exigirAdmin()
  const ultima = await prisma.schoolYearRollover.findFirst({ orderBy: { fromYear: "desc" } })
  if (!ultima || ultima.fromYear !== deAno) throw new Error("Só dá para desfazer a virada mais recente.")

  const historico = await prisma.studentGradeHistory.findMany({
    where:  { year: deAno },
    select: { studentId: true, grade: true },
  })

  const ops: Prisma.PrismaPromise<unknown>[] = []
  const porSerie = new Map<string, string[]>()
  for (const h of historico) porSerie.set(h.grade, [...(porSerie.get(h.grade) ?? []), h.studentId])
  for (const [serie, ids] of porSerie) {
    ops.push(prisma.student.updateMany({ where: { id: { in: ids } }, data: { grade: serie } }))
  }
  const eram9 = porSerie.get("9º EF") ?? []
  if (eram9.length) {
    ops.push(prisma.student.updateMany({ where: { id: { in: eram9 }, educationLevel: "EM" }, data: { educationLevel: "EF2" } }))
  }
  const eram3 = porSerie.get("3º EM") ?? []
  if (eram3.length) {
    // Volta para ativo quem foi para Formados — e também quem foi decidido
    // (Continua estudando / Encerrar) depois da virada.
    ops.push(prisma.student.updateMany({
      where: {
        id: { in: eram3 },
        OR: [{ status: "GRADUATED" }, { status: "FORMER", statusChangedAt: { gte: ultima.appliedAt } }],
      },
      data:  { status: "ACTIVE", statusChangedAt: new Date() },
    }))
    ops.push(prisma.student.updateMany({ where: { id: { in: eram3 } }, data: { educationLevel: "EM" } }))
  }
  ops.push(prisma.studentGradeHistory.deleteMany({ where: { year: deAno } }))
  ops.push(prisma.schoolYearRollover.delete({ where: { fromYear: deAno } }))
  ops.push(prisma.activityLog.create({
    data: { userId: session.user.id, action: "DESFAZER_VIRADA_ANO_LETIVO", entityType: "SchoolYearRollover", entityId: String(deAno) },
  }))

  await prisma.$transaction(ops)
  revalidarAlunos()
  return { alunos: historico.length }
}

export type DecisaoFormado = "REPETIU" | "CONTINUA" | "ENCERRAR"

/** O que fazer com um aluno que está em Formados. */
export async function decidirFormadoAction(studentId: string, decisao: DecisaoFormado) {
  const session = await exigirEquipe()
  const aluno = await prisma.student.findUnique({ where: { id: studentId }, select: { status: true, name: true } })
  if (!aluno) throw new Error("Aluno não encontrado")
  if (aluno.status !== "GRADUATED") throw new Error("Este aluno não está em Formados.")

  const data: Prisma.StudentUpdateInput =
    decisao === "REPETIU"  ? { status: "ACTIVE", grade: "3º EM",      educationLevel: "EM" }
    : decisao === "CONTINUA" ? { status: "ACTIVE", grade: "Vestibular", educationLevel: "VESTIBULAR" }
    :                          { status: "FORMER" }

  await prisma.$transaction([
    prisma.student.update({ where: { id: studentId }, data: { ...data, statusChangedAt: new Date() } }),
    prisma.activityLog.create({
      data: { userId: session.user.id, action: "DECISAO_FORMADO", entityType: "Student", entityId: studentId, metadata: { decisao, nome: aluno.name } },
    }),
  ])
  revalidarAlunos()
}
