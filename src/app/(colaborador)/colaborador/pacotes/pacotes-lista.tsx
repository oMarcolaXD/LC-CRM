"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Copy, Download, MessageCircle, Package, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { linkWhatsapp, telefoneWhatsapp } from "@/lib/whatsapp-link"
import { EditPackageDialog } from "../alunos/[id]/_components/edit-package-dialog"

export interface LinhaPacote {
  id:          string
  studentId:   string
  aluno:       string
  ra:          string
  serie:       string
  exAluno:     boolean
  formado:     boolean
  responsavel: string | null
  telefone:    string | null
  total:       number
  restantes:   number
  precoAula:   number
  status:      "ACTIVE" | "EXHAUSTED" | "EXPIRED"
  compradoEm:  string        // yyyy-MM-dd
  venceEm:     string | null
  ultimaAula:  string | null
}

type Filtro = "restantes" | "ativos" | "todos"

const FILTROS: { id: Filtro; label: string }[] = [
  { id: "restantes", label: "Com aulas restantes" },
  { id: "ativos",    label: "Pacotes ativos" },
  { id: "todos",     label: "Todos" },
]

const STATUS: Record<LinhaPacote["status"], { label: string; cls: string }> = {
  ACTIVE:    { label: "Ativo",    cls: "bg-green-100 text-green-700" },
  EXPIRED:   { label: "Expirado", cls: "bg-yellow-100 text-yellow-800" },
  EXHAUSTED: { label: "Esgotado", cls: "bg-slate-100 text-slate-600" },
}

const norm = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
const aulas = (n: number) => (n % 1 === 0 ? String(n) : n.toFixed(1).replace(".", ","))
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const data = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—")

function baixarCsv(linhas: LinhaPacote[]) {
  const tabela = [
    ["Aluno", "R.A.", "Série", "Responsável", "Telefone", "Total", "Usadas", "Restantes", "Valor/aula", "Valor restante", "Situação do pacote", "Comprado em", "Vence em", "Última aula"],
    ...linhas.map((l) => [
      l.aluno, l.ra, l.serie, l.responsavel ?? "", l.telefone ?? "",
      aulas(l.total), aulas(l.total - l.restantes), aulas(l.restantes),
      l.precoAula.toFixed(2).replace(".", ","), (l.restantes * l.precoAula).toFixed(2).replace(".", ","),
      STATUS[l.status].label, data(l.compradoEm), data(l.venceEm), data(l.ultimaAula),
    ]),
  ]
  // ";" e BOM: abre certinho no Excel em português
  const csv = "﻿" + tabela.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n")
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = "pacotes.csv"
  a.click()
  URL.revokeObjectURL(url)
}

