// Types shared by more than one file of the generate module

// The short names the SDK knows; the shell sends the one the user chose in Settings
export type Model = "haiku" | "sonnet" | "opus";

// What can go wrong inside a run, from the design's error table (cancelled added in step 2a)
export type AgentErrorKind =
    | "claude_code_unavailable"
    | "unexpected_tools"
    | "usage_limit"
    | "agent_failed"
    | "cancelled";

// Why an agent_failed request failed. The page shows its own text for each (web/src/ai.tsx);
// the message is only for the log. The shell adds timeout, and unreachable and server_error for
// failures it sees itself (mac/Sources/ExcalidrawApp/AIRequest.swift).
export type FailureReason =
    | "unreachable"
    | "server_error"
    | "overloaded"
    | "needs_credits"
    | "crashed"
    | "max_turns"
    | "memory_open"
    | "memory_save"
    | "unknown";

// How a request ended: an agent_failed always says why
export type Ending =
    | {
          outcome: "agent_failed";
          reason: FailureReason;
          message: string;
      }
    | {
          outcome: "done" | Exclude<AgentErrorKind, "agent_failed">;
          message: string;
      };
