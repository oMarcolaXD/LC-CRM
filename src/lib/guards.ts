/**
 * Checagem de perfil para server actions. Toda função exportada de um arquivo
 * "use server" pode ser chamada por QUALQUER usuário logado (o menu e as
 * páginas não protegem a action), então cada uma tem que chamar uma destas.
 *
 * Antes havia 11 cópias destas funções espalhadas pelas actions.
 * Este arquivo NÃO é "use server" de propósito: as checagens não viram endpoint.
 */
import { auth } from "@/lib/auth"

/** Só administrador. */
export async function requireAdmin() {
  const session = await auth()
  if (!session?.user || session.user.role !== "ADMIN") throw new Error("Sem permissão")
  return session
}

/** Equipe da escola: administrador ou colaborador. */
export async function requireCollaboratorOrAdmin() {
  const session = await auth()
  if (!session?.user || !["ADMIN", "COLLABORATOR"].includes(session.user.role)) {
    throw new Error("Sem permissão")
  }
  return session
}
