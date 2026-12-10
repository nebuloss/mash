// The shapes mash's API returns: crush's sessions and messages, passed
// through, plus mash's own (commands, models, processes, snapshots).

export interface Workspace {
  id: string;
  path: string;
}

export interface Session {
  id: string;
  title: string;
  parent_session_id?: string;
  is_busy?: boolean;
  created_at: number;
  updated_at: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
  todos?: Todo[];
  summary_message_id?: string;
}

export interface Todo {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  active_form?: string;
}

export interface TextPart { type: 'text'; data: { text: string } }
export interface Reasoning { thinking: string; started_at?: number; finished_at?: number }
export interface ReasoningPart { type: 'reasoning'; data: Reasoning }
export interface ToolCall { id: string; name: string; input: string; finished?: boolean }
export interface ToolCallPart { type: 'tool_call'; data: ToolCall }
export interface ToolResult {
  tool_call_id: string;
  content?: string;
  is_error?: boolean;
  metadata?: string;
  data?: string;
  mime_type?: string;
  /** Crush 1.0: the user ended it, not a failure. */
  outcome?: 'denied' | 'cancelled' | 'interrupted';
}
export interface ToolResultPart { type: 'tool_result'; data: ToolResult }
/** An attachment; mash replaces its bytes with where to fetch them. */
export interface Binary { path: string; mime: string; size?: number }
export interface BinaryPart { type: 'binary'; data: Binary }
export interface Finish { reason: string; message?: string; details?: string }
export interface FinishPart { type: 'finish'; data: Finish }
export interface ShellCommand { command?: string; output?: string; exit_code?: number }
export interface ShellCommandPart { type: 'shell_command'; data: ShellCommand }
export interface Report { label?: string; failed?: boolean; model?: string; output?: string }
export interface ReportPart { type: 'sub_agent_report'; data: Report }
export interface ImageURLPart { type: 'image_url'; data: { url: string } }

export type Part =
  | TextPart | ReasoningPart | ToolCallPart | ToolResultPart | BinaryPart
  | FinishPart | ShellCommandPart | ReportPart | ImageURLPart;

export type Role = 'user' | 'assistant' | 'tool' | 'system';

export interface Message {
  id: string;
  session_id: string;
  role: Role;
  parts?: Part[];
  model?: string;
  model_name?: string;
  created_at: number;
  updated_at?: number;
  /** Crush 1.0: the summary a compaction left in place of older messages. */
  is_summary_message?: boolean;
}

/** What the event stream sends first and whenever the projects change. */
export interface Snapshot {
  kind: 'snapshot';
  running: boolean;
  workspaces?: Workspace[];
  /** Per project, what each crush terminal shows: client id -> session id. */
  views?: Record<string, Record<string, string>>;
  /** Requests waiting for an answer: permissions, questions, GPG, SSH. */
  prompts?: PendingPrompt[];
  paused?: Pause[];
}

/** A request crush is waiting on, as the event stream or a snapshot gives it. */
export interface PendingPrompt {
  ws: string;
  type: string;
  data: unknown;
  at?: string;
}

export type GrantAction = 'allow' | 'allow_session' | 'deny';

export interface PermissionRequest {
  id: string;
  session_id: string;
  tool_call_id: string;
  tool_name: string;
  description?: string;
  action?: string;
  params?: unknown;
  path?: string;
  danger?: string;
}

export interface QuestionChoice { id: string; label: string; description?: string }

export interface QuestionItem {
  id: string;
  type: 'yes_no' | 'single_choice' | 'multi_choice' | 'free_text';
  label?: string;
  question: string;
  description?: string;
  choices?: QuestionChoice[];
}

export interface QuestionRequest {
  id: string;
  session_id: string;
  tool_call_id?: string;
  questions: QuestionItem[];
  confirm_title?: string;
  confirm_description?: string;
}

export interface QuestionAnswer {
  request_id: string;
  selected_ids?: string[];
  fill_in_text?: string;
  yes?: boolean;
}

export interface PinentryRequest {
  id: string;
  prompt?: string;
  kind?: 'passphrase' | 'pin';
  key?: { card_number?: string; key_id?: string; fingerprint?: string; holder?: string };
  retry_count?: number;
  error?: string;
}

export interface SSHRequest {
  id: string;
  prompt?: string;
  key_info?: string;
  kind?: 'password' | 'confirm' | 'touch';
  title?: string;
  message?: string;
}

export interface LiveEvent {
  kind: 'event';
  ws: string;
  type: string;
  op?: string;
  data?: (Session & Message & { session_id?: string }) | null;
}

export type CommandKind = 'builtin' | 'custom' | 'skill' | 'mcp';

export interface CommandArg { id: string; title?: string; description?: string; required?: boolean }

export interface Command {
  kind: CommandKind;
  id: string;
  name: string;
  description?: string;
  client_id?: string;
  args?: CommandArg[];
}

export interface Model {
  id: string;
  name: string;
  context_window?: number;
  efforts?: string[];
  default_effort?: string;
}

export interface Provider { id: string; name: string; models: Model[] }

export interface ChatModel {
  provider: string;
  model: string;
  name?: string;
  reasoning_effort?: string;
  context_window?: number;
}

/** A command crush runs: a process group in the project. */
export interface Proc {
  pid: number;
  argv: string[];
  start: number;
  suspended: boolean;
  count: number;
}

export type ProcAction = 'suspend' | 'resume' | 'stop';

/** Something the agent tells the user out of band: an error, a sign-in. */
export interface AgentEvent {
  type: string;
  error?: string;
  session_id?: string;
  session_title?: string;
  provider_id?: string;
  aws_sso_command?: string;
  aws_sso_url?: string;
}

/** What a process, or a command's processes together, take. */
export interface Usage {
  pid: number;
  ppid?: number;
  argv: string[];
  state?: string;
  /** Percent of one CPU. */
  cpu: number;
  rss: number;
  threads?: number;
  start: number;
}

/** A command crush runs, anywhere, with its processes. */
export interface SystemCommand extends Usage {
  cwd: string;
  suspended: boolean;
  procs: Usage[];
  /** The project it runs in, if open. */
  ws?: string;
}

/** The machine, crush, mash, and the commands crush runs. */
export interface SystemInfo {
  supported: boolean;
  host: {
    hostname: string;
    cpus: number;
    /** Percent of all CPUs. */
    cpu: number;
    mem_total: number;
    mem_avail: number;
    swap_total: number;
    swap_free: number;
    load: [number, number, number];
    uptime: number;
  };
  crush?: Usage;
  mash?: Usage;
  commands: SystemCommand[];
}

/** A chat mash holds paused. */
export interface Pause {
  sid: string;
  ws: string;
  path: string;
  /** For a subagent: its parent, which resumes it. */
  parent?: string;
  name?: string;
  at: number;
}
