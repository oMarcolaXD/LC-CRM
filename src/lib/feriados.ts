/**
 * Feriados que a agenda mostra. São calculados, então valem para qualquer ano
 * sem ninguém cadastrar. Feriado aqui NUNCA bloqueia: a escola decide perto da
 * data se abre, então o sistema só mostra e pergunta antes de marcar.
 * (Para fechar mesmo um dia, existe Configurações → Fechamentos excepcionais.)
 */
import { addDays, format } from "date-fns"

export interface Feriado {
  nome: string
  tipo: "nacional" | "estadual" | "municipal" | "facultativo"
}

// Estaduais de SP e municipais de Sorocaba, onde fica a escola
const FIXOS: Record<string, Feriado> = {
  "01-01": { nome: "Ano Novo",                      tipo: "nacional" },
  "04-21": { nome: "Tiradentes",                    tipo: "nacional" },
  "05-01": { nome: "Dia do Trabalho",               tipo: "nacional" },
  "07-09": { nome: "Revolução Constitucionalista",  tipo: "estadual" },
  "08-15": { nome: "Aniversário de Sorocaba",       tipo: "municipal" },
  "09-07": { nome: "Independência",                 tipo: "nacional" },
  "10-12": { nome: "Nossa Senhora Aparecida",       tipo: "nacional" },
  "11-02": { nome: "Finados",                       tipo: "nacional" },
  "11-15": { nome: "Proclamação da República",      tipo: "nacional" },
  "11-20": { nome: "Consciência Negra",             tipo: "nacional" },
  "12-24": { nome: "Véspera de Natal",              tipo: "facultativo" },
  "12-25": { nome: "Natal",                         tipo: "nacional" },
  "12-31": { nome: "Véspera de Ano Novo",           tipo: "facultativo" },
}

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
function pascoa(ano: number): Date {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100
  const d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return new Date(ano, Math.floor(n / 31) - 1, (n % 31) + 1)
}

const moveisPorAno = new Map<number, Record<string, Feriado>>()

function moveis(ano: number): Record<string, Feriado> {
  const pronto = moveisPorAno.get(ano)
  if (pronto) return pronto
  const p = pascoa(ano)
  const dia = (n: number) => format(addDays(p, n), "MM-dd")
  const lista: Record<string, Feriado> = {
    [dia(-48)]: { nome: "Carnaval (segunda)", tipo: "facultativo" },
    [dia(-47)]: { nome: "Carnaval (terça)",   tipo: "facultativo" },
    [dia(-46)]: { nome: "Quarta de Cinzas",   tipo: "facultativo" },
    [dia(-2)]:  { nome: "Sexta-feira Santa",  tipo: "nacional" },
    [dia(60)]:  { nome: "Corpus Christi",     tipo: "municipal" },
  }
  moveisPorAno.set(ano, lista)
  return lista
}

/** Feriado de um dia "yyyy-MM-dd", ou null. */
export function feriadoDe(dia: string | null | undefined): Feriado | null {
  if (!dia || !/^\d{4}-\d{2}-\d{2}/.test(dia)) return null
  const mesDia = dia.slice(5, 10)
  return FIXOS[mesDia] ?? moveis(Number(dia.slice(0, 4)))[mesDia] ?? null
}

export const rotuloFeriado = (f: Feriado) =>
  f.tipo === "facultativo" ? `Ponto facultativo: ${f.nome}` : `Feriado: ${f.nome}`

/** Os dias da lista que são feriado, sem repetir, em ordem. */
export function feriadosEm(dias: string[]): { dia: string; feriado: Feriado }[] {
  return [...new Set(dias.map((d) => d.slice(0, 10)))].sort()
    .flatMap((dia) => { const feriado = feriadoDe(dia); return feriado ? [{ dia, feriado }] : [] })
}

export const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`

/**
 * Pergunta antes de marcar aula em feriado. Devolve true quando pode seguir:
 * nenhum dia é feriado, já passou (histórico) ou a pessoa confirmou.
 * Só funciona no navegador.
 */
export function confirmarFeriado(dias: string | string[]): boolean {
  const hoje   = format(new Date(), "yyyy-MM-dd")
  const caem   = feriadosEm([dias].flat()).filter(({ dia }) => dia >= hoje)
  if (caem.length === 0) return true
  if (caem.length === 1) {
    const { dia, feriado } = caem[0]
    const oque = feriado.tipo === "facultativo" ? "ponto facultativo" : "feriado"
    return window.confirm(`${diaMes(dia)} é ${oque} (${feriado.nome}).\n\nGostaria de prosseguir?`)
  }
  return window.confirm(
    `${caem.length} aulas caem em feriado:\n` +
    caem.map(({ dia, feriado }) => `• ${diaMes(dia)}: ${feriado.nome}${feriado.tipo === "facultativo" ? " (ponto facultativo)" : ""}`).join("\n") +
    `\n\nGostaria de prosseguir?`,
  )
}
