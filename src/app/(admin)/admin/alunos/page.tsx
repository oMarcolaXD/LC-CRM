import { lerAba } from "@/lib/alunos-situacao"
import { AlunosPagina } from "@/app/(colaborador)/colaborador/alunos/_components/alunos-pagina"

interface AdminAlunosPageProps {
  searchParams: Promise<{ status?: string }>
}

export default async function AdminAlunosPage({ searchParams }: AdminAlunosPageProps) {
  const { status } = await searchParams
  return (
    <AlunosPagina
      aba={lerAba(status)}
      base="/admin/alunos"
      newStudentHref="/admin/usuarios/novo"
      ehAdmin
    />
  )
}
