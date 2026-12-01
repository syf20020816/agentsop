import type { NodeView } from "../types";

export type DecisionAction = "approve" | "reject" | "retry" | "allow_once";

/** 底部动作区：等确认 / 被拦截 / 超时三种决策，外加运行中的人工「标记完成」、已完成节点的「重启」和未开始节点的「切到此节点」。 */
export function DecisionBar(props: {
  node: NodeView | null;
  canDecide: boolean;
  onDecide: (action: DecisionAction) => void;
  onModify: () => void;
  onReject: () => void;
  onComplete: () => void;
  onRestart: () => void;
  onJump: () => void;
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

  // 已完成节点：允许重启重做，再次通过后继续后续流程（已完成的后续节点不重跑）。
  if (node?.status === "done") {
    return (
      <div className="decision">
        <button
          className="btn"
          title="重新打开这个节点；改完通过后停在下一个未完成的节点"
          onClick={props.onRestart}
        >
          重启此节点
        </button>
      </div>
    );
  }

  // 未开始节点：乱序推进，直接切过去做（原当前节点回到 pending，证据保留）。
  if (node?.status === "pending") {
    return (
      <div className="decision">
        <button
          className="btn"
          title="不等前面的节点，直接做这一步；完成后按 SOP 顺序继续"
          onClick={props.onJump}
        >
          切到此节点
        </button>
      </div>
    );
  }

  return null;
}
