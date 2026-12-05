import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Módulos compartidos con el MCP cotizador (mcp/cotizador): deben ser puros y
// portables, sin alias "@/", sin server-only y sin Next.
const SHARED_MODULES = [
  "src/lib/pricing.ts",
  "src/lib/text/**/*.ts",
  "src/lib/stock/**/*.ts",
  "src/lib/agent/guardrails.ts",
  "src/lib/quotes/price-draft.ts",
  "src/lib/cotizador/model/**/*.ts",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: SHARED_MODULES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@/*"], message: "Módulo compartido con el MCP: usar imports relativos." },
            { group: ["server-only", "next", "next/*"], message: "Módulo compartido con el MCP: debe ser puro." },
          ],
        },
      ],
    },
  },
  {
    // El bot (OpenRouter) nunca toca costos, listas ni aprobación de presupuestos.
    files: ["src/lib/agent/**/*.ts"],
    ignores: ["src/lib/agent/guardrails.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/pricing", "@/lib/stock/*", "@/lib/quotes/approve", "**/pricing", "**/stock/*"],
              message: "El bot no puede acceder a precios, costos ni aprobación (BRIEF §13 guardrails).",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
