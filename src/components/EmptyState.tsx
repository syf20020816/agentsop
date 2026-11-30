import { useMemo, useState } from "react";
import type { KnownSession, SopMeta } from "../types";
import { shortTime } from "../ui/format";

const AGENTS = [
  ["codex", "Codex"],
  ["claude-code", "Claude"],
] as const;

/** 空态：还没有运行，先选 Agent + 任务 + SOP 建一次绑定运行。 */
export function EmptyState(props: {
  agent: string;
  onAgent: (agent: string) => void;
  sessions: KnownSession[];
  sessionId: string;
  onSession: (id: string) => void;
  sops: SopMeta[];
  bindSop: string;
  onBindSop: (name: string) => void;
  onCreateTask: () => void;
  onCreateSop: () => void;
  onBindStart: () => void;
  /** 运行态通过「+」进入时提供：放弃新建绑定，返回当前运行。 */
  onCancel?: (() => void) | null;
}) {
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.sessions;
    return props.sessions.filter((s) =>
      `${s.title}\n${s.id}\n${s.repo}`.toLowerCase().includes(q),
    );
  }, [props.sessions, query]);

  return (
    <div className="empty">
      <div className="empty-title">开始一次运行</div>
      <div className="empty-sub">选 Agent 和任务，绑定后这条 SOP 只在这个任务里跑</div>

      <div className="field efield">
        <label>Agent</label>
        <div className="agent-chips">
          {AGENTS.map(([value, label]) => (
            <button
              key={value}
              className={`agent-chip ${props.agent === value ? "is-on" : ""}`}
              onClick={() => props.onAgent(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="field efield">
        <label>任务</label>
        {props.sessions.length > 5 && (
          <input
            className="input task-search"
            placeholder="搜索会话标题 / ID / 仓库"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {props.sessions.length === 0 ? (
          <div className="empty-hint">还没扫到会话；新建一个任务后会自动出现。</div>
        ) : visible.length === 0 ? (
          <div className="empty-hint">没有匹配「{query}」的会话。</div>
        ) : (
          <div className="task-list">
            {visible.map((s) => (
              <button
                key={s.id}
                className={`task-row ${props.sessionId === s.id ? "is-on" : ""}`}
                title={s.repo || s.id}
                onClick={() => props.onSession(s.id)}
              >
                <span className="task-title">{s.title || s.id.slice(0, 10)}</span>
                <span className="task-time">{shortTime(s.updated_at)}</span>
              </button>
            ))}
          </div>
        )}
        <button className="task-new" onClick={props.onCreateTask}>
          + 新建任务
        </button>
      </div>

      <div className="field efield">
        <label>SOP</label>
        {props.sops.length === 0 ? (
          <>
            <button className="sop-create" onClick={props.onCreateSop}>
              + 创建 SOP
            </button>
            <div className="hint">还没有 SOP，先建一条再绑定这个任务。</div>
          </>
        ) : (
          <select
            className="select"
            value={props.bindSop || props.sops[0]?.name || ""}
            onChange={(e) => props.onBindSop(e.target.value)}
          >
            {props.sops.map((s) => (
              <option key={s.name} value={s.name}>
                {s.title} · {s.nodes} 节点
              </option>
            ))}
          </select>
        )}
      </div>

      <button
        className="bind-start"
        disabled={!props.sessionId || props.sops.length === 0}
        onClick={props.onBindStart}
      >
        绑定并开始
      </button>
      {props.onCancel && (
        <button className="task-new" onClick={props.onCancel}>
          返回当前运行
        </button>
      )}
    </div>
  );
}
