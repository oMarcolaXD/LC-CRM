import { auth } from "@/lib/auth"
import { lerAba } from "@/lib/alunos-situacao"
import { AlunosPagina } from "./_components/alunos-pagina"

interface AlunosPageProps {
  searchParams: Promise<{ success?: string; status?: string }>
}

export default async function ColaboradorAlunosPage({ searchParams }: AlunosPageProps) {
  const [{ success, status }, session] = await Promise.all([searchParams, auth()])
  return (
    <AlunosPagina
      aba={lerAba(status)}
      base="/colaborador/alunos"
      newStudentHref="/colaborador/alunos/novo"
      ehAdmin={session?.user?.role === "ADMIN"}
      success={success}
    />
  )
}
