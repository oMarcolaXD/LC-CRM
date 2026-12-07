"use client"

// Situação da cobrança no perfil do aluno (e no financeiro do aluno, no admin).
//
// Marcar como "Paga" exige a forma de pagamento (sem ela a taxa da maquininha
// não é calculada). Antes, cobrança sem forma simplesmente dava erro e mandava
// "editar a cobrança", botão que não existe aqui: ninguém conseguia quitar.
// Agora, se falta a forma, o seletor pergunta ali mesmo.

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, X } from "lucide-react"
import { markPaymentPaidColaboradorAction, updatePaymentStatusAction } from "@/lib/actions/colaborador"
import { PAYMENT_METHODS, temMetodo } from "@/lib/payments"
import { mensagemDeErro } from "@/lib/error-message"

type Status = "PAID" | "PENDING" | "OVERDUE"

interface Props {
  paymentId:     string
  currentStatus: Status
  /** Forma de pagamento já gravada na cobrança, se houver */
  method?:       string | null
}

export function PaymentStatusSelector({ paymentId, currentStatus, method }: Props) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [pedindoForma, setPedindoForma] = useState(false)

  function rodar(acao: () => Promise<unknown>, ok: string) {
    start(async () => {
      try {
        await acao()
        setPedindoForma(false)
        toast.success(ok)
        router.refresh()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Erro ao atualizar status do pagamento"))
      }
    })
  }

  function handleStatusChange(status: Status) {
    if (status === currentStatus) return
    if (status === "PAID") {
      if (temMetodo(method)) rodar(() => markPaymentPaidColaboradorAction(paymentId), "Pagamento registrado")
      else setPedindoForma(true)
      return
    }
    rodar(() => updatePaymentStatusAction(paymentId, status), "Status do pagamento atualizado")
  }

  if (pedindoForma) {
    return (
      <div className="flex items-center gap-1">
        <select
          autoFocus
          defaultValue=""
          disabled={pending}
          onChange={(e) => e.target.value && rodar(() => markPaymentPaidColaboradorAction(paymentId, e.target.value), "Pagamento registrado")}
          className="h-6 text-[11px] rounded-md border border-green-300 bg-background px-1.5 focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
          title="Como foi pago?"
        >
          <option value="" disabled>Pago como?</option>
          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <button
          type="button"
          disabled={pending}
          onClick={() => setPedindoForma(false)}
          title="Cancelar"
          className="inline-flex w-5 h-5 items-center justify-center rounded text-muted-foreground hover:bg-muted"
        >
          {pending ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3" />}
        </button>
      </div>
    )
  }

  // Classes de estilo para cada status
  const classes = {
    PAID:    "bg-green-100 text-green-700 border-green-300 dark:bg-green-950/30 dark:text-green-400 dark:border-green-900",
    PENDING: "bg-yellow-100 text-yellow-700 border-yellow-300 dark:bg-yellow-950/30 dark:text-yellow-400 dark:border-yellow-900",
    OVERDUE: "bg-red-100 text-red-700 border-red-300 dark:bg-red-950/30 dark:text-red-400 dark:border-red-900",
  }

  return (
    <select
      value={currentStatus}
      disabled={pending}
      onChange={e => handleStatusChange(e.target.value as Status)}
      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border cursor-pointer focus:outline-none focus:ring-2 focus:ring-ring transition-colors disabled:opacity-50 ${classes[currentStatus]}`}
    >
      <option value="PENDING" className="bg-background text-foreground text-xs font-normal">Pendente</option>
      <option value="PAID" className="bg-background text-foreground text-xs font-normal">Paga</option>
      <option value="OVERDUE" className="bg-background text-foreground text-xs font-normal">Vencida</option>
    </select>
  )
}
