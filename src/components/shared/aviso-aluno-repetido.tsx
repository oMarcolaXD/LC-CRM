"use client"

import { useEffect, useRef, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { buscarAlunoExistenteAction } from "@/lib/actions/responsaveis"
import type { AlunoExistente } from "@/lib/aluno-existente"

/**
 * Dentro do formulário de aluno novo: procura quem já existe com esse nome.
 * Mesmo nome e mesmo contato: o envio fica travado. Só o nome: pergunta, e
 * para continuar é preciso marcar que é outra pessoa.
 */
export function AvisoAlunoRepetido() {
  const caixa = useRef<HTMLDivElement>(null)
  const trava = useRef<HTMLInputElement>(null)
  const [achados, setAchados] = useState<AlunoExistente[]>([])

  useEffect(() => {
    const form = caixa.current?.closest("form")
    if (!form) return
    let timer: ReturnType<typeof setTimeout>
    let pedido = 0
    let ultimo = ""
    const conferir = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        const fd = new FormData(form)
        const v = (n: string) => String(fd.get(n) ?? "")
        const dados = {
          nome:       v("name"),
          guardianId: v("vincularGuardianId") || v("guardianId"),
          telefones:  [v("guardianPhone"), v("newGuardian_phone"), v("phone")],
          emails:     [v("guardianEmail"), v("newGuardian_email")],
        }
        const chave = JSON.stringify(dados)
        if (chave === ultimo) return
        ultimo = chave
        const n = ++pedido
        try {
          const r = await buscarAlunoExistenteAction(dados)
          if (n === pedido) setAchados(r)
        } catch { ultimo = "" /* sem rede: o servidor confere de novo ao salvar */ }
      }, 450)
    }
    // O clique cobre "Vincular" e a escolha de um responsável, que não disparam input
    form.addEventListener("input", conferir)
    form.addEventListener("click", conferir)
    return () => {
      clearTimeout(timer); pedido = -1
      form.removeEventListener("input", conferir); form.removeEventListener("click", conferir)
    }
  }, [])

  const certo = achados.some((a) => a.certo)
  useEffect(() => {
    trava.current?.setCustomValidity(certo ? "Este aluno já existe. Abra a ficha dele em vez de criar outra." : "")
  }, [certo])

  return (
    <div ref={caixa}>
      {achados.length > 0 && (
        <div className={`mt-2 space-y-1.5 rounded-lg border px-3 py-2.5 text-xs ${
          certo ? "border-rose-500/50 bg-rose-500/10" : "border-amber-500/50 bg-amber-500/10"
        }`}>
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {certo ? "Este aluno já existe" : "Já existe aluno com este nome. É a mesma pessoa?"}
          </p>
          {achados.map((a) => (
            <p key={a.id}>
              <a href={`/colaborador/alunos/${a.id}`} target="_blank" rel="noreferrer" className="font-semibold underline">{a.nome}</a>
              <span className="text-muted-foreground"> · R.A. {a.ra} · {a.serie}{a.exAluno ? " · ex-aluno" : ""} · {a.responsavel ? `responsável: ${a.responsavel}` : "sem responsável"}</span>
            </p>
          ))}
          {certo ? (
            <p className="text-muted-foreground">O nome e o contato do responsável são os mesmos. Clique no nome para abrir a ficha dele.</p>
          ) : (
            <label key={achados.map((a) => a.id).join()} className="flex cursor-pointer items-center gap-2 pt-0.5 font-medium">
              <input type="checkbox" name="outroAluno" required className="h-4 w-4 accent-primary" />
              Não, é outra pessoa com o mesmo nome
            </label>
          )}
        </div>
      )}
      <input ref={trava} tabIndex={-1} aria-hidden className="block h-px w-px opacity-0" onChange={() => {}} value="" />
    </div>
  )
}
