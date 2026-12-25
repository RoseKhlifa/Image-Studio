// Placeholder: the agent package replaces this with the 「先连上助手服务」 sheet (design v3 phone-agent-setup.png).
import { useStudioStore } from "../../../../state/studioStore";

export function openAgentSetup() {
  useStudioStore.getState().openUpstreamConfig("app");
}
