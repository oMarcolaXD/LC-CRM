/**
 * O responsável que está sendo cadastrado já existe? Usado nos cadastros de
 * aluno, na tela (para sugerir vincular) e no servidor (para não duplicar).
 */
import type { Prisma } from "@prisma/client"
import { chaveTelefone, palavrasDoNome } from "@/lib/responsaveis"

export interface ResponsavelExistente {
  id:       string
  nome:     string
  telefone: string | null
  email:    string | null
  alunos:   string[]
  /** Telefone ou e-mail igual: é o mesmo contato, só dá para vincular. */
  certo:    boolean
  motivo:   string
}

export async function buscarResponsaveisExistentes(
  db: Pick<Prisma.TransactionClient, "guardian">,
  dados: { nome?: string | null; telefone?: string | null; email?: string | null },
): Promise<ResponsavelExistente[]> {
  const fone  = chaveTelefone(dados.telefone ?? null)
  const email = dados.email?.trim().toLowerCase() || null
  const nome  = palavrasDoNome(dados.nome ?? "")
  if (!fone && !email && nome.length < 2) return []

  // Compara aqui e não no banco: os telefones antigos têm formatos variados
  // (+55, com ou sem o 9, com parênteses).
  const todos = await db.guardian.findMany({
    select: { id: true, user: { select: { name: true, phone: true, email: true } }, students: { select: { name: true }, orderBy: { name: "asc" } } },
  })
  return todos.flatMap((g): ResponsavelExistente[] => {
    const outro = palavrasDoNome(g.user.name)
    const motivos = [
      ...(fone && fone === chaveTelefone(g.user.phone) ? ["mesmo telefone"] : []),
      ...(email && email === g.user.email?.trim().toLowerCase() ? ["mesmo e-mail"] : []),
    ]
    const certo = motivos.length > 0
    // Primeiro e último nome iguais: só sugere, porque homônimo existe
    if (nome.length >= 2 && outro.length >= 2 && nome[0] === outro[0] && nome.at(-1) === outro.at(-1)) motivos.push("mesmo nome")
    if (motivos.length === 0) return []
    return [{
      id: g.id, nome: g.user.name, telefone: g.user.phone, email: g.user.email,
      alunos: g.students.map((s) => s.name), certo, motivo: motivos.join(" e "),
    }]
  }).sort((a, b) => Number(b.certo) - Number(a.certo)).slice(0, 4)
}

/**
 * Trava do servidor: devolve a mensagem a mostrar se este responsável não pode
 * ser criado do zero, ou null se pode.
 */
export async function impedeNovoResponsavel(
  db: Pick<Prisma.TransactionClient, "guardian" | "user">,
  dados: { telefone?: string | null; email?: string | null },
): Promise<string | null> {
  const [igual] = await buscarResponsaveisExistentes(db, dados)
  if (igual) return `Este responsável já existe: ${igual.nome} (${igual.motivo}). Vincule o aluno a esse cadastro em vez de criar outro.`
  const email = dados.email?.trim()
  const dono = email ? await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { name: true } }) : null
  return dono ? `O e-mail do responsável já está em uso por ${dono.name}, que não é responsável no sistema. Use outro e-mail.` : null
}
