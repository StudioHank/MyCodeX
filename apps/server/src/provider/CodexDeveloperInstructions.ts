import type { AgentFeedbackMode } from "@t3tools/contracts";
import type { V2TurnStartParams__AdditionalContextEntry } from "effect-codex-app-server/schema";
import {
  buildAgentInstructionSections,
  buildRuntimeInstructions,
} from "@t3tools/provider-core/server/runtimeInstructions";
import type { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";

import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  t3CodeOrchestrationSections,
} from "@t3tools/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface MXCodeToolAvailability {
  readonly browser: boolean;
  readonly nativeSubagents?: boolean;
  readonly nativeChrome?: boolean;
  readonly nativeComputerUse?: boolean;
}

const normalizeAvailability = (
  availability: boolean | MXCodeToolAvailability,
): MXCodeToolAvailability =>
  typeof availability === "boolean" ? { browser: availability } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: MXCodeToolAvailability): string =>
  tools.browser ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS : "";

function nativeAutomationInstructions(tools: MXCodeToolAvailability): string {
  const sections: string[] = [];
  if (tools.nativeChrome) {
    sections.push(
      [
        "- User's Chrome browser (requests mentioning Chrome, logged-in websites, existing tabs, or cookies): use `node_repl.js` with the bundled Browser plugin (`const agent = await setupBrowserRuntime()` imported from the latest installed directory under `~/.codex/plugins/cache/openai-bundled/browser/<version>/scripts/browser-client.mjs`; resolve the latest version dynamically at runtime and never hardcode a version).",
        '- Select the extension browser from `await agent.browsers.list()` where `type === "extension" && family === "chrome"`, open it via `await agent.browsers.get(id)`, and reuse `agent`, `browser`, and `tab` handles across steps in the same persistent `node_repl` session.',
        "- Do not use `cua_repl` to control Chrome (its desktop browser-access host is unavailable outside the ChatGPT app), and do not fall back to PowerShell, Python, or shell automation.",
      ].join("\n"),
    );
  }
  if (tools.nativeComputerUse) {
    sections.push(
      [
        '- Native desktop apps (such as Excel, Notepad, WeCom, or other local desktop windows): use official Computer Use (`cua_repl.js` or `node_repl.js` with `await import("@oai/sky")`). Reuse persistent handles across consecutive steps so windows are not repeatedly re-activated.',
      ].join("\n"),
    );
  }
  if (sections.length === 0) return "";
  return [
    "## Native browser and desktop automation",
    "",
    ...sections,
    "- Keep MX Code's `preview_*` tools for previewing local web pages or apps developed in MX Code, and prefer purpose-built MCP servers (such as database or FDL tools) over UI automation when available.",
    "- If the user explicitly names a specific tool or forbids a fallback (for example, only Chrome plugin or only built-in preview), follow their choice strictly and do not silently switch.",
    "- Always set a concise, user-facing `title` on `node_repl.js` and `cua_repl.js` calls, and emit screenshots at key visual milestones (for example via `await nodeRepl.emitImage(...)`) so the user can see live progress in chat.",
  ].join("\n");
}

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | MXCodeToolAvailability = true,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const tools = toolInstructions(availability);
  const nativeAutomation = nativeAutomationInstructions(availability);
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      t3CodeOrchestrationSections(availability.nativeSubagents).map((section, index) => [
        `t3_code_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    t3_code_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({ harness: "Codex", ...runtime }),
    },
    ...(tools ? { t3_code_tools: { kind: "application", value: tools } } : {}),
    ...(nativeAutomation
      ? { t3_code_native_automation: { kind: "application", value: nativeAutomation } }
      : {}),
  };
}

export function buildCodexAgentInstructionsContext(
  agentInstructions: ProviderAdapterV2RuntimePolicy["agentInstructions"],
): Record<string, V2TurnStartParams__AdditionalContextEntry> | undefined {
  const sections = buildAgentInstructionSections(agentInstructions);
  if (sections.length === 0) return undefined;
  return Object.fromEntries(
    sections.map((section, index) => [
      `t3_code_agent_instructions_${String(index + 1).padStart(2, "0")}`,
      { kind: "application" as const, value: section },
    ]),
  );
}
