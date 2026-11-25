# Formato de la propuesta

Encabezado breve:

> **Pedido** de *Juan Pérez* · **Electricista** · recibido hace 2 h · listas usadas antes: Lista 7 (×3)

Tabla (una fila por renglón del cliente; las alternativas debajo con ↳):

| # | Pedido del cliente | Producto propuesto (código · descripción) | Cant. | Stock | Costo u. | Confianza | Origen |
|---|---|---|---|---|---|---|---|
| 1 | "10 m cable 2,5 celeste" | 123456 · Cable unipolar 2,5 mm² celeste | 10 m | 300 m | $… | alta | equivalencia ✓7 |
| 2 | "térmica 2x20" | 789012 · TM bipolar 20 A curva C | 1 | **0** | $… | media | búsqueda |
|   | ↳ alternativa | 789099 · TM bipolar 20 A curva C (marca B) | 1 | 12 | $… | media | alternativa |
| 3 | "caño 3/4" | — | — | — | — | baja | **duda**: ¿corrugado o rígido? ¿metros? |

Después de la tabla:

**Dudas para resolver**
- #3: falta tipo de caño y cantidad → ¿lo pregunto al cliente?

**Para calcular precios necesito que elijas**
- Lista (1–8) — referencia: este cliente usó Lista 7.
- ¿+ IVA o IVA incluido?
- Condiciones: forma de pago / retiro o envío / plazo para ítems sin stock.

Tras `calcular_precios`, resumen interno:

| Neto | IVA | **Total** | Costo | Margen | Lista (markup) |
|---|---|---|---|---|---|
| $… | $… | **$…** | $… | 23,1 % | Lista 7 (30 %) |

Advertencias destacadas con ⚠️ (lista sin margen, línea bajo costo, sin stock, costo desactualizado).
