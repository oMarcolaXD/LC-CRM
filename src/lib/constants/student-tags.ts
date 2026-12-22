// Aluno do cursinho ETEC presencial: `Student.grade` = "ETEC", como Vestibular e
// ENEM. O ano do cursinho e a turma ficam numa etiqueta (`Student.tags`):
// "ETEC 2027 Sábado", "ETEC 2027 Terça e quinta" ou só "ETEC 2027" sem turma.
// O ETEC online não entra no sistema: é vendido e acompanhado pela Hotmart.
export const ETEC_TAG = "ETEC"

/** Turmas presenciais, como estão no site. `dias`: 0 = domingo … 6 = sábado. */
export const ETEC_TURMAS = [
  { id: "sabado",  turma: "Turma 1", label: "Sábado",         dias: [6]    },
  { id: "ter-qui", turma: "Turma 2", label: "Terça e quinta", dias: [2, 4] },
] as const

const norm = (s: string) =>
  s.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase()

const ehEtec = (tag: string) => /^ETEC(\s|$)/.test(norm(tag))

/** Ano do cursinho sugerido: matrícula feita em novembro ou dezembro já é do ano seguinte. */
export function anoEtecPadrao(agora = new Date()): number {
  return agora.getFullYear() + (agora.getMonth() >= 10 ? 1 : 0)
}

/** Etiqueta gravada: "ETEC 2027 Sábado", ou "ETEC 2027" enquanto não há turma. */
export function tagEtec(turmaId: string, ano: number): string {
  const turma = ETEC_TURMAS.find((t) => t.id === turmaId)
  return [ETEC_TAG, ano, turma?.label].filter(Boolean).join(" ")
}

/** Lê das etiquetas a turma ("" = não definida) e o ano do cursinho do aluno. */
export function lerEtec(tags: string[] | null | undefined): { turmaId: string; ano: number | null } {
  const tag = norm((tags ?? []).find(ehEtec) ?? "")
  return {
    turmaId: ETEC_TURMAS.find((t) => tag.endsWith(` ${norm(t.label)}`))?.id ?? "",
    ano:     Number(tag.match(/\b20\d{2}\b/)?.[0]) || null,
  }
}

/** Texto do selo do aluno: "ETEC 2027 · presencial · Sábado". */
export function etiquetaEtec(tags: string[]): string {
  const { turmaId, ano } = lerEtec(tags)
  const dia = ETEC_TURMAS.find((t) => t.id === turmaId)?.label ?? "sem turma"
  return `${ETEC_TAG}${ano ? ` ${ano}` : ""} · presencial · ${dia}`
}

/** Troca a etiqueta ETEC num texto "a, b, c", preservando as demais (null = tira). */
export function trocarTagEtec(tags: string, nova: string | null): string {
  const outras = tags.split(",").map((t) => t.trim()).filter((t) => t && !ehEtec(t))
  return (nova ? [nova, ...outras] : outras).join(", ")
}

/** Etiquetas iniciais a partir da série e dos campos `etecTurma` e `etecAno` do cadastro. */
export function tagsEtecDoFormulario(fd: FormData): string[] {
  if (fd.get("grade") !== ETEC_TAG) return []
  const ano = Number(fd.get("etecAno"))
  return [tagEtec(fd.get("etecTurma")?.toString() ?? "", ano >= 2020 && ano < 2100 ? ano : anoEtecPadrao())]
}

/**
 * Aulas do cursinho na agenda. São aulões reconhecidos pelo título: na presencial
 * a turma toda recebe confirmação; na online (`turmaId` null), só o professor.
 */
export const ETEC_AULAS = [
  ...ETEC_TURMAS.map((t) => ({ turmaId: t.id as string | null, titulo: `ETEC ${t.turma} (presencial)`, botao: `${ETEC_TAG} ${t.turma}`, dias: [...t.dias] as number[] })),
  { turmaId: null, titulo: "ETEC Online", botao: "ETEC Online", dias: [] as number[] },
]

/** A aula da agenda é do cursinho ETEC? Devolve qual, ou null. */
export function aulaEtec(l: { lessonType: string; title: string | null }) {
  if (l.lessonType !== "AULAO") return null
  return ETEC_AULAS.find((a) => l.title?.trim() === a.titulo) ?? null
}

/** Tudo o que o botão "Aula cursinho" da agenda oferece. O Provão é só online. */
export const CURSINHO_AULAS = [
  ...ETEC_AULAS,
  { turmaId: null, titulo: "Provão Paulista Online", botao: "Provão Online", dias: [] as number[] },
]

/** Aula criada pelo botão de cursinho: o título é o que a identifica, então não se edita. */
export function aulaCursinho(l: { lessonType: string; title: string | null }) {
  if (l.lessonType !== "AULAO") return null
  return CURSINHO_AULAS.find((a) => l.title?.trim() === a.titulo) ?? null
}
