import Link from "next/link"
import { Megaphone, UserSearch } from "lucide-react"
import type { AbaAlunos, ContagemAbas } from "@/lib/alunos-situacao"

const ABAS: { key: AbaAlunos; label: string }[] = [
  { key: "ativos",   label: "Ativos"    },
  { key: "formados", label: "Formados"  },
  { key: "inativos", label: "Ex-alunos" },
  { key: "todos",    label: "Todos"     },
]

/** Abas da lista de alunos. `base` = endereço da lista (admin ou colaborador). */
export function AlunosTabs({ base, ativa, contagens }: {
  base:      string
  ativa:     AbaAlunos | "campanhas" | "responsaveis"
  contagens: ContagemAbas
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border">
      <div className="flex items-center gap-1">
        {ABAS.map((aba) => (
          <Link
            key={aba.key}
            href={`${base}?status=${aba.key}`}
            className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${
              ativa === aba.key
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {aba.label}
            <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${
              ativa === aba.key ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
            }`}>
              {contagens[aba.key]}
            </span>
          </Link>
        ))}
      </div>
      <div className="flex flex-wrap items-center">
        <Link
          href={`/colaborador/alunos/responsaveis?voltar=${encodeURIComponent(base)}`}
          className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${
            ativa === "responsaveis"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <UserSearch className="w-4 h-4" />
          Conferir responsáveis
        </Link>
        <Link
          href={`/colaborador/alunos/campanhas?voltar=${encodeURIComponent(base)}`}
          className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${
            ativa === "campanhas"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Megaphone className="w-4 h-4" />
          Listas para campanhas
        </Link>
      </div>
    </div>
  )
}
