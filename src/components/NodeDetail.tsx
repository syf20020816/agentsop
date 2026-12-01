import type { NodeView } from "../types";
import { STATUS_TEXT, statusChipClass } from "../ui/format";
import { ICON } from "../ui/icons";

/** 选中节点的详情：状态、待决问题、默认 Prompt、产物。 */
export function NodeDetail(props: {
  node: NodeView;
  onFill: () => void;
  onCopy: (text: string) => void;
}) {
  const { node } = props;
  return (
    <div className="detail">
      <div className="d-head">
        <span className="d-idx">{node.idx}</span>
        <span className="d-title">{node.title}</span>
      </div>
      <div className="d-status">
        <span className={statusChipClass(node.status)}>{STATUS_TEXT[node.status]}</span>
        {node.type === "human" ? <span>人工节点</span> : <span>{node.agent ?? "agent"}</span>}
        {node.retries > 0 && <span>· 第 {node.retries + 1} 次</span>}
      </div>

      {node.status === "waiting_human" && node.pending_decision && (
        <div className="card">
          <div className="card-head">
            <span className="lbl">待你决定</span>
          </div>
          <div className="q-text">{node.pending_decision.question}</div>
        </div>
      )}

      {node.status === "blocked" && (
        <div className="card">
          <div className="card-head">
            <span className="lbl">已拦截</span>
          </div>
          <div className="q-text">
            当前节点在等人确认，写操作被 PreToolUse 拦下。放行一次只影响本次调用。
          </div>
        </div>
      )}

      {node.default_prompt && node.type !== "human" && (
        <div className="card">
          <div className="card-head">
            <span className="lbl">默认 Prompt</span>
            <span className="card-acts">
              <button className="copy-btn" onClick={props.onFill}>
                填入
              </button>
              <button className="copy-btn" onClick={() => props.onCopy(node.default_prompt!)}>
                复制
              </button>
            </span>
          </div>
          <div className="prompt-text">{node.default_prompt}</div>
        </div>
      )}

      {node.evidence.length > 0 && (
        <div className="card">
          <div className="card-head">
            <span className="lbl">产物</span>
            <span className="card-count">{node.evidence.length}</span>
          </div>
          {node.evidence.slice(0, 2).map((ev, i) => (
            <div className="ev" key={`${ev.label}-${i}`}>
              <span style={{ width: 10, height: 10, color: "var(--as-text-3)" }}>{ICON.file}</span>
              <span className={`ev-name ${ev.kind === "artifact" ? "is-missing" : ""}`}>
                {ev.label}
              </span>
            </div>
          ))}
        </div>
      )}

      {(node.pre_evidence?.length ?? 0) > 0 && node.status !== "done" && (
        <div className="card">
          <div className="card-head">
            <span className="lbl">提前产出</span>
            <span className="card-count">{node.pre_evidence!.length}</span>
          </div>
          {node.pre_evidence!.slice(0, 2).map((ev, i) => (
            <div className="ev" key={`${ev.label}-${i}`}>
              <span style={{ width: 10, height: 10, color: "var(--as-text-3)" }}>{ICON.file}</span>
              <span className={`ev-name ${ev.kind === "artifact" ? "is-missing" : ""}`}>
                {ev.label}
              </span>
            </div>
          ))}
          <div className="hint">会话里已提前做过这个节点；到达后 Stop 会自动并入产物。</div>
        </div>
      )}

      {node.status === "pending" && (
        <div className="muted">这一步还没开始。当前节点完成后自动进入。</div>
      )}
    </div>
  );
}
