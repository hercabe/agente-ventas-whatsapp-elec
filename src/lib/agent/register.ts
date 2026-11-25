import "server-only";
import { registerHandler } from "@/lib/jobs/handlers";
import { handleMediaProcess } from "@/lib/media/process";
import { onInbound } from "@/lib/whatsapp/inbound";

// Conecta el bot con la ingesta: cada inbound del cliente alimenta el buffer (debounce).
// Se importa desde las rutas de webhook y tick (efecto de registro, idempotente).
let registered = false;
if (!registered) {
  registered = true;
  registerHandler("media.process", (admin, job) => handleMediaProcess(admin, job.payload as { messageId: string }));
  onInbound(async (admin, ctx) => {
    if (ctx.msg.type === "reaction") return; // las reacciones no disparan respuesta
    const { error } = await admin.rpc("bump_buffer", {
      p_conversation_id: ctx.conversationId,
      p_message_id: ctx.messageId,
      p_has_media: Boolean(ctx.msg.media),
    });
    if (error) throw new Error(`bump_buffer: ${error.message}`);
  });
}