export function PacotesLista({ linhas }: { linhas: LinhaPacote[] }) {
  const [filtro, setFiltro] = useState<Filtro>("restantes")
  const [busca, setBusca]   = useState("")
  const [semEx, setSemEx]   = useState(true)

  const contagem = useMemo(() => ({
    restantes: linhas.filter((l) => l.restantes > 0).length,
    ativos:    linhas.filter((l) => l.status === "ACTIVE").length,
    todos:     linhas.length,
  }), [linhas])

  const visiveis = useMemo(() => {
    const termo = norm(busca.trim())
    return linhas
      .filter((l) => filtro === "todos" || (filtro === "ativos" ? l.status === "ACTIVE" : l.restantes > 0))
      .filter((l) => !semEx || !l.exAluno)
      .filter((l) => !termo || norm(l.aluno).includes(termo) || l.ra.includes(termo) || norm(l.responsavel ?? "").includes(termo))
      .sort((a, b) => filtro === "restantes" ? b.restantes - a.restantes || a.aluno.localeCompare(b.aluno) : 0)
  }, [linhas, filtro, busca, semEx])

  const resumo = useMemo(() => ({
    alunos:    new Set(visiveis.map((l) => l.studentId)).size,
    restantes: visiveis.reduce((s, l) => s + l.restantes, 0),
    valor:     visiveis.reduce((s, l) => s + l.restantes * l.precoAula, 0),
  }), [visiveis])

  async function copiarTelefones() {
    const tels = [...new Set(visiveis.map((l) => telefoneWhatsapp(l.telefone)).filter(Boolean))]
    if (tels.length === 0) { toast.error("Ninguém desta lista tem telefone cadastrado."); return }
    await navigator.clipboard.writeText(tels.join("\n"))
    toast.success(`${tels.length} telefone${tels.length !== 1 ? "s" : ""} copiado${tels.length !== 1 ? "s" : ""}.`)
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <Resumo label="Alunos na lista" valor={String(resumo.alunos)} />
        <Resumo label="Aulas restantes" valor={aulas(Math.round(resumo.restantes * 10) / 10)} />
        <Resumo label="Valor das aulas restantes" valor={brl(resumo.valor)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border overflow-hidden text-sm">
          {FILTROS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFiltro(f.id)}
              className={`px-3 py-1.5 transition-colors ${filtro === f.id ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-muted"}`}
            >
              {f.label} <span className="text-xs opacity-70">({contagem[f.id]})</span>
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Aluno, R.A. ou responsável" className="pl-9 h-9" />
        </div>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground cursor-pointer">
          <input type="checkbox" checked={semEx} onChange={(e) => setSemEx(e.target.checked)} />
          Esconder ex-alunos
        </label>
        <div className="flex gap-2 sm:ml-auto">
          <button type="button" onClick={copiarTelefones} disabled={visiveis.length === 0}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium hover:bg-muted disabled:opacity-50">
            <Copy className="w-3.5 h-3.5" /> Copiar telefones
          </button>
          <button type="button" onClick={() => baixarCsv(visiveis)} disabled={visiveis.length === 0}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium hover:bg-muted disabled:opacity-50">
            <Download className="w-3.5 h-3.5" /> Baixar planilha
          </button>
        </div>
      </div>

      <div className="rounded-xl border bg-card">
        {visiveis.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            <Package className="w-6 h-6 mx-auto mb-2" />
            Nenhum pacote nesta lista.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b">
                  <th className="px-4 py-2 font-medium">Aluno</th>
                  <th className="px-4 py-2 font-medium">Responsável</th>
                  <th className="px-4 py-2 font-medium text-right">Restantes</th>
                  <th className="px-4 py-2 font-medium text-right">Usadas</th>
                  <th className="px-4 py-2 font-medium text-right">Valor/aula</th>
                  <th className="px-4 py-2 font-medium">Pacote</th>
                  <th className="px-4 py-2 font-medium">Última aula</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {visiveis.map((l) => {
                  const wa = linkWhatsapp(l.telefone)
                  return (
                    <tr key={l.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2 min-w-[200px]">
                        <Link href={`/colaborador/alunos/${l.studentId}`} className="font-medium hover:underline">{l.aluno}</Link>
                        <div className="text-xs text-muted-foreground">
                          {l.serie} · R.A. {l.ra}
                          {l.exAluno && <span className="ml-1.5 px-1.5 rounded-full bg-gray-100 text-gray-600">Ex-aluno</span>}
                          {l.formado && <span className="ml-1.5 px-1.5 rounded-full bg-amber-100 text-amber-800">Formado</span>}
                        </div>
                      </td>
                      <td className="px-4 py-2 min-w-[160px]">
                        <div>{l.responsavel ?? "—"}</div>
                        <div className="text-xs text-muted-foreground whitespace-nowrap">{l.telefone ?? ""}</div>
                      </td>
                      <td className={`px-4 py-2 text-right font-mono font-semibold ${l.restantes > 0 ? "" : "text-muted-foreground"}`}>
                        {aulas(l.restantes)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-muted-foreground whitespace-nowrap">
                        {aulas(l.total - l.restantes)} de {aulas(l.total)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono whitespace-nowrap">{brl(l.precoAula)}</td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full ${STATUS[l.status].cls}`}>{STATUS[l.status].label}</span>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {data(l.compradoEm)}{l.venceEm && ` · vence ${data(l.venceEm)}`}
                        </div>
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">{data(l.ultimaAula)}</td>
                      <td className="px-4 py-2">
                        <div className="flex items-center justify-end gap-1">
                          {wa && (
                            <a href={wa} target="_blank" rel="noopener noreferrer" title="Abrir WhatsApp"
                               className="inline-flex w-7 h-7 items-center justify-center rounded-full text-green-700 hover:bg-green-50">
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          )}
                          <EditPackageDialog
                            studentId={l.studentId}
                            pkg={{
                              id: l.id, totalLessons: l.total, pricePerLesson: l.precoAula,
                              remainingLessons: l.restantes, status: l.status,
                              purchaseDate: l.compradoEm, expiresAt: l.venceEm,
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function Resumo({ label, valor }: { label: string; valor: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="text-[11px] text-muted-foreground uppercase tracking-wide">{label}</p>
      <p className="text-lg font-semibold font-mono">{valor}</p>
    </div>
  )
}
