// Estados de seguimiento del cliente. Deben coincidir con el check de
// contacts.estado_manual y con la vista client_overview (migración 20261125000100_clientes.sql).
export const CLIENT_ESTADO_KEYS: readonly string[] = [
  "calificando",
  "sin_pedido",
  "pendiente_cotizar",
  "cotizando",
  "para_aprobar",
  "esperando_respuesta",
  "cliente_respondio",
  "en_negociacion",
  "aceptado",
  "ganado",
  "perdido",
  "sin_actividad",
];
