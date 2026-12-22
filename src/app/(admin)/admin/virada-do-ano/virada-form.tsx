"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowRight, Loader2, ChevronDown, ChevronRight, GraduationCap, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { aplicarViradaAction } from "@/lib/actions/ano-letivo"
import { mensagemDeErro } from "@/lib/error-message"

export interface GrupoSerie {
  serie:  string
  para:   string // "FORMADO" = sai do 3º EM
  alunos: { id: string; nome: string; ra: string }[]
}

export function ViradaForm({ deAno, grupos }: { deAno: number; grupos: GrupoSerie[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [repetiram, setRepetiram] = useState<Set<string>>(new Set())
  const [abertos, setAbertos] = useState<Set<string>>(new Set())
  const [busca, setBusca] = useState("")

  // Busca por nome ou R.A. (sem acento): mostra só quem bate e abre as séries
  const norm = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
  const termo = norm(busca.trim())
  const visiveis = useMemo(() => grupos
    .map((g) => ({ ...g, alunos: termo ? g.alunos.filter((a) => norm(a.nome).includes(termo) || a.ra.includes(termo)) : g.alunos }))
    .filter((g) => g.alunos.length > 0), [grupos, termo])

  const resumo = useMemo(() => {
    let avancam = 0, formados = 0
    for (const g of grupos) {
      const ficam = g.alunos.filter((a) => repetiram.has(a.id)).length
      if (g.para === "FORMADO") formados += g.alunos.length - ficam
      else avancam += g.alunos.length - ficam
    }
    return { avancam, formados, ficam: repetiram.size }
  }, [grupos, repetiram])

  function alternar(set: Set<string>, id: string) {
    const novo = new Set(set)
    if (novo.has(id)) novo.delete(id)
    else novo.add(id)
    return novo
  }

  function aplicar() {
    if (pending) return
    const texto =
      `Fazer a virada de ${deAno} para ${deAno + 1}?\n\n` +
      `• ${resumo.avancam} aluno(s) avançam de série\n` +
      `• ${resumo.formados} saem do 3º EM e vão para Formados\n` +
      `• ${resumo.ficam} repetiram e ficam na mesma série\n\n` +
      `Dá para desfazer depois, se precisar.`
    if (!window.confirm(texto)) return
    start(async () => {
      try {
        const r = await aplicarViradaAction(deAno, [...repetiram])
        toast.success(`Virada feita: ${r.avancaram} avançaram, ${r.formados} foram para Formados.`)
        router.refresh()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Não foi possível fazer a virada"))
      }
    })
  }

  if (grupos.length === 0) {
    return <p className="text-sm text-muted-foreground">Nenhum aluno ativo do 6º EF ao 3º EM.</p>
  }

  return (
    <div className="space-y-5">
      <div className="rounded-lg border bg-muted/40 px-4 py-3 text-sm space-y-1">
        <p>Todos os alunos ativos do 6º EF ao 3º EM avançam uma série. Quem está no <strong>3º EM</strong> vai para a aba <strong>Formados</strong>, onde vocês decidem com cada família.</p>
        <p className="text-muted-foreground">Todos já vêm marcados. Algum aluno repetiu? Busque pelo nome (ou abra a série) e <strong>desmarque</strong> ele. Vestibular, ENEM, ETEC, Concurso e Superior não mudam.</p>
      </div>

      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
        <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar aluno pelo nome ou R.A." className="pl-9 h-9" />
      </div>

      <div className="rounded-xl border divide-y bg-card">
        {visiveis.length === 0 && (
          <p className="px-4 py-6 text-sm text-muted-foreground text-center">Nenhum aluno encontrado com “{busca}”.</p>
        )}
        {visiveis.map((g) => {
          const aberto = abertos.has(g.serie) || termo !== ""
          const total = grupos.find((x) => x.serie === g.serie)!.alunos
          const ficam = total.filter((a) => repetiram.has(a.id)).length
          return (
            <div key={g.serie}>
              <button
                type="button"
                onClick={() => setAbertos((s) => alternar(s, g.serie))}
                className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-muted/40"
              >
                {aberto ? <ChevronDown className="w-4 h-4 shrink-0" /> : <ChevronRight className="w-4 h-4 shrink-0" />}
                <span className="font-medium w-16">{g.serie}</span>
                <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="font-medium">
                  {g.para === "FORMADO"
                    ? <span className="inline-flex items-center gap-1"><GraduationCap className="w-4 h-4" /> Formados</span>
                    : g.para}
                </span>
                <span className="ml-auto text-sm text-muted-foreground">
                  {total.length - ficam} aluno{total.length - ficam !== 1 ? "s" : ""}
                  {ficam > 0 && <span className="text-amber-700"> · {ficam} repetiu{ficam !== 1 ? "ram" : ""}</span>}
                </span>
              </button>
              {aberto && (
                <ul className="px-4 pb-3 grid gap-1 sm:grid-cols-2">
                  {g.alunos.map((a) => (
                    <li key={a.id}>
                      <label className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/40 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!repetiram.has(a.id)}
                          onChange={() => setRepetiram((s) => alternar(s, a.id))}
                          title={repetiram.has(a.id) ? "Repetiu: fica na mesma série" : "Avança de série"}
                        />
                        <span className={`truncate ${repetiram.has(a.id) ? "text-muted-foreground line-through" : ""}`}>{a.nome}</span>
                        <span className="text-xs text-muted-foreground shrink-0">R.A. {a.ra}</span>
                        {repetiram.has(a.id) && <span className="ml-auto text-xs font-medium text-amber-700 shrink-0">Repetiu</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {resumo.avancam} {resumo.avancam !== 1 ? "avançam" : "avança"} · {resumo.formados} para Formados · {resumo.ficam} {resumo.ficam !== 1 ? "repetiram" : "repetiu"}
        </p>
        <Button onClick={aplicar} disabled={pending}>
          {pending && <Loader2 className="w-4 h-4 animate-spin" />}
          Fazer a virada {deAno} → {deAno + 1}
        </Button>
      </div>
    </div>
  )
}
