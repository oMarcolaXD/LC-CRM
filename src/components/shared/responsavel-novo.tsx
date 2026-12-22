"use client"

import { useEffect, useRef, useState } from "react"
import { AlertTriangle, CheckCircle2, Link2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { buscarResponsavelAction } from "@/lib/actions/responsaveis"
import type { ResponsavelExistente } from "@/lib/responsavel-existente"

/**
 * Envolve os campos de "novo responsável" de um formulário. Enquanto a pessoa
 * digita, procura quem já existe e oferece vincular. Com telefone ou e-mail
 * igual, o formulário não envia até vincular. Ao vincular, os campos são
 * desligados (não vão no envio) e vai `vincularGuardianId` no lugar.
 */
export function ResponsavelNovo({ campos, children }: {
  /** Atributo `name` de cada campo dentro do formulário. */
  campos:   { nome: string; telefone: string; email: string }
  children: React.ReactNode
}) {
  const caixa = useRef<HTMLDivElement>(null)
  const trava = useRef<HTMLInputElement>(null)
  const [achados,   setAchados]   = useState<ResponsavelExistente[]>([])
  const [vinculado, setVinculado] = useState<ResponsavelExistente | null>(null)
  const { nome, telefone, email } = campos

  useEffect(() => {
    const el = caixa.current
    if (!el) return
    let timer: ReturnType<typeof setTimeout>
    let pedido = 0
    const valor = (n: string) => el.querySelector<HTMLInputElement>(`input[name="${n}"]`)?.value ?? ""
    const aoDigitar = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        const n = ++pedido
        try {
          const r = await buscarResponsavelAction({ nome: valor(nome), telefone: valor(telefone), email: valor(email) })
          if (n === pedido) setAchados(r)
        } catch { /* sem rede: o servidor confere de novo ao salvar */ }
      }, 450)
    }
    el.addEventListener("input", aoDigitar)
    return () => { clearTimeout(timer); pedido = -1; el.removeEventListener("input", aoDigitar) }
  }, [nome, telefone, email])

  const bloqueia = !vinculado && achados.some((a) => a.certo)
  useEffect(() => {
    trava.current?.setCustomValidity(bloqueia ? "Este responsável já existe. Clique em Vincular." : "")
  }, [bloqueia])

  return (
    <div ref={caixa} className="space-y-4">
      {vinculado ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-green-600/40 bg-green-600/10 px-3 py-2.5 text-sm">
          <input type="hidden" name="vincularGuardianId" value={vinculado.id} />
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" /> Vai vincular a {vinculado.nome}</p>
            <p className="text-xs text-muted-foreground">{vinculado.telefone || "sem telefone"} · {vinculado.email || "sem e-mail"}</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setVinculado(null)}>Desfazer</Button>
        </div>
      ) : null}

      <fieldset disabled={vinculado !== null} hidden={vinculado !== null} className="space-y-4">
        {children}
      </fieldset>

      {!vinculado && achados.length > 0 && (
        <div className={`relative space-y-2 rounded-lg border px-3 py-2.5 ${
          bloqueia ? "border-rose-500/50 bg-rose-500/10" : "border-amber-500/50 bg-amber-500/10"
        }`}>
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {bloqueia ? "Este responsável já existe" : "Pode ser alguém que já existe"}
          </p>
          {achados.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background/60 px-2.5 py-2">
              <div className="min-w-0 text-xs text-muted-foreground">
                <p className="text-sm font-semibold text-foreground">{a.nome} <span className="text-xs font-medium">· {a.motivo}</span></p>
                <p>{a.telefone || "sem telefone"} · {a.email || "sem e-mail"}</p>
                {a.alunos.length > 0 && <p>Responsável por: {a.alunos.join(", ")}</p>}
              </div>
              <Button type="button" size="sm" onClick={() => setVinculado(a)}><Link2 className="mr-1.5 h-4 w-4" /> Vincular</Button>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            {bloqueia
              ? "Para continuar, clique em Vincular. Se for mesmo outra pessoa, corrija o telefone ou o e-mail."
              : "Só o nome bate. Se for a mesma pessoa, clique em Vincular; se não for, pode continuar."}
          </p>
        </div>
      )}
      {/* Segura o envio e mostra o aviso do navegador ao lado da caixa acima */}
      <input ref={trava} tabIndex={-1} aria-hidden className="block h-px w-px opacity-0" onChange={() => {}} value="" />
    </div>
  )
}
