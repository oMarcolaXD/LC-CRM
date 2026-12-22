"use server"

import { prisma }           from "@/lib/prisma"
import { esquecerPapel } from "@/lib/auth"
import { createUserSchema, updateUserSchema } from "@/lib/validations/user"
import { revalidatePath }   from "next/cache"
import { redirect }         from "next/navigation"
import bcrypt               from "bcryptjs"
import { sendWelcomeEmail } from "@/lib/email"
import { normalizeGrade } from "@/lib/constants/grades"
import { tagsEtecDoFormulario } from "@/lib/constants/student-tags"
import { gerarRA }        from "@/lib/ra"
import { impedeNovoAluno } from "@/lib/aluno-existente"
import { buscarResponsaveisExistentes, impedeNovoResponsavel } from "@/lib/responsavel-existente"
import type { Role, EducationLevel, TeacherMode } from "@prisma/client"
import { requireAdmin, requireCollaboratorOrAdmin } from "@/lib/guards"

function generateStudentPassword(): string {
  const upper   = "ABCDEFGHJKLMNPQRSTUVWXYZ"
  const lower   = "abcdefghjkmnpqrstuvwxyz"
  const digits  = "23456789"
  const special = "@#$%!"
  const rand = (s: string) => s[Math.floor(Math.random() * s.length)]
  const body = Array.from({ length: 4 }, () => rand(lower)).join("")
  return rand(upper) + body + rand(digits) + rand(digits) + rand(special)
}

async function guardAdminAccount(targetId: string, sessionUserId: string) {
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { role: true } })
  if (target?.role === "ADMIN" && targetId !== sessionUserId) {
    redirect(`/admin/usuarios?error=${encodeURIComponent("Contas de administrador não podem ser editadas por outros usuários")}`)
  }
}

// ─── Nível de acesso da equipe (colaborador ↔ administrador) ─────────────────
// Só entre esses dois: professor, aluno e responsável têm cadastro próprio
// (agenda, pacotes…) que não combina com trocar de papel por um botão.

export async function alterarNivelDeAcessoAction(id: string, novo: "ADMIN" | "COLLABORATOR") {
  const session = await requireAdmin()
  if (novo !== "ADMIN" && novo !== "COLLABORATOR") throw new Error("Nível inválido")
  if (id === session.user.id) throw new Error("Você não pode mudar o seu próprio nível de acesso")

  const alvo = await prisma.user.findUnique({ where: { id }, select: { role: true, name: true } })
  if (!alvo) throw new Error("Usuário não encontrado")
  if (alvo.role !== "ADMIN" && alvo.role !== "COLLABORATOR") {
    throw new Error("Só dá para trocar o nível de colaboradores e administradores")
  }
  if (alvo.role === novo) return

  if (alvo.role === "ADMIN") {
    const outrosAdmins = await prisma.user.count({ where: { role: "ADMIN", active: true, id: { not: id } } })
    if (outrosAdmins === 0) throw new Error("O sistema precisa ter pelo menos um administrador ativo")
  }

  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { role: novo } }),
    prisma.activityLog.create({
      data: {
        userId: session.user.id, action: "ALTERAR_NIVEL_ACESSO", entityType: "User", entityId: id,
        metadata: { de: alvo.role, para: novo, nome: alvo.name },
      },
    }),
  ])
  esquecerPapel(id)
  revalidatePath("/admin/usuarios", "layout")
}

// ─── Agendamento externo do professor ────────────────────────────────────────

export async function setTeacherExternalBookingAction(teacherId: string, enabled: boolean) {
  await requireAdmin()
  await prisma.teacher.update({
    where: { id: teacherId },
    data:  { externalBooking: enabled },
  })
  revalidatePath("/admin/usuarios", "layout")
}

// ─── Criar usuário ────────────────────────────────────────────────────────────

export type UserFormState = { error: string } | null

