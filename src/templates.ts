import { renderTemplate } from "./knap";
import { toFileName } from "./vaultTitles";

export async function renderFileName(template: string, variables: Record<string, unknown>): Promise<string> {
  const outcome = await renderTemplate(template, variables);

  if (outcome.error) {
    console.warn("Who Is Streaming: note name format failed.", outcome.error);

    return "";
  }

  return toFileName(outcome.output);
}
