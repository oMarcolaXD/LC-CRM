"use client"

import { feriadoDe, rotuloFeriado } from "@/lib/feriados"
import { useEffect, useState } from "react"
import { Printer, Copy, FileText, Users, User, Check, MessageSquare } from "lucide-react"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import type { LessonSlot, TeacherCol } from "@/app/(colaborador)/colaborador/agenda/agenda-grid"
import { format, parseISO, isToday, isTomorrow } from "date-fns"
import { ptBR } from "date-fns/locale"
import { somaAulas, fmtAulas, labelAulas } from "@/lib/lessons"
import { buscarAlunosEtecAction, type AlunoEtec } from "@/lib/actions/etec"
import { aulaCursinho, aulaEtec } from "@/lib/constants/student-tags"
import { aulaEtecDoAluno } from "@/lib/etec"
import { aulaPorAluno, listaDeNomes, nomeDaAula } from "@/lib/lesson-slot"
import { mensagemDeErro } from "@/lib/error-message"

interface ExportAgendaDialogProps {
  open: boolean
  onClose: () => void
  dateStr: string
  teachers: TeacherCol[]
  lessons: LessonSlot[]
}

type GroupBy = "teacher" | "student" | "general"

/**
 * Uma aula na pré-visualização: horário à esquerda, texto em duas linhas que
 * quebra em vez de cortar com "…", e a modalidade à direita.
 */
