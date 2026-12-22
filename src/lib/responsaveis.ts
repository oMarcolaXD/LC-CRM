/**
 * Conferência de responsáveis: acha o mesmo responsável cadastrado mais de uma
 * vez e alunos sem responsável que parecem irmãos de alguém. São pistas — quem
 * decide é a equipe, na tela.
 */
export interface AlunoConferencia {
  id:       string
  nome:     string
  ra:       string
  serie:    string
  ativo:    boolean
  telefone: string | null
  email:    string | null
}

export interface ResponsavelConferencia {
  id:       string
  nome:     string
  telefone: string | null
  email:    string | null
  alunos:   AlunoConferencia[]
}

export interface GrupoRepetido {
  responsaveis: ResponsavelConferencia[]
  motivos:      string[]
  /** true = só os sobrenomes batem: podem ser a mãe e o pai, ou outra família. */
  fraco:        boolean
}

export interface AlunoSemResponsavel {
  aluno:     AlunoConferencia
  sugestoes: { responsavel: ResponsavelConferencia; motivo: string }[]
}

const LIGACAO = new Set(["DA", "DE", "DO", "DAS", "DOS", "E"])

export function palavrasDoNome(nome: string): string[] {
  return nome.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase()
    .split(/[^A-Z]+/).filter((p) => p && !LIGACAO.has(p))
}

/** DDD + 8 últimos dígitos: ignora +55 e o 9 da frente, que uns põem e outros não. */
export function chaveTelefone(telefone: string | null): string | null {
  let d = (telefone ?? "").replace(/\D/g, "")
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2)
  if (d.length < 10 || d.length > 11) return null
  // Número de preenchimento (11 99999-9999, 00000...) não identifica ninguém
  if (/^(\d)\1+$/.test(d.slice(-8))) return null
  return d.slice(0, 2) + d.slice(-8)
}

const sobrenomes = (nome: string) => [...new Set(palavrasDoNome(nome).slice(1))]

/** Sobrenomes em comum que bastam para sugerir família: dois, ou um que seja raro. */
function familia(a: string[], b: string[], frequencia: Map<string, number>): string[] | null {
  const comuns = a.filter((s) => b.includes(s))
  if (comuns.length >= 2) return comuns
  return comuns.length === 1 && (frequencia.get(comuns[0]) ?? 0) <= 3 ? comuns : null
}

const legivel = (palavras: string[]) => palavras.map((p) => p[0] + p.slice(1).toLowerCase()).join(" ")

export function conferirResponsaveis(
  responsaveis: ResponsavelConferencia[],
  semResponsavel: AlunoConferencia[],
): { repetidos: GrupoRepetido[]; semResponsavel: AlunoSemResponsavel[] } {
  const comAlunos = responsaveis.filter((r) => r.alunos.length > 0)

  // Em quantos alunos cada sobrenome aparece: "Silva" sozinho não é pista
  const frequencia = new Map<string, number>()
  for (const a of [...comAlunos.flatMap((r) => r.alunos), ...semResponsavel]) {
    for (const s of sobrenomes(a.nome)) frequencia.set(s, (frequencia.get(s) ?? 0) + 1)
  }

  // ── Mesmo responsável em dois cadastros ─────────────────────────────────────
  const dados = comAlunos.map((r) => ({
    r,
    fone:     chaveTelefone(r.telefone),
    nome:     palavrasDoNome(r.nome),
    familias: r.alunos.map((a) => sobrenomes(a.nome)),
  }))
  const pai = dados.map((_, i) => i)
  const raiz = (i: number): number => (pai[i] === i ? i : (pai[i] = raiz(pai[i])))
  const motivos: { i: number; texto: string }[] = []
  const fracos: GrupoRepetido[] = []

  for (let i = 0; i < dados.length; i++) {
    for (let j = i + 1; j < dados.length; j++) {
      const [a, b] = [dados[i], dados[j]]
      const irmaos = a.familias.flatMap((x) => b.familias.map((y) => familia(x, y, frequencia))).find(Boolean) ?? null
      const texto =
        a.fone && a.fone === b.fone                                      ? "mesmo telefone"
      : a.nome.length >= 2 && a.nome.join(" ") === b.nome.join(" ")      ? "mesmo nome"
      : irmaos && a.nome[0] && a.nome[0] === b.nome[0]                   ? `nome parecido e alunos ${legivel(irmaos)}`
      : null
      if (texto) {
        pai[raiz(j)] = raiz(i)
        motivos.push({ i, texto })
      } else if (irmaos) {
        fracos.push({ responsaveis: [a.r, b.r], motivos: [`alunos com o sobrenome ${legivel(irmaos)}`], fraco: true })
      }
    }
  }

  const grupos = new Map<number, GrupoRepetido>()
  dados.forEach((d, i) => {
    const g = grupos.get(raiz(i)) ?? { responsaveis: [], motivos: [], fraco: false }
    g.responsaveis.push(d.r)
    grupos.set(raiz(i), g)
  })
  for (const m of motivos) {
    const g = grupos.get(raiz(m.i))!
    if (!g.motivos.includes(m.texto)) g.motivos.push(m.texto)
  }
  const fortes = [...grupos.values()].filter((g) => g.responsaveis.length > 1)
  const jaJuntos = (g: GrupoRepetido) =>
    fortes.some((f) => g.responsaveis.every((r) => f.responsaveis.includes(r)))

  // ── Aluno sem responsável que parece irmão de alguém ────────────────────────
  const orfaos = semResponsavel.map((aluno): AlunoSemResponsavel => {
    const fone  = chaveTelefone(aluno.telefone)
    const email = aluno.email?.trim().toLowerCase()
    const meus  = sobrenomes(aluno.nome)
    const sugestoes = dados.flatMap(({ r, fone: foneDoResp, nome, familias }) => {
      if (fone && fone === foneDoResp) return [{ responsavel: r, motivo: "mesmo telefone", peso: 0 }]
      if (email && email === r.email?.trim().toLowerCase()) return [{ responsavel: r, motivo: "mesmo e-mail", peso: 0 }]
      const k = familias.findIndex((f) => familia(meus, f, frequencia))
      if (k >= 0) return [{ responsavel: r, motivo: `mesmo sobrenome de ${r.alunos[k].nome}`, peso: 1 }]
      const comResp = familia(meus, nome.slice(1), frequencia)
      return comResp ? [{ responsavel: r, motivo: `sobrenome ${legivel(comResp)}`, peso: 2 }] : []
    })
    return {
      aluno,
      sugestoes: sugestoes.sort((a, b) => a.peso - b.peso).slice(0, 4)
        .map(({ responsavel, motivo }) => ({ responsavel, motivo })),
    }
  })

  return {
    repetidos:      [...fortes, ...fracos.filter((g) => !jaJuntos(g))],
    semResponsavel: orfaos.sort((a, b) => Number(b.sugestoes.length > 0) - Number(a.sugestoes.length > 0)),
  }
}
