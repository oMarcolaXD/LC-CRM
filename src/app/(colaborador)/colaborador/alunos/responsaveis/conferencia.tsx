"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { AlertTriangle, CheckCircle2, Link2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ouFalhe } from "@/lib/action-result"
import { mensagemDeErro } from "@/lib/error-message"
import { juntarResponsaveisAction, vincularResponsavelAction } from "@/lib/actions/responsaveis"
import type { AlunoConferencia, AlunoSemResponsavel, Forca, GrupoRepetido, ResponsavelConferencia } from "@/lib/responsaveis"

function Aluno({ a }: { a: AlunoConferencia }) {
  return (
    <Link href={`/colaborador/alunos/${a.id}`} className="font-medium text-foreground hover:text-primary hover:underline">
      {a.nome}{!a.ativo && <span className="font-normal text-muted-foreground"> (ex-aluno)</span>}
    </Link>
  )
}

const SELO: Record<Forca, { texto: string; classe: string }> = {
  forte: { texto: "Muito provável",       classe: "bg-green-600/15 text-green-700 dark:text-green-400" },
  media: { texto: "Provável, confira",    classe: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  fraca: { texto: "Só o nome bate",       classe: "bg-muted text-muted-foreground" },
}

function Pistas({ forca, pistas, alertas = [] }: { forca: Forca; pistas: string[]; alertas?: string[] }) {
  return (
    <div className="space-y-1 text-xs">
      <span className={`inline-block rounded-full px-2 py-0.5 font-medium ${SELO[forca].classe}`}>{SELO[forca].texto}</span>
      <ul className="list-disc pl-4 text-muted-foreground">
        {pistas.map((p) => <li key={p}>{p}</li>)}
      </ul>
      {alertas.map((a) => (
        <p key={a} className="flex items-center gap-1 text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3 w-3 shrink-0" /> Atenção: {a}.</p>
      ))}
    </div>
  )
}

function Contato({ r }: { r: ResponsavelConferencia }) {
  return (
    <span className="text-xs text-muted-foreground">
      {r.telefone || "sem telefone"} · {r.email || "sem e-mail"}
    </span>
  )
}

function Alunos({ r }: { r: ResponsavelConferencia }) {
  return (
    <span className="block text-xs text-muted-foreground">
      Aluno{r.alunos.length > 1 ? "s" : ""}: {r.alunos.map((a, i) => <span key={a.id}>{i > 0 && ", "}<Aluno a={a} /></span>)}
    </span>
  )
}

function Grupo({ g }: { g: GrupoRepetido }) {
  const router = useRouter()
  const [manter, setManter] = useState(g.responsaveis[0].id)
  const [confirmando, setConfirmando] = useState(false)
  const [pending, start] = useTransition()
  const escolhido = g.responsaveis.find((r) => r.id === manter) ?? g.responsaveis[0]

  function juntar() {
    start(async () => {
      try {
        ouFalhe(await juntarResponsaveisAction(escolhido.id, g.responsaveis.map((r) => r.id)))
        toast.success(`Todos os alunos agora estão com ${escolhido.nome}`)
        router.refresh()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Não foi possível juntar os cadastros"))
        setConfirmando(false)
      }
    })
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <Pistas forca={g.forca} pistas={g.pistas} alertas={g.alertas} />
      <div className="space-y-2">
        {g.responsaveis.map((r) => (
          <div key={r.id} className="flex items-start gap-3 rounded-lg border border-border px-3 py-2">
            {g.forca !== "fraca" && <input
              type="radio" name={`manter-${g.responsaveis.map((x) => x.id).join("-")}`} aria-label={`Manter ${r.nome}`}
              checked={escolhido.id === r.id} onChange={() => { setManter(r.id); setConfirmando(false) }}
              className="mt-1 h-4 w-4 accent-primary"
            />}
            <div className="min-w-0">
              <p className="text-sm font-semibold">{r.nome}</p>
              <Contato r={r} />
              <Alunos r={r} />
            </div>
          </div>
        ))}
      </div>
      {g.forca === "fraca" ? null : confirmando ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Os alunos ficam com <strong>{escolhido.nome}</strong> ({escolhido.telefone || "sem telefone"}), que passa a receber as mensagens. Certo?
          </span>
          <Button size="sm" onClick={juntar} disabled={pending}>{pending ? "Juntando…" : "Sim, juntar"}</Button>
          <Button size="sm" variant="outline" onClick={() => setConfirmando(false)} disabled={pending}>Cancelar</Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setConfirmando(true)}>
          <Users className="mr-1.5 h-4 w-4" /> É a mesma pessoa: juntar
        </Button>
      )}
    </div>
  )
}

