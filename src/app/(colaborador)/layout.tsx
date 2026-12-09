import { redirect }        from "next/navigation"
import { auth }            from "@/lib/auth"
import { AppLayout }       from "@/components/shared/app-layout"

export default async function ColaboradorLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session?.user)                                                     redirect("/api/sair")   // limpa o cookie (conta suspensa); /login daria loop
  if (!["ADMIN", "COLLABORATOR"].includes(session.user.role)) redirect("/login")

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
