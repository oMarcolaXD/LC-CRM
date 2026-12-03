"use client"

import { useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Copy, Download, MessageCircle, Users } from "lucide-react"
import { linkWhatsapp, telefoneWhatsapp } from "@/lib/whatsapp-link"

export interface PessoaCampanha {
  id:          string
  nome:        string
  ra:          string
  serie:       string
  responsavel: string | null
  telefone:    string | null
  situacao:    "Ativo" | "Formado" | "Ex-aluno"
}

export interface ListaCampanha {
  id:        string
  titulo:    string
  descricao: string
  pessoas:   PessoaCampanha[]
}

const COR_SITUACAO: Record<PessoaCampanha["situacao"], string> = {
  "Ativo":    "bg-green-100 text-green-700",
  "Formado":  "bg-amber-100 text-amber-800",
  "Ex-aluno": "bg-gray-100 text-gray-600",
}

function baixarCsv(lista: ListaCampanha) {
  const linhas = [
    ["Aluno", "R.A.", "Série", "Situação", "Responsável", "Telefone"],
    ...lista.pessoas.map((p) => [p.nome, p.ra, p.serie, p.situacao, p.responsavel ?? "", p.telefone ?? ""]),
  ]
  // ";" e BOM: abre certinho no Excel em português
  const csv = "﻿" + linhas.map((l) => l.map((c) => `"${c.replace(/"/g, '""')}"`).join(";")).join("\r\n")
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = `${lista.titulo}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

async function copiarTelefones(lista: ListaCampanha) {
  // Um telefone por linha, sem repetir (irmãos com o mesmo responsável)
  const tels = [...new Set(lista.pessoas.map((p) => telefoneWhatsapp(p.telefone)).filter(Boolean))]
  if (tels.length === 0) { toast.error("Ninguém desta lista tem telefone cadastrado."); return }
  await navigator.clipboard.writeText(tels.join("\n"))
  toast.success(`${tels.length} telefone${tels.length !== 1 ? "s" : ""} copiado${tels.length !== 1 ? "s" : ""}.`)
}

export function CampanhasListas({ listas }: { listas: ListaCampanha[] }) {
  const [aberta, setAberta] = useState(listas[0]?.id ?? "")
  const lista = listas.find((l) => l.id === aberta) ?? listas[0]

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr] items-start">
      {/* Escolha da lista */}
      <div className="flex flex-col gap-2">
        {listas.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => setAberta(l.id)}
            className={`text-left rounded-lg border p-3 transition-colors ${
              l.id === lista?.id ? "border-primary bg-primary/5" : "hover:bg-muted/40"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{l.titulo}</span>
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-muted shrink-0">{l.pessoas.length}</span>
            </div>
          </button>
        ))}
      </div>

      {/* Lista escolhida */}
      {lista && (
        <div className="rounded-xl border bg-card">
          <div className="flex flex-wrap items-start justify-between gap-3 p-4 border-b">
            <div className="min-w-0">
              <h2 className="font-sub font-semibold">{lista.titulo}</h2>
              <p className="text-sm text-muted-foreground">{lista.descricao}</p>
            </div>
            <div className="flex gap-2 shrink-0">
              <button type="button" onClick={() => copiarTelefones(lista)} disabled={lista.pessoas.length === 0}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium hover:bg-muted disabled:opacity-50">
                <Copy className="w-3.5 h-3.5" /> Copiar telefones
              </button>
              <button type="button" onClick={() => baixarCsv(lista)} disabled={lista.pessoas.length === 0}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium hover:bg-muted disabled:opacity-50">
                <Download className="w-3.5 h-3.5" /> Baixar planilha
              </button>
            </div>
          </div>

          {lista.pessoas.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              <Users className="w-6 h-6 mx-auto mb-2" />
              Nenhum aluno nesta lista.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground border-b">
                    <th className="px-4 py-2 font-medium">Aluno</th>
                    <th className="px-4 py-2 font-medium">Série</th>
                    <th className="px-4 py-2 font-medium">Responsável</th>
                    <th className="px-4 py-2 font-medium">Telefone</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {lista.pessoas.map((p) => {
                    const wa = linkWhatsapp(p.telefone)
                    return (
                      <tr key={p.id} className="hover:bg-muted/30">
                        <td className="px-4 py-2">
                          <Link href={`/colaborador/alunos/${p.id}`} className="font-medium hover:underline">{p.nome}</Link>
                          {p.situacao !== "Ativo" && (
                            <span className={`ml-2 text-[11px] font-medium px-1.5 py-0.5 rounded-full ${COR_SITUACAO[p.situacao]}`}>{p.situacao}</span>
                          )}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">{p.serie}</td>
                        <td className="px-4 py-2">{p.responsavel ?? "—"}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{p.telefone ?? "—"}</td>
                        <td className="px-4 py-2 text-right">
                          {wa && (
                            <a href={wa} target="_blank" rel="noopener noreferrer" title="Abrir WhatsApp"
                               className="inline-flex w-7 h-7 items-center justify-center rounded-full text-green-700 hover:bg-green-50">
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
