/**
 * Carga pedidos de cotización de prueba (p.ej. 10–20 pedidos reales copiados de WhatsApp)
 * para probar la mesa de cotización sin WhatsApp.
 *
 *   npm run seed:pedidos -- [archivo.json] [--workspace principal]
 *
 * Formato: [{ telefono, nombre, tipo_cliente?, razon_social?, texto, renglones: [{texto_cliente, cantidad, unidad?, notas?}] }]
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { adminClient, parseArgs } from "./_env";

type Pedido = {
  telefono: string;
  nombre?: string;
  tipo_cliente?: "consumidor_final" | "empresa" | "electricista";
  razon_social?: string;
  texto?: string;
  renglones: { texto_cliente: string; cantidad: number; unidad?: string; notas?: string }[];
};

async function main() {
  const { positional, flags } = parseArgs();
  const file = positional[0] ?? "supabase/seed-data/pedidos-ejemplo.json";
  const pedidos = JSON.parse(readFileSync(file, "utf8")) as Pedido[];
  const supabase = adminClient();

  const q = supabase.from("workspaces").select("id, slug");
  const { data: wss, error } = typeof flags.workspace === "string" ? await q.eq("slug", flags.workspace) : await q;
  if (error) throw error;
  if (wss?.length !== 1) throw new Error("Indicá --workspace (hay 0 o varios workspaces)");
  const ws = wss[0].id;

  for (const p of pedidos) {
    const { data: contact, error: cErr } = await supabase
      .from("contacts")
      .upsert(
        {
          workspace_id: ws,
          phone_e164: p.telefono,
          nombre: p.nombre ?? null,
          tipo_cliente: p.tipo_cliente ?? null,
          razon_social: p.razon_social ?? null,
          onboarding_step: p.nombre && p.tipo_cliente ? "complete" : "needs_name",
        },
        { onConflict: "workspace_id,phone_e164" },
      )
      .select("id")
      .single();
    if (cErr) throw cErr;

    const { error: rErr } = await supabase.from("quote_requests").insert({
      workspace_id: ws,
      contact_id: contact.id,
      origen: "seed",
      texto_original: p.texto ?? null,
      renglones: p.renglones.map((r) => ({ id: randomUUID().slice(0, 8), ...r })),
    });
    if (rErr) throw rErr;
    console.log(`✓ ${p.nombre ?? p.telefono}: ${p.renglones.length} renglones`);
  }
  console.log(`${pedidos.length} pedidos cargados como 'pendiente_cotizar'.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
