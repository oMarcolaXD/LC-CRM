"use server"

import { prisma } from "@/lib/prisma"
import { requireCollaboratorOrAdmin } from "@/lib/guards"
import { buscarAlunosExistentes, type AlunoExistente } from "@/lib/aluno-existente"
import { buscarResponsaveisExistentes, type ResponsavelExistente } from "@/lib/responsavel-existente"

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
