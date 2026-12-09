"use server";

import { redirect } from "next/navigation";
import { checkNewPassword } from "@/lib/password-policy";
import { createClient } from "@/lib/supabase/server";

export type SetPasswordState = { error?: string } | undefined;

// Usado tras aceptar una invitación (o un reset): el usuario ya tiene sesión
// por el link de email y define su contraseña.
export async function setPassword(_: SetPasswordState, formData: FormData): Promise<SetPasswordState> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password !== confirm) return { error: "Las contraseñas no coinciden." };

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/login");

  const problem = await checkNewPassword(password, data.claims.email as string | undefined);
  if (problem) return { error: problem };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };
  redirect("/dashboard");
}
