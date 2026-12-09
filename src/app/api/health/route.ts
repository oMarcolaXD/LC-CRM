import { prisma } from "@/lib/prisma"
import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`
    return NextResponse.json({ status: "ok", db: "connected" })
  } catch (e) {
    // Rota pública: não devolve a mensagem crua do banco (pode trazer host/usuário)
    const msg = e instanceof Error ? e.message : "unknown error"
    console.error("[health]", msg)
    const hint = msg.includes("Authentication failed")
      ? "DATABASE_URL com credenciais inválidas — verifique a senha no Vercel (sem caracteres especiais como @, #, !)."
      : "erro de conexão (detalhes no log do servidor)"
    return NextResponse.json({ status: "error", db: "disconnected", hint }, { status: 503 })
  }
}
