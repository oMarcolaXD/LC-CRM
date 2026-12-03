"use client"

import { useTransition, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { MessageCircle, RotateCcw, BookOpen, UserX, Loader2, GraduationCap } from "lucide-react"
import { decidirFormadoAction, type DecisaoFormado } from "@/lib/actions/ano-letivo"
import { linkWhatsapp } from "@/lib/whatsapp-link"
import { mensagemDeErro } from "@/lib/error-message"

export interface FormadoRow {
  id:           string
  nome:         string
  ra:           string
  responsavel:  string | null
  telefone:     string | null
  formadoEm:    string | null // ISO
}

const DECISOES: { valor: DecisaoFormado; label: string; icon: React.ElementType; confirma: (n: string) => string; ok: (n: string) => string }[] = [
  { valor: "REPETIU",  label: "Repetiu",            icon: RotateCcw,
    confirma: (n) => `${n} repetiu o 3º ano? Volta para os ativos, no 3º EM.`,
    ok:       (n) => `${n} voltou para os ativos, no 3º EM.` },
  { valor: "CONTINUA", label: "Continua estudando", icon: BookOpen,
    confirma: (n) => `${n} vai continuar com a gente (vestibular, ENEM)? Volta para os ativos como Vestibular.`,
    ok:       (n) => `${n} voltou para os ativos como Vestibular.` },
  { valor: "ENCERRAR", label: "Encerrar",           icon: UserX,
    confirma: (n) => `Encerrar ${n}? Vai para Ex-alunos (dá para reativar depois pela ficha).`,
    ok:       (n) => `${n} foi para Ex-alunos.` },
]

function mensagem(nome: string, responsavel: string | null) {
  const primeiro = nome.split(" ")[0]
  const saudacao = responsavel ? `Olá, ${responsavel.split(" ")[0]}!` : "Olá!"
  return `${saudacao} Aqui é do Espaço Lição de Casa. Parabéns pela conclusão do Ensino Médio do(a) ${primeiro}! Queríamos saber como ficaram os planos para este ano: vestibular, ENEM, faculdade? Se precisar de apoio, estamos aqui.`
}

export function FormadosLista({ formados, detailBasePath }: { formados: FormadoRow[]; detailBasePath: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [emAndamento, setEmAndamento] = useState<string | null>(null)

  function decidir(f: FormadoRow, d: (typeof DECISOES)[number]) {
    if (pending || !window.confirm(d.confirma(f.nome))) return
    setEmAndamento(f.id)
    start(async () => {
      try {
        await decidirFormadoAction(f.id, d.valor)
        toast.success(d.ok(f.nome))
        router.refresh()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Não foi possível salvar"))
      } finally {
        setEmAndamento(null)
      }
    })
  }

  if (formados.length === 0) {
    return (
      <div className="rounded-xl border border-dashed py-14 text-center space-y-2">
        <GraduationCap className="w-8 h-8 mx-auto text-muted-foreground" />
        <p className="text-sm font-medium">Nenhum aluno em Formados</p>
        <p className="text-xs text-muted-foreground max-w-md mx-auto">
          Na virada do ano letivo, quem estava no 3º EM vem para cá. Aqui vocês decidem com cada família: repetiu, continua estudando ou encerra.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Terminaram o 3º EM. Converse com a família e escolha o que fazer com cada um. Enquanto estiverem aqui, não aparecem na lista de ativos.
      </p>
      <div className="rounded-xl border divide-y bg-card">
        {formados.map((f) => {
          const wa = linkWhatsapp(f.telefone, mensagem(f.nome, f.responsavel))
          const salvando = emAndamento === f.id
          return (
            <div key={f.id} className="flex flex-col lg:flex-row lg:items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <Link href={`${detailBasePath}/${f.id}`} className="font-medium hover:underline">{f.nome}</Link>
                <p className="text-xs text-muted-foreground">
                  R.A. {f.ra}
                  {f.responsavel && ` · Resp.: ${f.responsavel}`}
                  {f.telefone && ` · ${f.telefone}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {wa ? (
                  <a href={wa} target="_blank" rel="noopener noreferrer"
                     className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium bg-green-600 text-white hover:bg-green-700">
                    <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">Sem telefone</span>
                )}
                {DECISOES.map((d) => (
                  <button key={d.valor} type="button" disabled={pending} onClick={() => decidir(f, d)}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium border hover:bg-muted disabled:opacity-50">
                    {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <d.icon className="w-3.5 h-3.5" />}
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
