"use client"

import { ETEC_TURMAS, anoEtecPadrao } from "@/lib/constants/student-tags"

/** Turma e ano do aluno ETEC — mostrar só quando a série escolhida é "ETEC". */
export function EtecTurmaField({ value, onChange, ano, onAnoChange }: {
  value:       string
  onChange:    (v: string) => void
  ano:         number
  onAnoChange: (ano: number) => void
}) {
  const atual = anoEtecPadrao()
  const anos  = [...new Set([atual - 1, atual, atual + 1, ano])].sort()
  return (
    <fieldset className="rounded-lg border border-border px-4 pb-3 pt-1">
      <legend className="px-1 text-xs font-medium">Qual turma ele escolheu?</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {[...ETEC_TURMAS, { id: "", turma: "", label: "Ainda não definido" }].map(t => (
          <label key={t.id} className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="radio"
              name="etecTurma"
              value={t.id}
              checked={value === t.id}
              onChange={() => onChange(t.id)}
              className="h-4 w-4 accent-primary"
            />
            {t.turma ? `${t.turma} (${t.label.toLowerCase()})` : t.label}
          </label>
        ))}
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm">
        Ano do cursinho
        <select
          name="etecAno"
          value={ano}
          onChange={e => onAnoChange(Number(e.target.value))}
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        >
          {anos.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
      </label>
    </fieldset>
  )
}
