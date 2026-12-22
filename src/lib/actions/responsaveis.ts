"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { requireCollaboratorOrAdmin } from "@/lib/guards"
import { comResultado, type ActionResult } from "@/lib/action-result"
import { buscarAlunosExistentes, type AlunoExistente } from "@/lib/aluno-existente"
import { buscarResponsaveisExistentes, type ResponsavelExistente } from "@/lib/responsavel-existente"

function atualizarTelas() {
  revalidatePath("/colaborador/alunos", "layout")
  revalidatePath("/admin/alunos")
  revalidatePath("/colaborador/agenda")
  revalidatePath("/admin/agenda")
}

/** Enquanto se digita um novo responsável: quem já existe com esses dados? */
export async function buscarResponsavelAction(
  dados: { nome: string; telefone: string; email: string },
): Promise<ResponsavelExistente[]> {
  await requireCollaboratorOrAdmin()
  return buscarResponsaveisExistentes(prisma, {
    nome: String(dados.nome ?? ""), telefone: String(dados.telefone ?? ""), email: String(dados.email ?? ""),
  })
}

/** Enquanto se cadastra um aluno: ele já existe? */
export async function buscarAlunoExistenteAction(
  dados: { nome: string; guardianId: string; telefones: string[]; emails: string[] },
): Promise<AlunoExistente[]> {
  await requireCollaboratorOrAdmin()
  return buscarAlunosExistentes(prisma, {
    nome: String(dados.nome ?? ""), guardianId: String(dados.guardianId ?? ""),
    telefones: [dados.telefones ?? []].flat().map(String), emails: [dados.emails ?? []].flat().map(String),
  })
}

/** Liga um aluno SEM responsável a um responsável que já existe. */
export async function vincularResponsavelAction(studentId: string, guardianId: string): Promise<ActionResult<null>> {
  return comResultado(async () => {
    const session = await requireCollaboratorOrAdmin()
    const guardian = await prisma.guardian.findUnique({ where: { id: guardianId }, select: { id: true } })
    if (!guardian) throw new Error("Responsável não encontrado")

    await prisma.$transaction(async (tx) => {
      // O filtro evita trocar o responsável de quem já ganhou um nesse meio-tempo
      const { count } = await tx.student.updateMany({
        where: { id: studentId, guardianId: null },
        data:  { guardianId },
      })
      if (count === 0) throw new Error("Este aluno já tem responsável. Atualize a página.")
      await tx.activityLog.create({
        data: {
          userId: session.user.id, action: "VINCULAR_RESPONSAVEL", entityType: "Student", entityId: studentId,
          metadata: { guardianId },
        },
      })
    })
    atualizarTelas()
    return null
  })
}

/**
 * Passa os alunos dos cadastros repetidos para o que fica. Nada é apagado: o
 * cadastro antigo só fica sem alunos, e o registro guarda quem estava onde.
 */
export async function juntarResponsaveisAction(manterId: string, outrosIds: string[]): Promise<ActionResult<{ alunos: number }>> {
  return comResultado(async () => {
    const session = await requireCollaboratorOrAdmin()
    const outros = [...new Set(outrosIds)].filter((id) => id !== manterId)
    if (outros.length === 0) throw new Error("Escolha pelo menos dois cadastros")

    const encontrados = await prisma.guardian.findMany({
      where:  { id: { in: [manterId, ...outros] } },
      select: {
        id: true, user: { select: { id: true, name: true, phone: true, role: true } },
        students: { select: { id: true, name: true } },
      },
    })
    if (encontrados.length !== outros.length + 1) throw new Error("Cadastro não encontrado. Atualize a página.")
    // Aluno que responde por si mesmo não é cadastro repetido de ninguém
    if (encontrados.some((g) => g.user.role !== "GUARDIAN")) throw new Error("Um destes cadastros não é só de responsável")

    const manter = encontrados.find((g) => g.id === manterId)!
    const saem   = encontrados.filter((g) => g.id !== manterId)
    const fone   = manter.user.phone ? null : saem.find((g) => g.user.phone)?.user.phone ?? null

    const alunos = await prisma.$transaction(async (tx) => {
      const { count } = await tx.student.updateMany({
        where: { guardianId: { in: outros } },
        data:  { guardianId: manterId },
      })
      if (fone) await tx.user.update({ where: { id: manter.user.id }, data: { phone: fone } })
      await tx.activityLog.create({
        data: {
          userId: session.user.id, action: "JUNTAR_RESPONSAVEIS", entityType: "Guardian", entityId: manterId,
          metadata: { ficou: manter.user.name, de: saem.map((g) => ({ guardianId: g.id, nome: g.user.name, alunos: g.students })) },
        },
      })
      return count
    })
    atualizarTelas()
    return { alunos }
  })
}
