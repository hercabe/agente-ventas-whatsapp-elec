import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { ToolDef } from "@/lib/openrouter/client";
import type { ConvStatus } from "../state";

// Registro de tools del bot (BRIEF §14). Activables por workspace (agent_tools);
// las "core" no se pueden desactivar. Ninguna tool envía precios ni accede a costos.

export type AgentCtx = {
  admin: SupabaseClient;
  workspaceId: string;
  conversationId: string;
  contactId: string;
  batchId: string;
  status: ConvStatus;
  /** Efectos que el motor aplica después del loop. */
  effects: { handoff?: { reason: string }; sendTipoButtons?: boolean; tags?: string[] };
  log: (tool: string, input: unknown, output: string, ok: boolean, ms: number) => Promise<void>;
};

export type AgentTool<S extends z.ZodType = z.ZodType> = {
  key: string;
  label: string;
  description: string;
  input: S;
  core?: boolean;
  allowedStates?: ConvStatus[];
  /** Pista para el system prompt. */
  hint: string;
  execute: (ctx: AgentCtx, input: z.infer<S>) => Promise<string>;
};

const registry = new Map<string, AgentTool>();

export function defineTool<S extends z.ZodType>(tool: AgentTool<S>): AgentTool<S> {
  registry.set(tool.key, tool as unknown as AgentTool);
  return tool;
}

export function allTools(): AgentTool[] {
  return [...registry.values()];
}

/** Tools habilitadas para el workspace y el estado actual. */
export async function getEnabledTools(admin: SupabaseClient, workspaceId: string, status: ConvStatus): Promise<AgentTool[]> {
  const { data } = await admin.from("agent_tools").select("tool_key, enabled").eq("workspace_id", workspaceId);
  const disabled = new Set((data ?? []).filter((r) => !r.enabled).map((r) => r.tool_key));
  return allTools().filter((t) => (t.core || !disabled.has(t.key)) && (!t.allowedStates || t.allowedStates.includes(status)));
}

export function toToolDefs(tools: AgentTool[]): ToolDef[] {
  return tools.map((t) => {
    const schema = z.toJSONSchema(t.input) as Record<string, unknown>;
    delete schema.$schema;
    return { type: "function", function: { name: t.key, description: t.description, parameters: schema } };
  });
}

export async function runTool(ctx: AgentCtx, tools: AgentTool[], name: string, rawArgs: string): Promise<string> {
  const started = Date.now();
  const tool = tools.find((t) => t.key === name);
  if (!tool) return `Error: la herramienta ${name} no está disponible.`;
  let args: unknown;
  try {
    args = tool.input.parse(rawArgs ? JSON.parse(rawArgs) : {});
  } catch (e) {
    const msg = `Error: argumentos inválidos para ${name}: ${(e as Error).message}`;
    await ctx.log(name, rawArgs, msg, false, Date.now() - started);
    return msg;
  }
  try {
    const out = await tool.execute(ctx, args);
    await ctx.log(name, args, out, true, Date.now() - started);
    return out;
  } catch (e) {
    const msg = `Error: ${(e as Error).message}`;
    await ctx.log(name, args, msg, false, Date.now() - started);
    return msg;
  }
}