export async function createUserAction(
  _prevState: UserFormState,
  formData: FormData,
): Promise<UserFormState> {
  const session    = await requireCollaboratorOrAdmin()
  const callerRole = session!.user.role

  const raw    = Object.fromEntries(formData)
  const parsed = createUserSchema.safeParse(raw)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos" }
  }

  const {
    name, email, password: rawPassword, phone, role,
    grade, educationLevel, school, hourlyRate, bio, teachingMode,
    guardianId, relationship,
    guardianMode, newGuardian_name, newGuardian_email, newGuardian_phone, newGuardian_relationship,
  } = parsed.data

  if (callerRole === "COLLABORATOR" && role === "ADMIN") {
    return { error: "Colaboradores não podem criar administradores" }
  }

  // Aluno adulto ("self") é o próprio responsável, então entra como GUARDIAN.
  const userRole: Role = (role === "STUDENT" && guardianMode === "self") ? "GUARDIAN" : role as Role

  const emailNorm = email && email.trim() ? email.trim() : undefined
  // Aluno não tem telefone próprio — o contato é sempre o do responsável.
  const phoneNorm = userRole !== "STUDENT" && phone ? phone.replace(/\D/g, "") : undefined

  if (emailNorm) {
    const exists = await prisma.user.findUnique({ where: { email: emailNorm } })
    if (exists) return { error: "E-mail já cadastrado" }
  }
  if (phoneNorm) {
    const existsPhone = await prisma.user.findFirst({ where: { phone: phoneNorm } })
    if (existsPhone) return { error: "Telefone já cadastrado" }
  }

  // Aluno: mesmo nome e mesmo contato não cria; só o nome igual precisa de confirmação
  if (role === "STUDENT") {
    const impedimento = await impedeNovoAluno(prisma, {
      nome: name,
      guardianId: guardianMode === "existing" ? guardianId : guardianMode === "new" ? String(formData.get("vincularGuardianId") ?? "") : null,
      telefones:  [guardianMode === "new" ? newGuardian_phone : null, guardianMode === "self" ? phone : null],
      emails:     [guardianMode === "new" ? newGuardian_email : null],
    }, formData.get("outroAluno") === "on")
    if (impedimento) return { error: impedimento }
  }

  // Responsável: nunca criar de novo quem já existe
  const vincularId = role === "STUDENT" && guardianMode === "new" ? String(formData.get("vincularGuardianId") ?? "") : ""
  if (vincularId) {
    if (await prisma.guardian.count({ where: { id: vincularId } }) === 0) return { error: "Responsável não encontrado. Escolha de novo." }
  } else if (role === "STUDENT" && guardianMode === "new" && newGuardian_name?.trim()) {
    const impedimento = await impedeNovoResponsavel(prisma, { telefone: newGuardian_phone, email: newGuardian_email })
    if (impedimento) return { error: impedimento }
  } else if (role === "GUARDIAN") {
    const [igual] = await buscarResponsaveisExistentes(prisma, { telefone: phone, email })
    if (igual) return { error: `Este responsável já existe: ${igual.nome} (${igual.motivo}).` }
  }

  let generatedPassword: string | undefined
  let passwordToHash = rawPassword
  if (role === "STUDENT" && !rawPassword) {
    generatedPassword = generateStudentPassword()
    passwordToHash    = generatedPassword
  }
  if (!passwordToHash) return { error: "Senha obrigatória para este perfil" }

  const hashed = await bcrypt.hash(passwordToHash, 12)

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { name, email: emailNorm, password: hashed, phone: phoneNorm, role: userRole },
    })

    if (role === "STUDENT") {
      const tags = tagsEtecDoFormulario(formData)
      let resolvedGuardianId: string | undefined

      if (vincularId) {
        resolvedGuardianId = vincularId

      } else if (guardianMode === "new" && newGuardian_name && newGuardian_name.trim()) {
        const gEmailNorm  = newGuardian_email && newGuardian_email.trim() ? newGuardian_email.trim() : undefined
        const gPhoneNorm  = newGuardian_phone ? newGuardian_phone.replace(/\D/g, "") : undefined
        const gPassword   = await bcrypt.hash(generateStudentPassword(), 12)
        const guardianUser = await tx.user.create({
          data: {
            name:     newGuardian_name.trim(),
            email:    gEmailNorm,
            phone:    gPhoneNorm,
            password: gPassword,
            role:     "GUARDIAN",
          },
        })
        const guardian = await tx.guardian.create({
          data: { userId: guardianUser.id, relationship: newGuardian_relationship || null },
        })
        resolvedGuardianId = guardian.id

      } else if (guardianMode === "existing") {
        resolvedGuardianId = guardianId && guardianId.trim() ? guardianId.trim() : undefined

      } else if (guardianMode === "self") {
        await tx.student.create({
          data: { userId: user.id, ra: await gerarRA(tx), name, grade: normalizeGrade(grade) ?? "Não informado", school, educationLevel: educationLevel as EducationLevel | undefined, tags },
        })
        const selfG = await tx.guardian.create({ data: { userId: user.id, relationship: "Próprio" } })
        await tx.student.update({ where: { userId: user.id }, data: { guardianId: selfG.id } })
        return
      }

      await tx.student.create({
        data: {
          userId:         user.id,
          ra:             await gerarRA(tx),
          name,
          grade:          normalizeGrade(grade) ?? "Não informado",
          school,
          educationLevel: educationLevel as EducationLevel | undefined,
          guardianId:     resolvedGuardianId,
          tags,
        },
      })
    }

    if (role === "TEACHER") {
      const t = await tx.teacher.create({
        data: { userId: user.id, hourlyRate: hourlyRate ?? 0, bio, teachingMode: (teachingMode ?? "HYBRID") as TeacherMode },
      })
      // Primeira vigência do valor/hora, com data lá atrás: assim nenhuma aula
      // fica sem taxa aplicável. Ver src/lib/teacher-rates.ts.
      await tx.teacherRate.create({
        data: {
          teacherId:     t.id,
          hourlyRate:    hourlyRate ?? 0,
          effectiveFrom: new Date("1970-01-01T00:00:00.000Z"),
        },
      })
    }
    if (role === "GUARDIAN") {
      const guardian = await tx.guardian.create({
        data: { userId: user.id, relationship: relationship || null },
      })
      const studentIds = formData.getAll("studentIds").map(String).filter(Boolean)
      if (studentIds.length > 0) {
        await tx.student.updateMany({
          where: { id: { in: studentIds } },
          data:  { guardianId: guardian.id },
        })
      }
    }
  })

  if (role === "STUDENT" && emailNorm && generatedPassword) {
    try { await sendWelcomeEmail(emailNorm, name, generatedPassword) } catch { /* não bloqueia */ }
  }

  revalidatePath("/admin/usuarios")

  if (callerRole === "COLLABORATOR") {
    redirect("/colaborador/alunos?success=Usuário+criado+com+sucesso")
  }

  if (role === "STUDENT") {
    redirect("/colaborador/alunos?success=Aluno+criado+com+sucesso")
  }
  redirect("/admin/usuarios?success=Usuário+criado+com+sucesso")
}

