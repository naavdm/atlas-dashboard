import { z } from "zod";

// The browser can select an existing project. It cannot supply network,
// credential, folder, runtime or session details.
export const agentSelection = z.strictObject({
  project: z.uuid(),
  name: z.string().min(1).max(48),
});
export type AgentSelection = z.infer<typeof agentSelection>;
export type AgentStatus =
  | { state: "matched"; maxMinutes: number }
  | { state: "unavailable" | "access" | "identity" | "receipts" | "controls" | "target" };
export type AgentCheck = AgentStatus & { at: number };

export function explainAgent(result: AgentStatus) {
  switch (result.state) {
    case "matched":
      return (
        "The agent confirmed this project and session. Up to " +
        result.maxMinutes +
        (result.maxMinutes === 1 ? " minute" : " minutes") +
        " per request."
      );
    case "access":
      return "The agent refused access. Check the private key for this connection.";
    case "identity":
      return "The agent profile didn’t match. Check the selected profile before sending work.";
    case "receipts":
      return "This agent didn’t confirm session tracking and delivery receipts.";
    case "controls":
      return "The agent didn’t confirm project restrictions, a time limit and stop controls.";
    case "target":
      return "This project folder and session weren’t confirmed together. Check the original session and project settings.";
    case "unavailable":
      return "Couldn’t verify the agent. Check that the local service is running and try again.";
  }
}
