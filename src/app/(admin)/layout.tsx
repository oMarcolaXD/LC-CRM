import { redirect }        from "next/navigation"
import { auth, ROLE_HOME } from "@/lib/auth"
import { AppLayout }       from "@/components/shared/app-layout"

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session?.user)                redirect("/api/sair")   // limpa o cookie (conta suspensa); /login daria loop
  // Admin rebaixado cai na área dele (ir para /login daria loop: o cookie
  // ainda diz ADMIN e o middleware o mandaria de volta para cá)
  if (session.user.role !== "ADMIN") redirect(ROLE_HOME[session.user.role] ?? "/login")

  return (
    <AppLayout
      name={session.user.name  ?? ""}
      email={session.user.email ?? ""}
      role={session.user.role}
      image={session.user.image}
      phone={session.user.phone}
      missingEmail={!session.user.email}
    >
      {children}
    </AppLayout>
  )
}