function LinhaAula({ time, titulo, detalhe, modality }: {
  time: string; titulo: string; detalhe: string; modality: string
}) {
  return (
    <div className="flex items-start gap-2.5 py-1.5 text-[11px]">
      <span className="shrink-0 w-11 font-bold tabular-nums text-foreground">{time}</span>
      <div className="min-w-0 flex-1 leading-snug">
        <p className="font-medium text-foreground break-words">{titulo}</p>
        <p className="text-muted-foreground break-words">{detalhe}</p>
      </div>
      <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${modality === "ONLINE" ? "bg-blue-50 text-blue-700 border border-blue-200" : "bg-orange-50 text-orange-700 border border-orange-200"}`}>
        {modality === "ONLINE" ? "Online" : "Presencial"}
      </span>
    </div>
  )
}

/** Escapa texto livre (título de aulão etc.) antes de ir para o HTML da impressão. */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!))
}

const STATUS_LABEL: Record<string, string> = {
  SCHEDULED: "Agendada",
  CONFIRMED: "Confirmada",
  COMPLETED: "Realizada",
  CANCELLED: "Cancelada",
  MISSED:    "Faltou",
}

function calculateEndTime(startTimeStr: string, durationMinutes: number): string {
  if (!startTimeStr) return ""
  const [h, m] = startTimeStr.split(":").map(Number)
  const totalMinutes = (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m) + (durationMinutes || 60)
  const endH = Math.floor(totalMinutes / 60) % 24
  const endM = totalMinutes % 60
  return `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`
}

function getGreeting(exclamationCount: number = 2): string {
  const hour = new Date().getHours()
  const ex = "!".repeat(exclamationCount)
  if (hour < 12) return `🌞 Bom dia${ex}`
  if (hour < 18) return `🌞 Boa tarde${ex}`
  return `🌙 Boa noite${ex}`
}

function getWeekdayPrep(weekdayStr: string): string {
  const lower = weekdayStr.toLowerCase()
  if (lower.includes("feira") || lower.startsWith("terça")) return "na"
  return "no"
}

export function generateStudentWhatsappText(
  studentName: string,
  studentLessons: LessonSlot[],
  teachers: Pick<TeacherCol, "id" | "name">[],
  dateStr: string
): string {
  const parsedDate = parseISO(dateStr)
  const formattedDateShort = format(parsedDate, "dd/MM/yyyy")
  const weekdayName = format(parsedDate, "EEEE", { locale: ptBR })
  const prep = getWeekdayPrep(weekdayName)

  const greeting = getGreeting(3)
  // Conta em AULAS, não em linhas: das 18h às 20h são 2 aulas (src/lib/lessons.ts)
  const totalAulas  = somaAulas(studentLessons)
  const plural      = studentLessons.length > 1 || totalAulas >= 2
  // Irmãos do mesmo responsável vêm na mesma mensagem
  const alunos      = [...new Set(studentLessons.map(l => l.studentName || studentName))]
  const professores = new Set(studentLessons.map(l => l.teacherId))
  // "hoje" / "amanhã" quando for o caso — é quando a equipe mais manda
  const quando      = isToday(parsedDate)    ? `hoje (${formattedDateShort})`
                    : isTomorrow(parsedDate) ? `amanhã, ${weekdayName} (${formattedDateShort})`
                    : `${prep} ${weekdayName} (${formattedDateShort})`
  const qtdAulas    = totalAulas === 1 ? "uma aula agendada" : `${fmtAulas(totalAulas)} aulas agendadas`
  const lessonHeader = alunos.length > 1
    ? `Temos ${qtdAulas} para ${listaDeNomes(alunos)} ${quando}!`
    : `Você tem ${qtdAulas} ${quando}!`

  let text = `*CONFIRMAÇÃO*\n\n`
  text += `${greeting} Tudo bem? ${lessonHeader}\n\n`

  const sortedLessons = [...studentLessons].sort((a, b) => a.startMin - b.startMin)
  const lessonBlocks = sortedLessons.map(l => {
    const teacherName = teachers.find(t => t.id === l.teacherId)?.name ?? "Prof."
    const startTime = l.time
    const endTime = calculateEndTime(startTime, l.duration)

    let formatTag = ""
    if (l.lessonType === "AULAO") {
      formatTag = "Aulão"
    } else if (l.isGroupLesson || l.lessonType === "GROUP") {
      formatTag = l.groupSize === 2 ? "Em Dupla" : "Em Grupo"
    }

    let modStr = ""
    if (l.modality === "ONLINE" && formatTag) {
      modStr = ` (${formatTag} - Online)`
    } else if (l.modality === "ONLINE") {
      modStr = " (Online)"
    } else if (formatTag) {
      modStr = ` (${formatTag})`
    }

    const nameToUse = l.studentName || studentName
    const subjectTitle = l.lessonType === "AULAO" && l.title ? l.title : l.subjectName

    return [
      `*Aluno:* ${nameToUse}.`,
      `*Data:* ${formattedDateShort} (${weekdayName})`,
      `*Horário:* das ${startTime} às ${endTime}.`,
      `*Matéria:* ${subjectTitle}${modStr}.`,
      `*Professor:* ${teacherName}.`,
    ].join("\n")
  })

  text += lessonBlocks.join("\n\n") + "\n\n"
  text += `Podemos confirmar?\n\n`
  text += `‼️ATENÇÃO‼️\n`
  text += plural
    ? `_*Cancelamentos e reagendamentos de aulas devem ser feitos antes de 24 horas. `
    : `_*Cancelamento e reagendamento de aula devem ser feitos antes de 24 horas. `
  text += professores.size > 1
    ? `Tempo necessário para os(as) professores(as) reorganizarem as suas agendas e não terem prejuízos*_\n\n`
    : `Tempo necessário para o(a) professor(a) reorganizar a sua agenda e não ter prejuízos*_\n\n`
  text += plural
    ? `*Cancelamentos fora do prazo cobramos 100% do valor das aulas.*`
    : `*Cancelamentos fora do prazo cobramos 100% do valor da aula.*`

  return text
}

export function generateTeacherWhatsappText(
  teacherName: string,
  teacherLessons: LessonSlot[],
  dateStr: string
): string {
  const parsedDate = parseISO(dateStr)
  const formattedDateShort = format(parsedDate, "dd/MM/yyyy")
  const weekdayName = format(parsedDate, "EEEE", { locale: ptBR })

  const greeting = getGreeting(2)

  let text = `*CONFIRMAÇÃO*\n\n`
  text += `${greeting} Tudo bem? Seguem as aulas agendadas de ${weekdayName} (${formattedDateShort})!\n\n`

  const sortedLessons = [...teacherLessons].sort((a, b) => a.startMin - b.startMin)
  const lessonBlocks = sortedLessons.map(l => {
    const startTime = l.time
    const endTime = calculateEndTime(startTime, l.duration)

    const cursinho = aulaCursinho(l)
    let formatTag = ""
    if (cursinho) {
      formatTag = ""
    } else if (l.lessonType === "AULAO") {
      formatTag = "Aulão"
    } else if (l.isGroupLesson || l.lessonType === "GROUP") {
      formatTag = l.groupSize === 2 ? "Em Dupla" : "Em Grupo"
    }

    let modStr = ""
    if (l.modality === "ONLINE" && formatTag) {
      modStr = ` (${formatTag} - Online)`
    } else if (l.modality === "ONLINE") {
      modStr = " (Online)"
    } else if (formatTag) {
      modStr = ` (${formatTag})`
    }

    const horario = `*Horário:* das ${startTime} às ${endTime}.`
    if (l.lessonType === "COMPROMISSO") return [`*Compromisso:* ${nomeDaAula(l)}.`, horario].join("\n")

    // Aulão: só a turma e quantos são, sem listar os alunos
    const aulao     = l.lessonType === "AULAO"
    const inscritos = l.participantes?.length ?? 0
    const total     = aulao && !cursinho && inscritos > 0 ? ` (${inscritos} aluno${inscritos > 1 ? "s" : ""})` : ""
    return [
      `*${aulao ? "Turma" : "Aluno"}:* ${nomeDaAula(l)}${total}.`,
      horario,
      `*Matéria:* ${l.subjectName}${modStr}.`,
    ].join("\n")
  })

  text += lessonBlocks.join("\n\n")

  return text
}

export function generateGeneralWhatsappText(
  activeLessons: LessonSlot[],
  teachers: TeacherCol[],
  dateStr: string
): string {
  const parsedDate = parseISO(dateStr)
  const formattedDateShort = format(parsedDate, "dd/MM/yyyy")

  let text = `📅 *AGENDA GERAL DE AULAS — ${formattedDateShort}*\n\n`
  const sortedAll = [...activeLessons].sort((a, b) => a.startMin - b.startMin)

  for (const l of sortedAll) {
    const tName = teachers.find(t => t.id === l.teacherId)?.name ?? "Prof."
    const mod = l.modality === "ONLINE" ? "Online" : "Presencial"
    text += `• *${l.time}* | ${nomeDaAula(l)} — ${l.subjectName} (${tName} · ${mod})\n`
  }

  text += `\n— Lição de Casa CRM`
  return text
}

/** Aula dos cursinhos que são online (ETEC e Provão): fica na agenda, mas não na lista impressa. */
function cursinhoOnline(l: LessonSlot): boolean {
  if (l.modality !== "ONLINE") return false
  // O texto "Provão" cobre as aulas lançadas antes do botão "Aula cursinho"
  return Boolean(aulaCursinho(l)) || /prov[aã]o/i.test(`${l.title ?? ""} ${l.subjectName}`)
}

export function ExportAgendaDialog({
  open,
  onClose,
  dateStr,
  teachers,
  lessons,
}: ExportAgendaDialogProps) {
  const [groupBy, setGroupBy] = useState<GroupBy>("student")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  // Aulões não têm aluno vinculado: cada um sai numa página com linhas em branco.
  const [linhasAulao, setLinhasAulao] = useState(10)

  const parsedDate = parseISO(dateStr)
  const feriado       = feriadoDe(format(parsedDate, "yyyy-MM-dd"))
  const formattedDate = format(parsedDate, "EEEE, dd 'de' MMMM 'de' yyyy", { locale: ptBR })
    + (feriado ? ` · ${rotuloFeriado(feriado)}` : "")
  const formattedDateShort = format(parsedDate, "dd/MM/yyyy")

  // Filtra apenas aulas ativas (exclui canceladas por padrão)
  const activeLessons = lessons.filter(l => l.status !== "CANCELLED")

  // Cursinho ETEC presencial: a aula está na agenda sem alunos vinculados, e quem
  // vem é a turma marcada no cadastro. A online não gera confirmação para aluno.
  const aulasEtec      = activeLessons.filter(l => aulaEtec(l))
  const temPresencial  = aulasEtec.some(l => aulaEtec(l)!.turmaId)
  const [alunosEtec, setAlunosEtec] = useState<AlunoEtec[] | null>(null)

  useEffect(() => {
    if (!temPresencial) return
    let atual = true
    buscarAlunosEtecAction()
      .then(r => { if (atual) setAlunosEtec(r) })
      .catch(e => {
        if (!atual) return
        setAlunosEtec([])
        toast.error(mensagemDeErro(e, "Não foi possível carregar os alunos do cursinho ETEC"))
      })
    return () => { atual = false }
  }, [temPresencial])

  const carregandoEtec = temPresencial && alunosEtec === null
  const doAnoEtec      = (alunosEtec ?? []).filter(a => a.ano === parseISO(dateStr).getFullYear())
  const semTurmaEtec   = temPresencial ? doAnoEtec.filter(a => a.turmaId === "") : []
  const turmaDaAula    = (l: LessonSlot) => {
    const turmaId = aulaEtec(l)?.turmaId
    return turmaId ? doAnoEtec.filter(a => a.turmaId === turmaId) : []
  }
  // Uma linha por aluno, no formato das particulares: a mensagem sai no mesmo modelo.
  const linhasDeAluno: LessonSlot[] = [
    ...activeLessons.filter(l => !aulaEtec(l)).flatMap(aulaPorAluno),
    ...aulasEtec.flatMap(l => turmaDaAula(l).map(a => aulaEtecDoAluno(l, a))),
  ]

  // Agrupamento por Professor
  const lessonsByTeacher = teachers.map(t => {
    const tLessons = activeLessons
      .filter(l => l.teacherId === t.id)
      .sort((a, b) => a.startMin - b.startMin)
    return {
      teacher: t,
      lessons: tLessons,
    }
  }).filter(g => g.lessons.length > 0)

  // Agrupamento por Responsável: irmãos (mesmo responsável) recebem UMA
  // mensagem só. Sem responsável cadastrado, cada aluno fica na sua.
  const studentMap = new Map<string, { studentName: string; guardianName: string | null; lessons: LessonSlot[] }>()
  for (const l of linhasDeAluno) {
    const key = l.guardianId ? `resp:${l.guardianId}` : (l.studentId || l.studentName)
    const existing = studentMap.get(key)
    if (existing) {
      existing.lessons.push(l)
    } else {
      studentMap.set(key, {
        studentName: l.studentName,
        guardianName: l.guardianName,
        lessons: [l],
      })
    }
  }
  const lessonsByStudent = Array.from(studentMap.values()).map(g => ({
    ...g,
    // Irmãos: "Ana e Pedro" no título do grupo
    studentName: listaDeNomes([...new Set(g.lessons.map(l => l.studentName).filter(Boolean))]) || g.studentName,
    lessons: g.lessons.sort((a, b) => a.startMin - b.startMin),
  }))

  function copyToClipboard(text: string, key: string, successMsg: string) {
    navigator.clipboard.writeText(text)
    setCopiedKey(key)
    toast.success(successMsg)
    setTimeout(() => {
      setCopiedKey(prev => (prev === key ? null : prev))
    }, 2500)
  }

  function handleCopyAllFooter() {
    if (groupBy === "student") {
      const allMsgs = lessonsByStudent
        .map(g => generateStudentWhatsappText(g.studentName, g.lessons, teachers, dateStr))
        .join("\n\n-----------------------------------\n\n")
      copyToClipboard(allMsgs, "footer-all", "Todas as mensagens de alunos copiadas!")
    } else if (groupBy === "teacher") {
      const allMsgs = lessonsByTeacher
        .map(g => generateTeacherWhatsappText(g.teacher.name, g.lessons, dateStr))
        .join("\n\n-----------------------------------\n\n")
      copyToClipboard(allMsgs, "footer-all", "Todas as mensagens de professores copiadas!")
    } else {
      const text = generateGeneralWhatsappText(activeLessons, teachers, dateStr)
      copyToClipboard(text, "footer-all", "Agenda geral copiada para a área de transferência!")
    }
  }

  // Gera e abre a janela de impressão em PDF
  function handlePrintPDF() {
    const printWindow = window.open("", "_blank")
    if (!printWindow) {
      toast.error("Não foi possível abrir a janela de impressão. Verifique se o bloqueador de pop-ups está ativo.")
      return
    }

    let bodyHtml = ""

    if (groupBy === "teacher") {
      bodyHtml = lessonsByTeacher.map(group => `
        <div class="section-group">
          <h3 class="section-title">👨‍🏫 ${group.teacher.name}</h3>
          <table>
            <thead>
              <tr>
                <th style="width: 80px;">Horário</th>
                <th>Aluno</th>
                <th>Responsável</th>
                <th>Matéria</th>
                <th style="width: 100px;">Modalidade</th>
                <th style="width: 90px;">Status</th>
              </tr>
            </thead>
            <tbody>
              ${group.lessons.map(l => `
                <tr>
                  <td class="font-bold">${l.time}</td>
                  <td>${escapeHtml(nomeDaAula(l))}</td>
                  <td>${escapeHtml(listaDeNomes([...new Set(aulaPorAluno(l).map(a => a.guardianName ?? "").filter(Boolean))]) || "—")}</td>
                  <td>${l.subjectName}</td>
                  <td><span class="badge ${l.modality === "ONLINE" ? "badge-blue" : "badge-orange"}">${l.modality === "ONLINE" ? "Online" : "Presencial"}</span></td>
                  <td><span class="badge badge-gray">${STATUS_LABEL[l.status] ?? l.status}</span></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `).join("")
    } else if (groupBy === "student") {
      bodyHtml = lessonsByStudent.map(group => `
        <div class="section-group">
          <h3 class="section-title">🎓 ${group.studentName} ${group.guardianName ? `<span class="subtext">(Resp: ${group.guardianName})</span>` : ""}</h3>
          <table>
            <thead>
              <tr>
                <th style="width: 80px;">Horário</th>
                <th>Professor</th>
                <th>Matéria</th>
                <th style="width: 100px;">Modalidade</th>
                <th style="width: 90px;">Status</th>
              </tr>
            </thead>
            <tbody>
              ${group.lessons.map(l => {
                const tName = teachers.find(t => t.id === l.teacherId)?.name ?? "Prof."
                return `
                <tr>
                  <td class="font-bold">${l.time}</td>
                  <td>${tName}</td>
                  <td>${l.subjectName}</td>
                  <td><span class="badge ${l.modality === "ONLINE" ? "badge-blue" : "badge-orange"}">${l.modality === "ONLINE" ? "Online" : "Presencial"}</span></td>
                  <td><span class="badge badge-gray">${STATUS_LABEL[l.status] ?? l.status}</span></td>
                </tr>
              `}).join("")}
            </tbody>
          </table>
        </div>
      `).join("")
    } else {
      // Aulão presencial sai da lista principal e ganha uma página própria com
      // linhas para assinar. No online ninguém assina: fica na lista, com a
      // caixinha para a escola dar o visto. O ETEC presencial tem a página só
      // dele; ETEC e Provão online não são impressos.
      const temPagina = (l: LessonSlot) => l.lessonType === "AULAO" && l.modality !== "ONLINE"
      const sortedAll = activeLessons
        .filter(l => !temPagina(l) && !cursinhoOnline(l))
        // Dupla e grupo: uma linha por aluno, cada um com o seu lugar de assinar
        .flatMap(l => {
          const porAluno = l.lessonType === "AULAO" ? [] : aulaPorAluno(l)
          return porAluno.length > 0 ? porAluno : [l]
        })
        .sort((a, b) => a.startMin - b.startMin)
      const auloes = activeLessons
        .filter(l => temPagina(l) && !aulaEtec(l))
        .sort((a, b) => a.startMin - b.startMin)
      const linhas = Math.max(1, Math.min(60, Math.floor(linhasAulao) || 10))

      const etecDoDia = aulasEtec
        .filter(l => !cursinhoOnline(l))
        .sort((a, b) => a.startMin - b.startMin)

      const listaDePresenca = (l: LessonSlot, novaPagina: boolean) => {
        const tName  = teachers.find(t => t.id === l.teacherId)?.name ?? "Prof."
        const nomes  = aulaEtec(l) ? turmaDaAula(l).map(a => a.nome) : [l.studentName, ...(l.groupMates ?? [])].filter(Boolean)
        const total  = Math.max(linhas, nomes.length)
        const rows   = Array.from({ length: total }, (_, i) => `
          <tr>
            <td class="font-bold" style="width: 40px;">${i + 1}</td>
            <td>${nomes[i] ? escapeHtml(nomes[i]) : `<div class="linha-assinatura"></div>`}</td>
            <td class="col-assinatura"><div class="linha-assinatura"></div></td>
          </tr>`).join("")
        return `
        <div class="pagina-aulao${novaPagina ? "" : " sem-quebra"}">
          <h3 class="section-title">🎤 ${aulaEtec(l) || /^\s*aul[aã]o/i.test(l.title ?? "") ? "" : "Aulão — "}${escapeHtml(l.title ?? l.subjectName)}</h3>
          <div class="aulao-info">
            <span><strong>Horário:</strong> ${l.time}</span>
            <span><strong>Professor:</strong> ${escapeHtml(tName)}</span>
            <span><strong>Matéria:</strong> ${escapeHtml(l.subjectName)}</span>
            <span><strong>Modalidade:</strong> ${l.modality === "ONLINE" ? "Online" : "Presencial"}</span>
          </div>
          <table class="com-assinatura">
            <thead>
              <tr>
                <th style="width: 40px;">Nº</th>
                <th>Nome do aluno</th>
                <th class="col-assinatura">Assinatura</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`
      }

      // Sem aulas particulares no dia, o primeiro aulão fica na 1ª página, junto do cabeçalho.
      const paginasAulao = auloes
        .map((l, idx) => listaDePresenca(l, idx > 0 || sortedAll.length > 0))
        .join("")

      const paginaEtec = etecDoDia.length === 0 ? "" : `
        <div class="pagina-aulao${sortedAll.length > 0 || auloes.length > 0 ? "" : " sem-quebra"}">
          <h2 class="titulo-etec">Cursinho ETEC</h2>
          ${etecDoDia.map(l => listaDePresenca(l, false)).join("")}
        </div>`

      bodyHtml = (sortedAll.length > 0 || auloes.length + etecDoDia.length === 0 ? `
        <div class="section-group">
          <h3 class="section-title">📋 Lista Cronológica de Aulas</h3>
          <table class="com-assinatura">
            <thead>
              <tr>
                <th style="width: 70px;">Horário</th>
                <th>Aluno</th>
                <th>Responsável</th>
                <th>Professor</th>
                <th>Matéria</th>
                <th style="width: 90px;">Modalidade</th>
                <th style="width: 80px;">Status</th>
                <th class="col-assinatura">Assinatura / visto</th>
              </tr>
            </thead>
            <tbody>
              ${sortedAll.map(l => {
                const tName = teachers.find(t => t.id === l.teacherId)?.name ?? "Prof."
                return `
                <tr>
                  <td class="font-bold">${l.time}</td>
                  <td>${escapeHtml(l.studentId && l.lessonType !== "AULAO" ? l.studentName : nomeDaAula(l))}</td>
                  <td>${escapeHtml(l.lessonType === "AULAO" ? "—" : l.guardianName ?? "—")}</td>
                  <td>${tName}</td>
                  <td>${l.subjectName}</td>
                  <td><span class="badge ${l.modality === "ONLINE" ? "badge-blue" : "badge-orange"}">${l.modality === "ONLINE" ? "Online" : "Presencial"}</span></td>
                  <td><span class="badge badge-gray">${STATUS_LABEL[l.status] ?? l.status}</span></td>
                  <td class="col-assinatura">${l.modality === "ONLINE" ? `<div class="caixa-visto"></div>` : `<div class="linha-assinatura"></div>`}</td>
                </tr>
              `}).join("")}
            </tbody>
          </table>
        </div>
      ` : "") + paginasAulao + paginaEtec
    }

    // A agenda geral é impressa em paisagem: o aluno assina as presenciais e a escola dá o visto nas online.
    const pageCss = groupBy === "general"
      ? `@page { size: A4 landscape; margin: 10mm; }`
      : ""

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <title>Agenda de Aulas — ${formattedDateShort}</title>
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body {
            font-family: 'Inter', sans-serif;
            color: #1e293b;
            background: #fff;
            padding: 24px;
            font-size: 13px;
            line-height: 1.4;
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 2px solid #fb8500;
            padding-bottom: 16px;
            margin-bottom: 24px;
          }
          .brand {
            display: flex;
            align-items: center;
            gap: 10px;
          }
          .brand-title {
            font-size: 20px;
            font-weight: 800;
            color: #fb8500;
            letter-spacing: -0.5px;
          }
          .brand-subtitle {
            font-size: 11px;
            color: #64748b;
            text-transform: uppercase;
            letter-spacing: 1px;
          }
          .meta-info {
            text-align: right;
          }
          .meta-date {
            font-size: 14px;
            font-weight: 700;
            color: #0f172a;
            text-transform: capitalize;
          }
          .meta-summary {
            font-size: 11px;
            color: #64748b;
            margin-top: 2px;
          }
          .section-group {
            margin-bottom: 24px;
            page-break-inside: avoid;
          }
          .section-title {
            font-size: 14px;
            font-weight: 700;
            color: #0f172a;
            background: #f8fafc;
            padding: 8px 12px;
            border-left: 4px solid #219ebc;
            border-radius: 4px;
            margin-bottom: 10px;
          }
          .subtext {
            font-weight: 400;
            font-size: 12px;
            color: #64748b;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 12px;
          }
          th {
            background: #f1f5f9;
            text-align: left;
            padding: 8px 10px;
            font-weight: 600;
            color: #475569;
            border-bottom: 1px solid #cbd5e1;
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
          td {
            padding: 9px 10px;
            border-bottom: 1px solid #e2e8f0;
          }
          tr:nth-child(even) td {
            background: #fafafa;
          }
          .font-bold { font-weight: 700; color: #0f172a; }
          .badge {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 9999px;
            font-size: 10px;
            font-weight: 600;
          }
          .badge-orange { background: #fff7ed; color: #c2410c; border: 1px solid #ffedd5; }
          .badge-blue { background: #f0f9ff; color: #0369a1; border: 1px solid #e0f2fe; }
          .badge-gray { background: #f1f5f9; color: #475569; }
          .footer {
            margin-top: 30px;
            padding-top: 12px;
            border-top: 1px solid #e2e8f0;
            display: flex;
            justify-content: space-between;
            font-size: 10px;
            color: #94a3b8;
          }
          .col-assinatura { width: 210px; }
          table.com-assinatura td { height: 40px; vertical-align: bottom; }
          table.com-assinatura tr { page-break-inside: avoid; }
          .linha-assinatura { border-bottom: 1px solid #475569; height: 22px; margin-bottom: 2px; }
          .caixa-visto { width: 20px; height: 20px; border: 1.5px solid #475569; border-radius: 3px; margin: 0 auto 2px; }
          .titulo-etec { font-size: 17px; font-weight: 800; color: #0f172a; margin-bottom: 12px; }
          .pagina-aulao .pagina-aulao { margin-bottom: 24px; }
          .pagina-aulao { page-break-before: always; break-before: page; padding-top: 4px; }
          .pagina-aulao.sem-quebra { page-break-before: auto; break-before: auto; }
          .aulao-info { display: flex; flex-wrap: wrap; gap: 6px 22px; font-size: 12px; color: #334155; margin: 0 0 12px 4px; }
          ${pageCss}
          @media print {
            body { padding: 0; }
            .no-print { display: none; }
            .section-group:has(table.com-assinatura) { page-break-inside: auto; }
            thead { display: table-header-group; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="brand">
            <div>
              <div class="brand-title">Lição de Casa</div>
              <div class="brand-subtitle">Gestão de Aulas Particulares</div>
            </div>
          </div>
          <div class="meta-info">
            <div class="meta-date">${formattedDate}</div>
            <div class="meta-summary">${groupBy === "general" ? activeLessons.filter(l => !cursinhoOnline(l)).length : activeLessons.length} aulas agendadas · ${teachers.length} professores</div>
          </div>
        </div>

        ${bodyHtml}

        <div class="footer">
          <span>Relatório gerado em ${new Date().toLocaleString("pt-BR")}</span>
          <span>Lição de Casa CRM — licaodecasa.com.br</span>
        </div>

        <script>
          window.onload = function() {
            window.print();
          };
        </script>
      </body>
      </html>
    `

    printWindow.document.write(htmlContent)
    printWindow.document.close()
  }

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] flex flex-col">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Printer className="w-5 h-5 text-primary" />
            Baixar / Imprimir Agenda
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 flex-1 overflow-y-auto pr-1">
          <div className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
            <p className="font-semibold text-foreground mb-0.5">
              📅 {formattedDate}
            </p>
            <p>
              {activeLessons.length} aula{activeLessons.length !== 1 ? "s" : ""} no dia ·{" "}
              {lessonsByTeacher.length} professor{lessonsByTeacher.length !== 1 ? "es ativos" : " ativo"}
            </p>
          </div>

          {/* Modo de Agrupamento */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5 block">
              Agrupar Relatório Por:
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setGroupBy("student")}
                className={`flex flex-col items-center justify-center p-2.5 rounded-lg border text-xs font-medium transition-all ${
                  groupBy === "student"
                    ? "border-primary bg-primary/10 text-primary font-semibold shadow-xs"
                    : "border-border bg-background text-muted-foreground hover:bg-muted/50"
                }`}
              >
                <Users className="w-4 h-4 mb-1" />
                Por Aluno
              </button>
              <button
                type="button"
                onClick={() => setGroupBy("teacher")}
                className={`flex flex-col items-center justify-center p-2.5 rounded-lg border text-xs font-medium transition-all ${
                  groupBy === "teacher"
                    ? "border-primary bg-primary/10 text-primary font-semibold shadow-xs"
                    : "border-border bg-background text-muted-foreground hover:bg-muted/50"
                }`}
              >
                <User className="w-4 h-4 mb-1" />
                Por Professor
              </button>
              <button
                type="button"
                onClick={() => setGroupBy("general")}
                className={`flex flex-col items-center justify-center p-2.5 rounded-lg border text-xs font-medium transition-all ${
                  groupBy === "general"
                    ? "border-primary bg-primary/10 text-primary font-semibold shadow-xs"
                    : "border-border bg-background text-muted-foreground hover:bg-muted/50"
                }`}
              >
                <FileText className="w-4 h-4 mb-1" />
                Agenda Geral
              </button>
            </div>
          </div>

          {/* Pré-visualização com botões de cópia direta */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-foreground flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-primary" />
                Mensagens Prontas para WhatsApp
              </span>
              <span className="text-[10px] text-muted-foreground font-normal">
                {groupBy === "teacher" ? `${lessonsByTeacher.length} professores` : groupBy === "student" ? `${lessonsByStudent.length} alunos` : `${activeLessons.length} aulas`}
              </span>
            </div>

            <div className="rounded-lg border border-border bg-card p-3 max-h-72 overflow-y-auto text-xs space-y-3">
              {groupBy === "student" ? (
                carregandoEtec ? (
                  <p className="text-muted-foreground text-center py-4">Carregando a turma do ETEC…</p>
                ) : lessonsByStudent.length === 0 ? (
                  <p className="text-muted-foreground text-center py-4">Nenhuma aula agendada para alunos neste dia.</p>
                ) : (
                  lessonsByStudent.map(g => {
                    const key = `student-${g.studentName}`
                    const isCopied = copiedKey === key

                    return (
                      <div key={g.studentName} className="p-2.5 rounded-md border border-border/70 bg-muted/20 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-bold text-foreground text-xs">{g.studentName}</span>
                            {g.guardianName && (
                              <span className="text-[11px] text-muted-foreground ml-1.5">(Resp: {g.guardianName})</span>
                            )}
                            <span className="ml-2 text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded font-medium">
                              {labelAulas(somaAulas(g.lessons))}
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => copyToClipboard(
                              generateStudentWhatsappText(g.studentName, g.lessons, teachers, dateStr),
                              key,
                              `Mensagem para ${g.studentName} copiada!`
                            )}
                            className="h-7 px-2.5 text-xs text-emerald-700 border-emerald-300 hover:bg-emerald-50 dark:text-emerald-400 dark:border-emerald-800 shrink-0 font-medium"
                          >
                            {isCopied ? <Check className="w-3.5 h-3.5 mr-1 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                            {isCopied ? "Copiado!" : "Copiar Msg Aluno"}
                          </Button>
                        </div>

                        <div className="pl-2 border-l-2 border-primary/30 divide-y divide-border/50">
                          {g.lessons.map(l => (
                            <LinhaAula
                              key={l.id}
                              time={l.time}
                              titulo={l.subjectName}
                              detalhe={`com ${teachers.find(t => t.id === l.teacherId)?.name ?? "Prof."}`}
                              modality={l.modality}
                            />
                          ))}
                        </div>
                      </div>
                    )
                  })
                )
              ) : groupBy === "teacher" ? (
                lessonsByTeacher.length === 0 ? (
                  <p className="text-muted-foreground text-center py-4">Nenhum professor com aulas agendadas neste dia.</p>
                ) : (
                  lessonsByTeacher.map(g => {
                    const key = `teacher-${g.teacher.id}`
                    const isCopied = copiedKey === key

                    return (
                      <div key={g.teacher.id} className="p-2.5 rounded-md border border-border/70 bg-muted/20 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-bold text-foreground text-xs">{g.teacher.name}</span>
                            <span className="ml-2 text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded font-medium">
                              {labelAulas(somaAulas(g.lessons))}
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => copyToClipboard(
                              generateTeacherWhatsappText(g.teacher.name, g.lessons, dateStr),
                              key,
                              `Mensagem para Prof. ${g.teacher.name} copiada!`
                            )}
                            className="h-7 px-2.5 text-xs text-emerald-700 border-emerald-300 hover:bg-emerald-50 dark:text-emerald-400 dark:border-emerald-800 shrink-0 font-medium"
                          >
                            {isCopied ? <Check className="w-3.5 h-3.5 mr-1 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                            {isCopied ? "Copiado!" : "Copiar Msg Professor"}
                          </Button>
                        </div>

                        <div className="pl-2 border-l-2 border-primary/30 divide-y divide-border/50">
                          {g.lessons.map(l => (
                            <LinhaAula
                              key={l.id}
                              time={l.time}
                              titulo={nomeDaAula(l)}
                              detalhe={l.subjectName}
                              modality={l.modality}
                            />
                          ))}
                        </div>
                      </div>
                    )
                  })
                )
              ) : (
                activeLessons.length === 0 ? (
                  <p className="text-muted-foreground text-center py-4">Nenhuma aula para exibir.</p>
                ) : (
                  <div className="divide-y divide-border/50">
                    {[...activeLessons].sort((a,b) => a.startMin - b.startMin).map(l => (
                      <LinhaAula
                        key={l.id}
                        time={l.time}
                        titulo={nomeDaAula(l)}
                        detalhe={`${l.subjectName} · com ${teachers.find(t => t.id === l.teacherId)?.name ?? "Prof."}`}
                        modality={l.modality}
                      />
                    ))}
                  </div>
                )
              )}
            </div>

            {groupBy === "student" && semTurmaEtec.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Alunos ETEC sem turma definida, fora da lista: <span className="font-medium text-foreground">{listaDeNomes(semTurmaEtec.map(a => a.nome))}</span>. Marque a turma no Editar da ficha.
              </p>
            )}
          </div>
        </div>

        {groupBy === "general" && activeLessons.some(l => l.lessonType === "AULAO" && l.modality !== "ONLINE") && (
          <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs shrink-0">
            <span>
              <span className="font-medium text-foreground">Espaços de assinatura por aulão</span>
              <span className="block text-muted-foreground">Só nos presenciais. O ETEC sai numa página só dele; ETEC e Provão online não são impressos.</span>
            </span>
            <input
              type="number"
              min={1}
              max={60}
              value={linhasAulao}
              onChange={e => setLinhasAulao(Number(e.target.value))}
              className="h-8 w-16 rounded-md border border-input bg-background px-2 text-right text-sm"
            />
          </label>
        )}

        <DialogFooter className="flex-col sm:flex-row gap-2 mt-4 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={handleCopyAllFooter}
            disabled={carregandoEtec}
            className="w-full sm:w-auto gap-1.5 text-emerald-700 border-emerald-300 hover:bg-emerald-50 dark:text-emerald-400 dark:border-emerald-800"
          >
            {copiedKey === "footer-all" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === "footer-all" ? "Copiado!" : groupBy === "student" ? "Copiar Todas (Alunos)" : groupBy === "teacher" ? "Copiar Todas (Professores)" : "Copiar Agenda Geral"}
          </Button>

          <Button
            type="button"
            onClick={handlePrintPDF}
            disabled={carregandoEtec}
            className="w-full sm:w-auto gap-1.5 bg-primary text-white hover:bg-primary/90"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir / Salvar PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