// ─── Atualizar usuário ────────────────────────────────────────────────────────
export async function updateUserAction(id: string, formData: FormData) {
  const session = await requireAdmin()
  await guardAdminAccount(id, session.user.id)

  const raw = Object.fromEntries(formData)
  const parsed = updateUserSchema.safeParse(raw)
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Dados inválidos"
    redirect(`/admin/usuarios/${id}?error=${encodeURIComponent(msg)}`)
  }

  const { name, email, password, phone, role, grade, educationLevel, school, hourlyRate, bio, teachingMode, guardianId, relationship } = parsed.data

  const emailNorm = email && email.trim() ? email.trim() : null
  // Aluno não tem telefone próprio — o contato é sempre o do responsável.
  const phoneNorm = role !== "STUDENT" && phone ? phone.replace(/\D/g, "") : null

  const updateData: Record<string, unknown> = { name, email: emailNorm, phone: phoneNorm, role }
  if (password) updateData.password = await bcrypt.hash(password, 12)

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: updateData })

    if (role === "STUDENT") {
      const gId = guardianId && guardianId.trim() ? guardianId.trim() : undefined
      await tx.student.upsert({
        where:  { userId: id },
        update: { name: name ?? "Aluno", grade: normalizeGrade(grade) ?? "Não informado", school, educationLevel: educationLevel as EducationLevel | undefined, guardianId: gId ?? null },
        create: { userId: id, ra: await gerarRA(tx), name: name ?? "Aluno", grade: normalizeGrade(grade) ?? "Não informado", school, educationLevel: educationLevel as EducationLevel | undefined, guardianId: gId },
      })
    }
    if (role === "TEACHER") {
      const t = await tx.teacher.upsert({
        where:  { userId: id },
        update: { hourlyRate: hourlyRate ?? 0, bio, teachingMode: (teachingMode ?? "HYBRID") as TeacherMode },
        create: { userId: id, hourlyRate: hourlyRate ?? 0, bio, teachingMode: (teachingMode ?? "HYBRID") as TeacherMode },
      })

      // Reajuste vira uma vigência nova começando HOJE — o custo das aulas já
      // dadas continua com a taxa antiga. Sem isto, aumentar o valor/hora
      // reescrevia o resultado de meses já fechados.
      const novo   = hourlyRate ?? 0
      const ultima = await tx.teacherRate.findFirst({
        where:   { teacherId: t.id },
        orderBy: { effectiveFrom: "desc" },
        select:  { hourlyRate: true },
      })
      if (!ultima) {
        await tx.teacherRate.create({
          data: { teacherId: t.id, hourlyRate: novo, effectiveFrom: new Date("1970-01-01T00:00:00.000Z") },
        })
      } else if (Number(ultima.hourlyRate) !== novo) {
        const hoje = new Date()
        hoje.setHours(0, 0, 0, 0)
        await tx.teacherRate.upsert({
          where:  { teacherId_effectiveFrom: { teacherId: t.id, effectiveFrom: hoje } },
          update: { hourlyRate: novo },
          create: { teacherId: t.id, hourlyRate: novo, effectiveFrom: hoje },
        })
      }
    }
    if (role === "GUARDIAN") {
      const guardian = await tx.guardian.upsert({
        where:  { userId: id },
        update: { relationship: relationship || null },
        create: { userId: id, relationship: relationship || null },
      })
      const studentIds = formData.getAll("studentIds").map(String).filter(Boolean)
      // Desvincular alunos que foram desmarcados
      await tx.student.updateMany({
        where: { guardianId: guardian.id, id: { notIn: studentIds } },
        data:  { guardianId: null },
      })
      // Vincular alunos selecionados
      if (studentIds.length > 0) {
        await tx.student.updateMany({
          where: { id: { in: studentIds } },
          data:  { guardianId: guardian.id },
        })
      }
    }
  })

  revalidatePath("/admin/usuarios")
  redirect("/admin/usuarios?success=Usuário+atualizado+com+sucesso")
}

