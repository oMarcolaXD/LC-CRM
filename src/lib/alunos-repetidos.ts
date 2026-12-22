/**
 * O mesmo aluno cadastrado duas vezes (muito comum na época em que as fichas de
 * papel foram digitadas uma a uma). Só aponta; quem decide é a equipe.
 */
import { chaveTelefone, palavrasDoNome, temAdesivo } from "@/lib/responsaveis"

export interface AlunoParaComparar {
  id:           string
  nome:         string
  guardianId:   string | null
  foneContato:  string | null
}

/** Quantas letras é preciso trocar, pôr ou tirar para um texto virar o outro (até 2; 3 = "mais que isso"). */
function diferenca(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  let linha = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const nova = [i]
    for (let j = 1; j <= b.length; j++) {
      nova[j] = Math.min(linha[j] + 1, nova[j - 1] + 1, linha[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    linha = nova
  }
  return Math.min(linha[b.length], 3)
}

/** Grafias do mesmo som: Sophia/Sofia, Thais/Tais, Yasmin/Iasmin, Anna/Ana. */
const som = (p: string) => p.replace(/PH/g, "F").replace(/TH/g, "T").replace(/Y/g, "I").replace(/(.)\1/g, "$1")

export type NomeIgual = "igual" | "abreviado" | "digitacao"

/**
 * "Ana Clara Souza" e "Ana Luiza Souza" são irmãs, não a mesma pessoa: primeiro
 * e último nome iguais não bastam. Vale nome igual, um nome contido no outro
 * (faltou um sobrenome) ou diferença de até 2 letras.
 */
export function mesmoAluno(a: string, b: string): NomeIgual | null {
  const [x, y] = [palavrasDoNome(a), palavrasDoNome(b)]
  if (x.length < 2 || y.length < 2) return null
  const [tx, ty] = [x.join(" "), y.join(" ")]
  if (tx === ty) return "igual"
  const [menor, maior] = x.length <= y.length ? [x, y] : [y, x]
  if (menor[0] === maior[0] && menor.length < maior.length && menor.every((p) => maior.includes(p))) return "abreviado"
  if (tx.length < 10 || x.length !== y.length) return null
  const [sx, sy] = [x.map(som), y.map(som)]
  // Primeiro nome com mais de 1 letra diferente é outra pessoa (irmãs Mayumi e Sayuri)
  return diferenca(sx[0], sy[0]) <= 1 && diferenca(sx.join(" "), sy.join(" ")) <= 2 ? "digitacao" : null
}

/** `b` é null quando o nome diz que é duplicado mas o outro cadastro não foi achado. */
export interface ParRepetido { a: string; b: string | null; provavel: boolean; pistas: string[] }

export function acharAlunosRepetidos(alunos: AlunoParaComparar[]): ParRepetido[] {
  const pares: ParRepetido[] = []
  for (let i = 0; i < alunos.length; i++) {
    for (let j = i + 1; j < alunos.length; j++) {
      const [a, b] = [alunos[i], alunos[j]]
      const nome = mesmoAluno(a.nome, b.nome)
      if (!nome) continue
      const mesmoResp = a.guardianId !== null && a.guardianId === b.guardianId
      const fone      = chaveTelefone(a.foneContato)
      const mesmoFone = fone !== null && fone === chaveTelefone(b.foneContato)
      const contato   = mesmoResp || mesmoFone
      const completo  = nome === "igual" && palavrasDoNome(a.nome).length >= 3
      const marcado   = temAdesivo(a.nome) || temAdesivo(b.nome)
      // Nome comprido com o mesmo primeiro nome: só um sobrenome foi digitado diferente
      const longo     = nome === "digitacao" && palavrasDoNome(a.nome).length >= 4 && palavrasDoNome(a.nome)[0] === palavrasDoNome(b.nome)[0]
      // Nome parecido sem mais nada em comum são pessoas diferentes
      if (!contato && !marcado && !longo && nome !== "igual") continue
      pares.push({
        a: a.id, b: b.id,
        // Gêmeos podem ter nomes a uma letra de distância (Luiz e Luiza)
        provavel: (contato && nome !== "digitacao") || completo || (marcado && nome === "igual"),
        pistas: [
          nome === "igual" ? "nome igual" : nome === "abreviado" ? "mesmo nome, com um sobrenome a menos" : "nome quase igual (até 2 letras de diferença)",
          ...(mesmoResp ? ["mesmo responsável"] : mesmoFone ? ["responsáveis com o mesmo telefone"] : []),
          ...(marcado ? ["o nome já está marcado como duplicado"] : []),
        ],
      })
    }
  }
  const comPar = new Set(pares.flatMap((p) => [p.a, p.b]))
  for (const a of alunos) {
    if (temAdesivo(a.nome) && !comPar.has(a.id)) {
      pares.push({ a: a.id, b: null, provavel: false, pistas: ["o nome está marcado como duplicado, mas não achei o outro cadastro"] })
    }
  }
  return pares.sort((x, y) => Number(y.provavel) - Number(x.provavel))
}
