/**
 * O aluno que está sendo cadastrado já existe?
 *   certo  = mesmo nome E mesmo contato do responsável → não cria;
 *   !certo = só o nome bate (há muitos "João da Silva") → pergunta.
 */
import type { Prisma } from "@prisma/client"
import { mesmoAluno } from "@/lib/alunos-repetidos"
import { chaveTelefone, temAdesivo } from "@/lib/responsaveis"

export interface AlunoExistente {
  id: string; nome: string; ra: string; serie: string; exAluno: boolean
  responsavel: string | null; certo: boolean
}

export interface DadosAlunoNovo {
  nome:        string
  guardianId?: string | null
  /** Telefones e e-mails de contato informados (do responsável, ou do próprio aluno adulto). */
  telefones?:  (string | null | undefined)[]
  emails?:     (string | null | undefined)[]
}

export async function buscarAlunosExistentes(
  db: Pick<Prisma.TransactionClient, "student">, dados: DadosAlunoNovo,
): Promise<AlunoExistente[]> {
  if (dados.nome.trim().length < 5) return []
  const fones  = (dados.telefones ?? []).map((t) => chaveTelefone(t ?? null)).filter(Boolean)
  const emails = (dados.emails ?? []).map((e) => e?.trim().toLowerCase()).filter(Boolean)
  const alunos = await db.student.findMany({
    select: {
      id: true, name: true, ra: true, grade: true, status: true, guardianId: true,
      guardian: { select: { user: { select: { name: true, phone: true, email: true } } } },
    },
  })
  return alunos.flatMap((a): AlunoExistente[] => {
    const nome = mesmoAluno(dados.nome, a.name)
    if (!nome) return []
    const resp = a.guardian?.user
    const fone = chaveTelefone(resp?.phone ?? null)
    const contato =
      (Boolean(dados.guardianId) && dados.guardianId === a.guardianId) ||
      (fone !== null && fones.includes(fone)) ||
      (Boolean(resp?.email) && emails.includes(resp!.email!.trim().toLowerCase()))
    // Quase igual (até 2 letras) com o mesmo contato pode ser gêmeo: só pergunta
    if (nome !== "igual" && !contato) return []
    return [{
      id: a.id, nome: a.name, ra: a.ra, serie: a.grade, exAluno: a.status === "FORMER",
      responsavel: resp?.name ?? null, certo: contato && nome !== "digitacao",
    }]
  }).sort((a, b) => Number(b.certo) - Number(a.certo) || Number(temAdesivo(a.nome)) - Number(temAdesivo(b.nome))).slice(0, 4)
}

/** Trava do servidor: mensagem se o aluno não pode ser criado, ou null. */
export async function impedeNovoAluno(
  db: Pick<Prisma.TransactionClient, "student">, dados: DadosAlunoNovo, confirmouOutro: boolean,
): Promise<string | null> {
  const [igual] = await buscarAlunosExistentes(db, dados)
  if (!igual) return null
  if (igual.certo) {
    return `Nada foi criado: este aluno já existe (${igual.nome}, R.A. ${igual.ra}${igual.exAluno ? ", ex-aluno" : ""}), com o mesmo responsável.`
  }
  return confirmouOutro ? null
    : `Já existe um aluno chamado ${igual.nome} (R.A. ${igual.ra}). Se for outra pessoa com o mesmo nome, marque essa opção e salve de novo.`
}
