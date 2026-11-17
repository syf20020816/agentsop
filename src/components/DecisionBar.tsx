import type { NodeView } from "../types";

export type DecisionAction = "approve" | "reject" | "retry" | "allow_once";

/** 底部动作区：等确认 / 被拦截 / 超时三种决策，外加运行中的人工「标记完成」。 */
export function DecisionBar(props: {
  node: NodeView | null;
  canDecide: boolean;
  onDecide: (action: DecisionAction) => void;
  onModify: () => void;
  onReject: () => void;
  onComplete: () => void;
}) {
  const { node } = props;
  if (props.canDecide && node) {
    return (
      <div className="decision">
        {node.status === "waiting_human" ? (
          <>
            <button className="btn primary" title="S" onClick={() => props.onDecide("approve")}>
              通过
            </button>
            <button className="btn" title="X · 在 Codex 侧会话里改" onClick={props.onModify}>
              修改
            </button>
            <button className="btn danger" title="Z" onClick={props.onReject}>
              打回
            </button>
          </>
        ) : node.status === "blocked" ? (
          <>
            <button className="btn primary" onClick={() => props.onDecide("allow_once")}>
              允许一次
            </button>
            <button className="btn" onClick={() => props.onDecide("retry")}>
              重试
            </button>
          </>
        ) : (
          // 超时（stale）：Agent 没了动静，人只能重新开始这个节点。
          <button className="btn primary" onClick={() => props.onDecide("retry")}>
            重试
          </button>
        )}
      </div>
    );
  }

  if (node?.status === "active") {
    return (
      <div className="decision">
        <button className="btn" onClick={props.onComplete}>
          标记完成
        </button>
      </div>
    );
  }

  return null;
}
