"use server"

import { revalidatePath } from "next/cache"
import { prisma }         from "@/lib/prisma"
import { auth }           from "@/lib/auth"
import { z }              from "zod"

const GoalSchema = z.object({
  year:         z.coerce.number().int().min(2020).max(2100),
  month:        z.coerce.number().int().min(1).max(12),
  revenueGoal:  z.coerce.number().min(0).nullable(),
  lessonsGoal:  z.coerce.number().int().min(0).nullable(),
  studentsGoal: z.coerce.number().int().min(0).nullable(),
})

export async function upsertMonthlyGoal(formData: FormData) {
  // Metas são do admin. Antes não havia checagem: qualquer usuário logado
  // (professor, aluno) podia gravar as metas do mês.
  const session = await auth()
  if (session?.user?.role !== "ADMIN") return { error: "Sem permissão" }

  const raw = GoalSchema.safeParse({
    year:         formData.get("year"),
    month:        formData.get("month"),
    revenueGoal:  formData.get("revenueGoal")  || null,
    lessonsGoal:  formData.get("lessonsGoal")  || null,
    studentsGoal: formData.get("studentsGoal") || null,
  })

  if (!raw.success) return { error: "Dados inválidos" }

  const { year, month, revenueGoal, lessonsGoal, studentsGoal } = raw.data

  await prisma.monthlyGoal.upsert({
    where:  { year_month: { year, month } },
    update: { revenueGoal, lessonsGoal, studentsGoal },
    create: { year, month, revenueGoal, lessonsGoal, studentsGoal },
  })

  revalidatePath("/admin/metas")
  revalidatePath("/admin/dashboard")
  return { success: true }
}

