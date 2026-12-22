import { PartyPopper } from "lucide-react"
import { diaMes, feriadoDe, feriadosEm, rotuloFeriado } from "@/lib/feriados"
import { cn } from "@/lib/utils"

/** Selo do feriado para cabeçalhos da agenda e cards. Não aparece em dia comum. */
export function SeloFeriado({ dia, className }: { dia: string; className?: string }) {
  const f = feriadoDe(dia)
  if (!f) return null
  return (
    <span
      title={rotuloFeriado(f)}
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-tight",
        f.tipo === "facultativo"
          ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
          : "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
        className,
      )}
    >
      <PartyPopper className="h-3 w-3 shrink-0" />
      <span className="truncate">{f.nome}</span>
    </span>
  )
}

/** Aviso embaixo do campo de data: um dia só, ou todos os da série. */
export function NotaFeriado({ dias, className }: { dias: string | string[]; className?: string }) {
  const caem = feriadosEm([dias].flat())
  if (caem.length === 0) return null
  return (
    <p className={cn("mt-1 flex items-start gap-1 text-[11px] font-medium text-rose-700 dark:text-rose-300", className)}>
      <PartyPopper className="mt-px h-3 w-3 shrink-0" />
      <span>
        {caem.length === 1 && !Array.isArray(dias)
          ? rotuloFeriado(caem[0].feriado)
          : `Cai em feriado: ${caem.map((c) => `${diaMes(c.dia)} ${c.feriado.nome}`).join(", ")}`}
      </span>
    </p>
  )
}
