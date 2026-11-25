import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

// Next.js 16: "middleware" pasó a llamarse "proxy".
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // Todo excepto assets estáticos, imágenes y endpoints máquina-a-máquina
    // (webhooks de YCloud y tick de jobs: se autentican con firma/secreto propio).
    "/((?!_next/static|_next/image|favicon.ico|api/webhooks|api/jobs|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