// ─── Alternar status ativo ────────────────────────────────────────────────────
export async function toggleUserActiveAction(id: string, active: boolean) {
  const session = await requireAdmin()
  if (!active) {
    if (id === session.user.id) throw new Error("Você não pode suspender o seu próprio acesso")
    const alvo = await prisma.user.findUnique({ where: { id }, select: { role: true } })
    if (alvo?.role === "ADMIN") {
      const outrosAdmins = await prisma.user.count({ where: { role: "ADMIN", active: true, id: { not: id } } })
      if (outrosAdmins === 0) throw new Error("O sistema precisa ter pelo menos um administrador ativo")
    }
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { active } }),
    prisma.activityLog.create({
      data: { userId: session.user.id, action: active ? "REATIVAR_ACESSO" : "SUSPENDER_ACESSO", entityType: "User", entityId: id },
    }),
  ])
  esquecerPapel(id)   // sessão aberta de quem foi suspenso cai no próximo clique
  revalidatePath("/admin/usuarios")
}

// ─── Excluir usuário ──────────────────────────────────────────────────────────
export async function deleteUserAction(id: string) {
  const session = await requireAdmin()

  const target = await prisma.user.findUnique({ where: { id }, select: { role: true } })
  if (target?.role === "ADMIN") {
    return { error: "Contas de administrador não podem ser excluídas" }
  }
  if (id === session.user.id) {
    return { error: "Você não pode excluir sua própria conta" }
  }

  await prisma.user.delete({ where: { id } })
  revalidatePath("/admin/usuarios")
  return { success: true }
}

// ─── Excluir múltiplos usuários ───────────────────────────────────────────────
export async function deleteManyUsersAction(ids: string[]) {
  const session = await requireAdmin()
  if (!ids.length) return { deleted: 0 }

  const targets = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: {
      id:      true,
      role:    true,
      student: { select: { id: true } },
      teacher: { select: { id: true } },
    },
  })

  const deletable   = targets.filter((u) => u.role !== "ADMIN" && u.id !== session.user.id)
  if (!deletable.length) return { deleted: 0 }

  const deletableIds = deletable.map((u) => u.id)
  const studentIds   = deletable.flatMap((u) => u.student ? [u.student.id] : [])
  const teacherIds   = deletable.flatMap((u) => u.teacher ? [u.teacher.id] : [])

  await prisma.$transaction(async (tx) => {
    // Aulas dos professores que serão deletados
    const lessonIds = teacherIds.length
      ? (await tx.lesson.findMany({ where: { teacherId: { in: teacherIds } }, select: { id: true } })).map((l) => l.id)
      : []

    // Dependentes de Lesson (sem cascade)
    if (lessonIds.length) {
      await tx.homework.deleteMany({ where: { lessonId: { in: lessonIds } } })
    }

    // Dependentes de Teacher (sem cascade)
    if (teacherIds.length) {
      await tx.lessonRequest.deleteMany({ where: { teacherId: { in: teacherIds } } })
      await tx.material.deleteMany({ where: { teacherId: { in: teacherIds } } }) // cascateia MaterialStudent
      await tx.lesson.deleteMany({ where: { teacherId: { in: teacherIds } } })   // cascateia LessonParticipant
      await tx.teacherPayout.deleteMany({ where: { teacherId: { in: teacherIds } } })
    }

    // Dependentes de Student (sem cascade)
    if (studentIds.length) {
      await tx.lessonPackage.deleteMany({ where: { studentId: { in: studentIds } } })
      await tx.lessonRequest.deleteMany({ where: { studentId: { in: studentIds } } })
      await tx.payment.deleteMany({ where: { studentId: { in: studentIds } } })
    }

    // Dependentes de User (sem cascade)
    await tx.activityLog.deleteMany({ where: { userId: { in: deletableIds } } })
    await tx.studentNote.deleteMany({ where: { authorId: { in: deletableIds } } })

    // Deleta usuários — cascateia Student, Guardian, Teacher, Notification
    await tx.user.deleteMany({ where: { id: { in: deletableIds } } })
  })

  revalidatePath("/admin/usuarios")
  return { deleted: deletable.length }
}
