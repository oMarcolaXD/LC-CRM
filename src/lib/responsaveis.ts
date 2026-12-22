/**
 * Conferência de responsáveis: acha o mesmo responsável cadastrado mais de uma
 * vez e alunos sem responsável que parecem irmãos de alguém.
 *
 * Sobrenome igual não prova nada. Por isso cada par soma pistas de fontes
 * diferentes (contato, observações da ficha, aulas, escola, data de cadastro):
 *   forte = contato igual ou ficha que cita o irmão;
 *   media = sobrenome MAIS alguma pista de outra fonte;
 *   fraca = só nome ou sobrenome — a tela mostra, mas não oferece juntar.
 * Mesmo na forte, quem decide é a equipe.
 */
export interface AlunoConferencia {
  id:       string
  nome:     string
  ra:       string
  serie:    string
  ativo:    boolean
  telefone: string | null
  email:    string | null
  escola:   string | null
  /** "yyyy-MM-dd" */
  criadoEm: string
  /** Observações da ficha, juntas num texto só. */
  notas:    string
}

export interface ResponsavelConferencia {
  id:       string
  nome:     string
  telefone: string | null
  email:    string | null
  alunos:   AlunoConferencia[]
}

/** Aulas em que o aluno esteve (fora aulão e turma): `aulas` = ids, `dias` = datas. */
export type Presencas = Map<string, { aulas: Set<string>; dias: Set<string> }>

export type Forca = "forte" | "media" | "fraca"

export interface GrupoRepetido {
  responsaveis: ResponsavelConferencia[]
  forca:        Forca
  pistas:       string[]
  /** O que não bate e pede atenção antes de juntar. */
  alertas:      string[]
}

export interface Sugestao {
  responsavel: ResponsavelConferencia
  forca:       Forca
  pistas:      string[]
}

export interface AlunoSemResponsavel {
  aluno:     AlunoConferencia
  sugestoes: Sugestao[]
}

const LIGACAO = new Set(["DA", "DE", "DO", "DAS", "DOS", "E"])
const ORDEM: Record<Forca, number> = { forte: 0, media: 1, fraca: 2 }

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase()

/**
 * "Adesivos" que a equipe escreve no próprio nome para ninguém usar o cadastro
 * repetido: "Ana Souza (FICHA DUPLICADA)", "João - não marcar aula".
 */
const ADESIVO = /\b(?:(?:FICHA|CADASTRO|ALUN[AO])\s+)?(?:DUPLICAD[AO]S?|DUPLICATAS?|DUPLICIDADE|REPETID[AO]S?)\b|\b(?:(?:POR\s+)?FAVOR\s+)?NAO\s+(?:MARCAR|AGENDAR|USAR|LANCAR|UTILIZAR)(?:\s+(?:MAIS|AULAS?|NADA|NEST[AE]|ESS[AE]|EST[AE]|FICHA|CADASTRO|PERFIL|AQUI))*\b/g

export const temAdesivo = (nome: string) => semAcento(nome).search(ADESIVO) >= 0

