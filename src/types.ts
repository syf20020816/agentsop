export type Status =
  | "pending"
  | "ready"
  | "active"
  | "waiting_human"
  | "done"
  | "blocked"
  | "skipped"
  | "stale";

export interface Evidence {
  kind: string;
  label: string;
  path?: string;
  ts: string;
}

export interface NodeView {
  id: string;
  idx: string;
  title: string;
  type: "human" | "agent" | "auto";
  status: Status;
  agent?: string;
  retries: number;
  entered_at?: string;
  completed_at?: string;
  evidence: Evidence[];
  /** 会话里提前做过、流程还没走到时的产出痕迹（仅未完成节点有值）。 */
  pre_evidence?: Evidence[];
  pending_decision?: { question: string; since: string };
  default_prompt?: string;
  prompt?: string;
  blocking: boolean;
}

export interface Snapshot {
  run_id: string;
  sop: { name: string; title: string; version: number };
  run_status: "running" | "paused" | "completed" | "aborted";
  seq: number;
  current_node?: string | null;
  nodes: NodeView[];
  edges?: { from: string; to: string; kind: string }[];
  agent?: string | null;
  repo: string;
  bound_session?: string;
  active_session?: string | null;
  sessions: { id: string; node_id: string; bound: boolean; title?: string; agent?: string }[];
  known_sessions: KnownSession[];
  session_locked: boolean;
  updated_at: string;
}

export interface KnownSession {
  id: string;
  agent: string;
  title: string;
  repo: string;
  updated_at: string;
}

export interface SkillMeta {
  name: string;
  description: string;
  agent: string;
}

export interface SkillParam {
  flag: string;
  desc: string;
}

/** 节点 Prompt 引用的 /skill 的参数说明（⌘D 面板用）。 */
export interface SkillHelp {
  name: string;
  description: string;
  agent: string;
  section?: string | null;
  usage?: string | null;
  params: SkillParam[];
}

export interface SopNode {
  id: string;
  type: "human" | "agent" | "auto";
  title?: string;
  agent?: string;
  prompt?: string;
  default_prompt?: string;
  review?: boolean;
  blocking?: boolean;
  done?: { events?: string[]; artifacts?: string[]; timeout_sec?: number };
}

export interface SopDoc {
  sop: string;
  version: number;
  title?: string;
  entry: string;
  nodes: SopNode[];
  edges: { from: string; to: string; when?: string; kind?: string; max?: number }[];
  vars?: Record<string, string>;
}

export interface SopMeta {
  name: string;
  title: string;
  version: number;
  nodes: number;
}

/** 加载失败的 SOP 文件：面板要能告诉用户「文件在，但读不了、为什么」。 */
export interface BrokenSop {
  name: string;
  error: string;
}

export interface Bootstrap {
  version: string;
  port?: number;
  run?: Snapshot | null;
  runs: Snapshot[];
  sops: SopMeta[];
  broken_sops?: BrokenSop[];
}
