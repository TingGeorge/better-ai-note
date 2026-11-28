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
