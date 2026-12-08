// Login del cotizador con el MISMO usuario del dashboard (Supabase Auth).
//   npm run cotizador:login                         → pregunta email y contraseña (se ven *)
//   npm run cotizador:login -- --email vos@x.com    → solo pregunta la contraseña
//   npm run cotizador:login -- --codigo             → login con código enviado por email
//   npm run cotizador:logout
import { createInterface, type Interface } from "node:readline";
import { stdin, stdout } from "node:process";
import { createUserClient, resolveMembership, sessionStore } from "../supabase.ts";
import { SESSION_FILE } from "../config.ts";

// Una sola interfaz readline y una cola de líneas: funciona igual tecleando o con
// la entrada por pipe. Para la contraseña se enmascara el eco ("*" por carácter)
// sin poner la terminal en raw mode.
type RL = Interface & { line: string; _writeToOutput?: (s: string) => void };

function createPrompter(rl: RL) {
  const queue: string[] = [];
  const waiters: ((s: string) => void)[] = [];
  rl.on("line", (l) => {
    const w = waiters.shift();
    if (w) w(l);
    else queue.push(l);
  });
  rl.on("close", () => {
    while (waiters.length) waiters.shift()!("");
  });

  return function ask(question: string, opts: { mask?: boolean } = {}): Promise<string> {
    const original = rl._writeToOutput;
    rl.setPrompt(question);
    rl.prompt();
    if (opts.mask && original && stdin.isTTY) {
      rl._writeToOutput = (s: string) => {
        if (s === "\r\n" || s === "\n" || s === "\r") return original.call(rl, "\n");
        original.call(rl, `\x1b[2K\r${question}${"*".repeat([...(rl.line ?? "")].length)}`);
      };
    }
    return new Promise((resolve) => {
      const done = (s: string) => {
        if (original) rl._writeToOutput = original;
        if (!stdin.isTTY) stdout.write("\n");
        resolve(s.trim());
      };
      if (queue.length) done(queue.shift()!);
      else waiters.push(done);
    });
  };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : "";
}

async function main() {
  if (process.argv.includes("--logout")) {
    sessionStore.clear();
    console.log("Sesión del cotizador cerrada.");
    return;
  }

  const client = createUserClient();
  const rl = createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY) }) as RL;
  const ask = createPrompter(rl);
  rl.on("SIGINT", () => {
    stdout.write("\nCancelado.\n");
    process.exit(130);
  });

  const email = arg("email") || (await ask("Email (tu usuario del dashboard): "));
  if (!email) throw new Error("Falta el email.");

  if (arg("codigo") !== undefined) {
    const { error } = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) throw error;
    const token = await ask("Código de 6 dígitos recibido por email: ");
    const { error: vErr } = await client.auth.verifyOtp({ email, token, type: "email" });
    if (vErr) throw vErr;
  } else {
    const password = await ask("Contraseña: ", { mask: true });
    if (!password) throw new Error("Falta la contraseña.");
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message === "Invalid login credentials" ? "Email o contraseña incorrectos." : error.message);
  }

  // Verificación en dos pasos (obligatoria para admin): si el usuario tiene la app de códigos
  // configurada, se pide el código y la sesión guardada queda verificada (aal2).
  const { data: aal } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    const { data: factors, error: fErr } = await client.auth.mfa.listFactors();
    if (fErr) throw fErr;
    const code = (await ask("Código de 6 dígitos de tu app de verificación: ")).replace(/\s/g, "");
    let ok = false;
    for (const f of factors.totp) {
      const { error: vErr } = await client.auth.mfa.challengeAndVerify({ factorId: f.id, code });
      if (!vErr) {
        ok = true;
        break;
      }
    }
    if (!ok) throw new Error("Código de verificación incorrecto o vencido.");
  }
  rl.close();

  const m = await resolveMembership(client);
  console.log(`✓ Sesión iniciada como ${m.email} (${m.role}) en "${m.workspaceName}".`);
  console.log(`  Sesión guardada en ${SESSION_FILE} (permisos 600). Reconectá el MCP en Claude Code con /mcp.`);
  if (m.role === "viewer") console.log("  Atención: el rol viewer no puede usar la mesa de cotización.");
  process.exit(0);
}

main().catch((e) => {
  console.error("✗", e instanceof Error ? e.message : e);
  process.exit(1);
});
