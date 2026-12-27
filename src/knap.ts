import { createEngine, standardFilters } from "knap";

const nameEngine = createEngine({ filters: standardFilters });
const contentEngine = createEngine({
  allowRegex: false,
  limits: { maxTemplateLength: 100_000, maxOutputLength: 500_000, maxValueLength: 1_000_000, maxOperations: 50_000, maxDepth: 50 },
  filters: {
    ...standardFilters,
    escape_text: (value, _param, context) => {
      const raw = context ? context.rawValue : value;

      return typeof raw === "string" ? raw.replace(/\\/g, "\\\\").replace(/([`*_{}[\]<>!#|])/g, "\\$1") : raw;
    },
  },
});

export interface TemplateOutcome {
  output: string;
  error?: string;
}

export function convertLegacyPlaceholders(template: string): string {
  return template.replace(/\$\{(\w+)\}/g, "{{ $1 }}");
}

export async function renderTemplate(template: string, variables: Record<string, unknown>, mode: "name" | "content" = "name"): Promise<TemplateOutcome> {
  try {
    const engine = mode === "content" ? contentEngine : nameEngine;
    const result = await engine.render(convertLegacyPlaceholders(template), { variables }, { trimOutput: mode === "name" });

    if (result.errors.length > 0) {
      const first = result.errors[0];

      return { output: "", error: `${first.message} (line ${first.line}, column ${first.column})` };
    }

    return { output: result.output };
  } catch (error: unknown) {
    return { output: "", error: error instanceof Error ? error.message : "Template failed to render" };
  }
}

export function validateTemplate(template: string): string | undefined {
  const errors = nameEngine.validate(convertLegacyPlaceholders(template));

  if (errors.length === 0) return undefined;

  return `${errors[0].message} (line ${errors[0].line}, column ${errors[0].column})`;
}
