import type { AgentDef } from "@/lib/types";
import { getClioLocale } from "@/lib/i18n/core";

/** Display name for built-in agents: English UI uses the English persona name. */
export function localizedAgentName(agent: Pick<AgentDef, "name" | "englishName">): string {
  return getClioLocale() === "en" && agent.englishName ? agent.englishName : agent.name;
}
