// Helpers para scripts de línea de comandos (se corren con `tsx --env-file=.env.local`).
import { createClient } from "@supabase/supabase-js";

export function requireVar(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Falta la variable ${name} (¿corriste con --env-file=.env.local?)`);
    process.exit(1);
  }
  return v;
}

export function adminClient() {
  return createClient(requireVar("NEXT_PUBLIC_SUPABASE_URL"), requireVar("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function parseArgs(argv = process.argv.slice(2)) {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith("--")) flags[k] = argv[++i];
      else flags[k] = true;
    } else positional.push(a);
  }
  return { positional, flags };
}
