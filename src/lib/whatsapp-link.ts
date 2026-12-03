/** Só os dígitos do telefone, com o 55 do Brasil na frente. null se não der para usar. */
export function telefoneWhatsapp(telefone: string | null | undefined): string | null {
  const d = (telefone ?? "").replace(/\D/g, "")
  if (d.length < 10) return null
  return d.length >= 12 && d.startsWith("55") ? d : `55${d}`
}

/** Link wa.me, com a mensagem já escrita se for passada. */
export function linkWhatsapp(telefone: string | null | undefined, mensagem?: string): string | null {
  const t = telefoneWhatsapp(telefone)
  if (!t) return null
  return mensagem ? `https://wa.me/${t}?text=${encodeURIComponent(mensagem)}` : `https://wa.me/${t}`
}
