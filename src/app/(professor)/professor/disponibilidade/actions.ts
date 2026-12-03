"use server"

import { prisma }        from "@/lib/prisma"
import { auth }          from "@/lib/auth"
import { revalidatePath } from "next/cache"
import type { Availability } from "@/lib/availability"

/**
 * Salva a disponibilidade. Sem `teacherId`, é o próprio professor logado.
 * Com `teacherId`, é a equipe (admin/colaborador) editando a de um professor.
 */
export async function saveAvailabilityAction(availability: Availability, teacherId?: string) {
  const session = await auth()
  if (!session?.user) throw new Error("Sem permissão")

  if (teacherId && !["ADMIN", "COLLABORATOR"].includes(session.user.role)) {
    throw new Error("Sem permissão")
  }

  const teacher = await prisma.teacher.findFirst({
    where: teacherId ? { id: teacherId } : { userId: session.user.id },
  })
  if (!teacher) throw new Error("Perfil de professor não encontrado")

  await prisma.teacher.update({
    where: { id: teacher.id },
    data:  { availability: availability as object },
  })
  revalidatePath("/professor/disponibilidade")
  revalidatePath(`/colaborador/professores/${teacher.id}`)
  revalidatePath(`/admin/professores/${teacher.id}`)
}