function Orfao({ o }: { o: AlunoSemResponsavel }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  function vincular(r: ResponsavelConferencia) {
    start(async () => {
      try {
        ouFalhe(await vincularResponsavelAction(o.aluno.id, r.id))
        toast.success(`${o.aluno.nome} agora está com ${r.nome}`)
        router.refresh()
      } catch (e) {
        toast.error(mensagemDeErro(e, "Não foi possível vincular"))
      }
    })
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-4">
      <p className="text-sm"><Aluno a={o.aluno} /> <span className="text-xs text-muted-foreground">R.A. {o.aluno.ra} · {o.aluno.serie}</span></p>
      {o.sugestoes.map(({ responsavel: r, forca, pistas }) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold">{r.nome}</p>
            <Contato r={r} />
            <Alunos r={r} />
            <div className="mt-1.5"><Pistas forca={forca} pistas={pistas} /></div>
          </div>
          {forca !== "fraca" && (
            <Button size="sm" variant="outline" onClick={() => vincular(r)} disabled={pending}>
              <Link2 className="mr-1.5 h-4 w-4" /> É este
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

export interface FichaRepetida {
  id: string; nome: string; ra: string; serie: string; escola: string | null
  exAluno: boolean; criadoEm: string; responsavel: string | null
  /** Tudo que existe dentro do cadastro ("3 aulas", "1 pacote"). Vazio = nada se perde ao excluir. */
  conteudo: string[]
}
export interface AlunoRepetido { fichas: FichaRepetida[]; provavel: boolean; pistas: string[] }

function ParDeAlunos({ p }: { p: AlunoRepetido }) {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <Pistas forca={p.provavel ? "forte" : "media"} pistas={p.pistas} />
      <div className="grid gap-2 sm:grid-cols-2">
        {p.fichas.map((f) => {
          const vazio = f.conteudo.length === 0
          return (
            <div key={f.id} className="space-y-0.5 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
              <Link href={`/colaborador/alunos/${f.id}`} className="text-sm font-semibold text-foreground hover:text-primary hover:underline">{f.nome}</Link>
              <p>R.A. {f.ra} · {f.serie}{f.exAluno ? " · ex-aluno" : ""}{f.escola ? ` · ${f.escola}` : ""}</p>
              <p>{f.responsavel ? `Responsável: ${f.responsavel}` : "Sem responsável"} · cadastrado em {f.criadoEm}</p>
              <p className={vazio ? "font-medium text-amber-700 dark:text-amber-400" : "font-medium text-foreground"}>
                {vazio ? "Vazio: nenhuma aula, pacote, pagamento ou anotação" : `Tem: ${f.conteudo.join(" · ")}`}
              </p>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Secao({ titulo, sub, total, vazio, children }: {
  titulo: string; sub: string; total: number; vazio: string; children: React.ReactNode
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">{titulo} <span className="text-muted-foreground">({total})</span></h2>
        <p className="text-sm text-muted-foreground">{sub}</p>
      </div>
      {total === 0
        ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-green-600" /> {vazio}</p>
        : children}
    </section>
  )
}

export function Conferencia({ alunosRepetidos, repetidos, semResponsavel }: {
  alunosRepetidos: AlunoRepetido[]
  repetidos:      GrupoRepetido[]
  semResponsavel: AlunoSemResponsavel[]
}) {
  const provaveis   = repetidos.filter((g) => g.forca !== "fraca")
  const talvez      = repetidos.filter((g) => g.forca === "fraca")
  // Havendo pista de verdade, as que são só sobrenome saem para não confundir
  const comSugestao = semResponsavel
    .map((o) => ({ ...o, sugestoes: o.sugestoes.filter((s) => s.forca !== "fraca") }))
    .filter((o) => o.sugestoes.length > 0)
  const soSobrenome = semResponsavel.filter((o) => o.sugestoes.length > 0 && o.sugestoes.every((s) => s.forca === "fraca"))
  const semSugestao = semResponsavel.filter((o) => o.sugestoes.length === 0)
  const chave = (g: GrupoRepetido) => g.responsaveis.map((r) => r.id).join("-")

  return (
    <div className="space-y-8">
      <Secao
        titulo="Aluno cadastrado mais de uma vez" total={alunosRepetidos.length}
        sub="Compare os dois. Só um cadastro “Vazio” pode ser excluído sem perder nada; excluir um que tem aulas apaga as aulas junto."
        vazio="Nenhum aluno repetido."
      >
        <div className="space-y-3">{alunosRepetidos.map((p) => <ParDeAlunos key={p.fichas.map((f) => f.id).join("-")} p={p} />)}</div>
      </Secao>

      <Secao
        titulo="Aluno sem responsável, com possível irmão" total={comSugestao.length}
        sub="Além do sobrenome, bate mais alguma coisa: contato, ficha, aulas, escola ou data de cadastro. Confira antes de clicar."
        vazio="Nenhum aluno nesta situação."
      >
        <div className="space-y-3">{comSugestao.map((o) => <Orfao key={o.aluno.id} o={o} />)}</div>
      </Secao>

      <Secao
        titulo="Responsável cadastrado mais de uma vez" total={provaveis.length}
        sub="Marque o cadastro que está certo e junte. Nada é apagado: o outro cadastro só fica sem alunos."
        vazio="Nenhum responsável repetido."
      >
        <div className="space-y-3">{provaveis.map((g) => <Grupo key={chave(g)} g={g} />)}</div>
      </Secao>

      {soSobrenome.length + talvez.length > 0 && (
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
            Só o nome ou o sobrenome bate ({soSobrenome.length + talvez.length}): provavelmente são famílias diferentes
          </summary>
          <p className="pt-2 text-sm text-muted-foreground">
            Não dá para juntar por aqui. Se você souber que são irmãos, anote na ficha de um deles, por exemplo “irmão da Júlia Moura”, e ele passa para a lista de cima.
          </p>
          <div className="space-y-3">
            {soSobrenome.map((o) => <Orfao key={o.aluno.id} o={o} />)}
            {talvez.map((g) => <Grupo key={chave(g)} g={g} />)}
          </div>
        </details>
      )}

      {semSugestao.length > 0 && (
        <Secao
          titulo="Sem responsável e sem sugestão" total={semSugestao.length}
          sub="Não achamos ninguém parecido. Pode ser um aluno adulto ou um cadastro incompleto."
          vazio=""
        >
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {semSugestao.map((o) => (
              <li key={o.aluno.id}><Aluno a={o.aluno} /> <span className="text-xs text-muted-foreground">· {o.aluno.serie}</span></li>
            ))}
          </ul>
        </Secao>
      )}
    </div>
  )
}
