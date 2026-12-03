"use client"

import { useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { CheckCircle2, Loader2, Undo2 } from "lucide-react"
import { desfazerViradaAction } from "@/lib/actions/ano-letivo"
import { mensagemDeErro } from "@/lib/error-message"

export function ViradaFeita({ deAno, feitaEm, porQuem, avancaram, formados, repetiram, podeDesfazer }: {
  deAno: number; feitaEm: string; porQuem: string | null
  avancaram: number; formados: number; repetiram: number; podeDesfazer: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()

  function desfazer() {
    if (pending) return
    if (!window.confirm(
      `Desfazer a virada de ${deAno} para ${deAno + 1}?\n\n` +
      `Cada aluno volta para a série que tinha em ${deAno}, e quem foi para Formados volta para os ativos. ` +
      `Se alguém mudou a série de um aluno depois da virada, essa mudança também é desfeita.`
    )) return
    start(async () => {
      try {
        const r = await desfazerViradaAction(deAno)
        toast.success(`Virada desfeita: ${r.alunos} alunos voltaram para a série de ${deAno}.`)
        router.refresh()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Não foi possível desfazer"))
      }
    })
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="rounded-xl border bg-card p-5 space-y-3">
        <div className="flex items-center gap-2 font-medium">
          <CheckCircle2 className="w-5 h-5 text-green-600" />
          Virada de {deAno} para {deAno + 1} feita
        </div>
        <p className="text-sm text-muted-foreground">
          Em {format(new Date(feitaEm), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}{porQuem && `, por ${porQuem}`}.
        </p>
        <ul className="text-sm space-y-1">
          <li><strong>{avancaram}</strong> aluno{avancaram !== 1 ? "s avançaram" : " avançou"} de série</li>
          <li><strong>{formados}</strong> {formados !== 1 ? "saíram do 3º EM e foram" : "saiu do 3º EM e foi"} para <Link href="/admin/alunos?status=formados" className="text-primary hover:underline">Formados</Link></li>
          <li><strong>{repetiram}</strong> {repetiram !== 1 ? "repetiram e ficaram" : "repetiu e ficou"} na mesma série</li>
        </ul>
        <p className="text-sm">
          Quem saiu do 9º ano está em <Link href="/colaborador/alunos/campanhas?voltar=%2Fadmin%2Falunos" className="text-primary hover:underline">Listas para campanhas</Link>.
        </p>
      </div>

      {podeDesfazer && (
        <button
          type="button"
          onClick={desfazer}
          disabled={pending}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-destructive disabled:opacity-50"
        >
          {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />}
          Desfazer a virada
        </button>
      )}
    </div>
  )
}
