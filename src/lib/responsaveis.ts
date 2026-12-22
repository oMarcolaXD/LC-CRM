// Comparação de nomes e telefones, para reconhecer quem já está cadastrado.
const LIGACAO = new Set(["DA", "DE", "DO", "DAS", "DOS", "E"])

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
