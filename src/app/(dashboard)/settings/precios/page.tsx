import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { markupToMargenPct } from "@/lib/pricing";
import { ActionForm, Field, inputCls } from "@/components/action-form";
import { Card } from "@/components/ui";
import { savePricing } from "../actions";
import { NotAdmin, requireAdminView } from "../admin-only";

export default function PreciosPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const { m, isAdmin } = await requireAdminView();
  if (!isAdmin) return <NotAdmin />;
  const supabase = await createClient();
  const [{ data: lists }, { data: s }] = await Promise.all([
    supabase.from("price_lists").select("orden, nombre, markup_pct, activa").eq("workspace_id", m.workspaceId).order("orden"),
    supabase.from("pricing_settings").select("iva_pct, redondeo, validez_dias, costo_desactualizado_dias, condiciones_default").eq("workspace_id", m.workspaceId).single(),
  ]);
  const red = (s?.redondeo ?? {}) as { modo?: string; aplicar?: string; direccion?: string };

  return (
    <ActionForm action={savePricing}>
      <Card title="Listas de precios (markup sobre costo: precio = costo × (1 + markup))">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-zinc-500">
            <tr><th className="py-1">Lista</th><th>Nombre</th><th>Markup %</th><th>Margen s/venta</th><th>Activa</th></tr>
          </thead>
          <tbody>
            {(lists ?? []).map((l) => (
              <tr key={l.orden} className="border-t border-zinc-100 dark:border-zinc-800">
                <td className="py-1">{l.orden}</td>
                <td><input name={`nombre_${l.orden}`} defaultValue={l.nombre} className={`${inputCls} max-w-40`} /></td>
                <td><input name={`markup_${l.orden}`} defaultValue={String(l.markup_pct)} inputMode="decimal" className={`${inputCls} max-w-24`} /></td>
                <td className="text-zinc-500">{markupToMargenPct(Number(l.markup_pct))} %{Number(l.markup_pct) === 0 && " · sin margen"}</td>
                <td><input type="checkbox" name={`activa_${l.orden}`} defaultChecked={l.activa} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-zinc-500">La lista la elige el humano en cada presupuesto. Markup 0 % muestra un aviso de “venta sin margen” antes de aprobar.</p>
      </Card>
      <Card title="IVA, redondeo y validez">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Alícuota de IVA (%)"><input name="iva_pct" defaultValue={String(s?.iva_pct ?? 21)} className={inputCls} /></Field>
          <Field label="Validez por defecto (días)"><input name="validez_dias" defaultValue={String(s?.validez_dias ?? 7)} className={inputCls} /></Field>
          <Field label="Alerta de costo desactualizado (días)"><input name="costo_desactualizado_dias" defaultValue={String(s?.costo_desactualizado_dias ?? 30)} className={inputCls} /></Field>
          <Field label="Redondeo">
            <select name="redondeo_modo" defaultValue={red.modo ?? "none"} className={inputCls}>
              <option value="none">Sin redondeo (centavos)</option><option value="unidad">A la unidad</option><option value="decena">A la decena</option><option value="centena">A la centena</option>
            </select>
          </Field>
          <Field label="Aplicar a">
            <select name="redondeo_aplicar" defaultValue={red.aplicar ?? "unitario"} className={inputCls}>
              <option value="unitario">Cada precio unitario</option><option value="total">Solo el total</option>
            </select>
          </Field>
          <Field label="Dirección">
            <select name="redondeo_direccion" defaultValue={red.direccion ?? "cercano"} className={inputCls}>
              <option value="cercano">Al más cercano</option><option value="arriba">Hacia arriba</option>
            </select>
          </Field>
        </div>
        <Field label="Condiciones por defecto (pago, retiro/envío)"><textarea name="condiciones_default" defaultValue={s?.condiciones_default ?? ""} rows={2} className={inputCls} /></Field>
      </Card>
    </ActionForm>
  );
}