export function palavrasDoNome(nome: string): string[] {
  return semAcento(nome).replace(ADESIVO, " ").split(/[^A-Z]+/).filter((p) => p && !LIGACAO.has(p))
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

const chaveEmail = (email: string | null) => email?.trim().toLowerCase() || null
const sobrenomes = (nome: string) => [...new Set(palavrasDoNome(nome).slice(1))]
const legivel    = (palavras: string[]) => palavras.map((p) => p[0] + p.slice(1).toLowerCase()).join(" ")

/**
 * A ficha de `a` fala do irmão `b`? ("irmã da Júlia", "irmão: Pedro Moura")
 * Só o primeiro nome serviria para qualquer Júlia da escola: ele vale apenas
 * quando os dois já têm sobrenome em comum; senão, a ficha precisa trazer o
 * nome com pelo menos um sobrenome.
 */
function fichaCita(a: AlunoConferencia, b: AlunoConferencia, mesmaFamilia: boolean): boolean {
  const [primeiro, ...resto] = palavrasDoNome(b.nome)
  if (!primeiro) return false
  return [...semAcento(a.notas).matchAll(/\bIRMA(?:O|OS|S)?\b([^\n.;]{0,60})/g)].some(([, trecho]) => {
    const palavras = palavrasDoNome(trecho)
    return palavras.includes(primeiro) && (mesmaFamilia || resto.some((s) => palavras.includes(s)))
  })
}

export function conferirResponsaveis(
  responsaveis: ResponsavelConferencia[],
  semResponsavel: AlunoConferencia[],
  presencas: Presencas = new Map(),
): { repetidos: GrupoRepetido[]; semResponsavel: AlunoSemResponsavel[] } {
  const comAlunos = responsaveis.filter((r) => r.alunos.length > 0)
  const todos     = [...comAlunos.flatMap((r) => r.alunos), ...semResponsavel]

  const contar = (chaves: string[]) => {
    const m = new Map<string, number>()
    for (const c of chaves) m.set(c, (m.get(c) ?? 0) + 1)
    return m
  }
  // "Silva" sozinho não é pista, nem o dia em que se importou uma planilha inteira
  const porSobrenome = contar(todos.flatMap((a) => sobrenomes(a.nome)))
  const porDia       = contar(todos.map((a) => a.criadoEm))

  /** Sobrenomes em comum que valem como pista: dois, ou um que seja raro na escola. */
  const familia = (a: string[], b: string[]): string[] | null => {
    const comuns = a.filter((s) => b.includes(s))
    if (comuns.length >= 2) return comuns
    return comuns.length === 1 && (porSobrenome.get(comuns[0]) ?? 0) <= 3 ? comuns : null
  }

  /** Compara dois alunos: podem ser irmãos? */
  function irmaos(a: AlunoConferencia, b: AlunoConferencia): { forca: Forca; pistas: string[]; familia: string[] | null } | null {
    const certas: string[] = []
    if (chaveTelefone(a.telefone) && chaveTelefone(a.telefone) === chaveTelefone(b.telefone)) certas.push(`mesmo telefone de ${b.nome}`)
    const nomes = familia(sobrenomes(a.nome), sobrenomes(b.nome))
    if (fichaCita(a, b, nomes !== null) || fichaCita(b, a, nomes !== null)) certas.push(`a ficha diz que é irmão(ã) de ${b.nome}`)
    if (!nomes && certas.length === 0) return null

    const apoio: string[] = []
    const [pa, pb] = [presencas.get(a.id), presencas.get(b.id)]
    if (pa && pb) {
      const juntas = [...pa.aulas].filter((x) => pb.aulas.has(x)).length
      const dias   = [...pa.dias].filter((x) => pb.dias.has(x)).length
      if (juntas > 0) apoio.push(`${juntas} aula${juntas > 1 ? "s" : ""} em dupla com ${b.nome}`)
      else if (dias >= 3 && dias * 2 >= Math.min(pa.dias.size, pb.dias.size)) apoio.push(`vêm nos mesmos dias (${dias} vezes)`)
    }
    if (a.escola && b.escola && semAcento(a.escola).trim() === semAcento(b.escola).trim()) apoio.push(`mesma escola (${a.escola.trim()})`)
    if (a.criadoEm === b.criadoEm && (porDia.get(a.criadoEm) ?? 0) <= 6) apoio.push("cadastrados no mesmo dia")

    return {
      forca:   certas.length > 0 ? "forte" : apoio.length > 0 ? "media" : "fraca",
      pistas:  [...certas, ...(nomes ? [`mesmo sobrenome de ${b.nome} (${legivel(nomes)})`] : []), ...apoio],
      familia: nomes,
    }
  }

  const melhor = <T extends { forca: Forca; pistas: string[] }>(xs: (T | null)[]): T | null =>
    xs.filter((x) => x !== null)
      .sort((a, b) => ORDEM[a.forca] - ORDEM[b.forca] || b.pistas.length - a.pistas.length)[0] ?? null

  // ── Mesmo responsável em dois cadastros ─────────────────────────────────────
  interface Par { i: number; j: number; forca: Forca; pistas: string[]; alertas: string[] }
  const pares: Par[] = []
  for (let i = 0; i < comAlunos.length; i++) {
    for (let j = i + 1; j < comAlunos.length; j++) {
      const [a, b]   = [comAlunos[i], comAlunos[j]]
      const [na, nb] = [palavrasDoNome(a.nome), palavrasDoNome(b.nome)]
      const [fa, fb] = [chaveTelefone(a.telefone), chaveTelefone(b.telefone)]
      const mesmoFone  = fa !== null && fa === fb
      const mesmoNome  = na.length >= 2 && na.join(" ") === nb.join(" ")
      const mesmo1o    = Boolean(na[0]) && na[0] === nb[0]
      const alunos     = melhor(a.alunos.flatMap((x) => b.alunos.map((y) => irmaos(x, y))))
      const parecido   = mesmo1o && !mesmoNome && (familia(na.slice(1), nb.slice(1)) !== null || alunos !== null)
      if (!mesmoFone && !mesmoNome && !alunos) continue

      const pistas = [
        ...(mesmoFone ? ["mesmo telefone"] : []),
        ...(mesmoNome ? ["mesmo nome"] : parecido ? ["nome parecido"] : []),
        ...(alunos?.pistas ?? []).map((p) => `alunos: ${p}`),
      ]
      // Para ser a MESMA pessoa, o nome também tem que combinar: alunos irmãos
      // com nomes diferentes costumam ser a mãe em um cadastro e o pai no outro.
      const nomeOk = mesmoNome || parecido
      const forca: Forca =
        mesmoFone && (nomeOk || mesmo1o)                      ? "forte"
      : nomeOk && alunos?.forca === "forte"                   ? "forte"
      : mesmoFone || (nomeOk && alunos?.forca === "media")
        || alunos?.forca === "forte"                          ? "media"
      : (mesmoNome && alunos !== null)                        ? "media"
      :                                                         "fraca"
      pares.push({
        i, j, forca, pistas,
        alertas: [
          ...(mesmo1o ? [] : ["os nomes são de pessoas diferentes: podem ser a mãe e o pai"]),
          ...(fa && fb && !mesmoFone ? ["os telefones são diferentes"] : []),
        ],
      })
    }
  }

  // Só os pares fortes se encadeiam (A = B = C); os outros ficam de dois em dois,
  // para uma pista mais fraca nunca puxar uma terceira família para o grupo.
  const pai  = comAlunos.map((_, i) => i)
  const raiz = (i: number): number => (pai[i] === i ? i : (pai[i] = raiz(pai[i])))
  for (const p of pares) if (p.forca === "forte") pai[raiz(p.j)] = raiz(p.i)
  const fortes = new Map<number, GrupoRepetido>()
  for (const p of pares) {
    if (p.forca !== "forte") continue
    const g = fortes.get(raiz(p.i)) ?? { responsaveis: [], forca: "forte" as const, pistas: [], alertas: [] }
    for (const r of [comAlunos[p.i], comAlunos[p.j]]) if (!g.responsaveis.includes(r)) g.responsaveis.push(r)
    g.pistas  = [...new Set([...g.pistas, ...p.pistas])]
    g.alertas = [...new Set([...g.alertas, ...p.alertas])]
    fortes.set(raiz(p.i), g)
  }
  const demais = pares
    .filter((p) => p.forca !== "forte" && raiz(p.i) !== raiz(p.j))
    .map((p): GrupoRepetido => ({
      responsaveis: [comAlunos[p.i], comAlunos[p.j]], forca: p.forca, pistas: p.pistas, alertas: p.alertas,
    }))

  // ── Aluno sem responsável que parece irmão de alguém ────────────────────────
  const orfaos = semResponsavel.map((aluno): AlunoSemResponsavel => {
    const fone  = chaveTelefone(aluno.telefone)
    const email = chaveEmail(aluno.email)
    const sugestoes = comAlunos.flatMap((r): Sugestao[] => {
      const certas = [
        ...(fone && fone === chaveTelefone(r.telefone) ? ["o telefone do aluno é o deste responsável"] : []),
        ...(email && email === chaveEmail(r.email) ? ["o e-mail do aluno é o deste responsável"] : []),
      ]
      const irmao = melhor(r.alunos.map((x) => irmaos(aluno, x)))
      // O sobrenome do responsável só conta junto com um irmão possível
      const doResp = irmao && familia(sobrenomes(aluno.nome), sobrenomes(r.nome))
      if (certas.length === 0 && !irmao) return []
      return [{
        responsavel: r,
        forca:       certas.length > 0 ? "forte" : irmao!.forca,
        pistas:      [...certas, ...(irmao?.pistas ?? []), ...(doResp ? [`o responsável também é ${legivel(doResp)}`] : [])],
      }]
    })
    return {
      aluno,
      sugestoes: sugestoes
        .sort((a, b) => ORDEM[a.forca] - ORDEM[b.forca] || b.pistas.length - a.pistas.length)
        .slice(0, 4),
    }
  })

  return {
    repetidos:      [...fortes.values(), ...demais.sort((a, b) => ORDEM[a.forca] - ORDEM[b.forca])],
    semResponsavel: orfaos,
  }
}
