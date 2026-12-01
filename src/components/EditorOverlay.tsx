import type { SopDoc, SopNode } from "../types";
import { ICON } from "../ui/icons";
import { PromptField } from "./PromptField";

export function EditorOverlay(props: {
  doc: SopDoc;
  creating: boolean;
  agent: string;
  index: number;
  onChange: (doc: SopDoc) => void;
  onIndex: (idx: number) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const node = props.doc.nodes[props.index];
  const patch = (fields: Partial<SopNode>) => {
    const nodes = props.doc.nodes.map((n, i) => (i === props.index ? { ...n, ...fields } : n));
    props.onChange({ ...props.doc, nodes });
  };
  const patchDone = (fields: Partial<NonNullable<SopNode["done"]>>) => {
    patch({ done: { ...(node.done ?? {}), ...fields } });
  };

  const addNode = () => {
    const nodes = props.doc.nodes;
    const used = new Set(nodes.map((n) => n.id));
    let n = nodes.length + 1;
    while (used.has(`node_${n}`)) n += 1;
    const id = `node_${n}`;
    const prev = nodes[props.index] ?? nodes[nodes.length - 1];
    const edges = [...(props.doc.edges ?? [])];
    if (prev) edges.push({ from: prev.id, to: id, kind: "normal" });
    props.onChange({
      ...props.doc,
      nodes: [
        ...nodes,
        { id, type: "agent", title: "新节点", done: { events: ["Stop"], artifacts: [] } },
      ],
      edges,
    });
    props.onIndex(nodes.length);
  };

  const deleteNode = () => {
    if (props.doc.nodes.length <= 1 || !node) return;
    const nodes = props.doc.nodes.filter((_, i) => i !== props.index);
    const edges = (props.doc.edges ?? []).filter((e) => e.from !== node.id && e.to !== node.id);
    const entry = props.doc.entry === node.id ? nodes[0].id : props.doc.entry;
    props.onChange({ ...props.doc, nodes, edges, entry });
    props.onIndex(Math.min(props.index, nodes.length - 1));
  };

  return (
    <div className="overlay">
      <div className="overlay-head">
        <span className="overlay-title">{props.creating ? "新建 SOP" : "编辑 SOP"}</span>
        <button className="icon-btn" onClick={props.onClose}>
          {ICON.close}
        </button>
      </div>
      <div className="overlay-body">
        <div className="field">
          <label>SOP 名称</label>
          <input
            className="input"
            value={props.doc.sop}
            onChange={(e) => props.onChange({ ...props.doc, sop: e.target.value })}
          />
          <div className="hint">同时作为文件名，列表里显示这个名字。</div>
        </div>

        <div className="field">
          <label>节点</label>
          <div className="node-picker">
            <select
              className="select"
              value={props.index}
              onChange={(e) => props.onIndex(Number(e.target.value))}
            >
              {props.doc.nodes.map((n, i) => (
                <option key={n.id} value={i}>
                  {String(i + 1).padStart(2, "0")} {n.title || n.id}
                </option>
              ))}
            </select>
            <button className="node-btn" title="新建节点" onClick={addNode}>
              +
            </button>
            <button
              className="node-btn danger"
              title="删除当前节点"
              disabled={props.doc.nodes.length <= 1}
              onClick={deleteNode}
            >
              −
            </button>
          </div>
        </div>

        {node && (
          <>
            <div className="row2">
              <div className="field">
                <label>ID</label>
                <input
                  className="input"
                  value={node.id}
                  onChange={(e) => patch({ id: e.target.value })}
                />
              </div>
              <div className="field">
                <label>类型</label>
                <select
                  className="select"
                  value={node.type}
                  onChange={(e) => patch({ type: e.target.value as SopNode["type"] })}
                >
                  <option value="agent">agent</option>
                  <option value="human">human</option>
                  <option value="auto">auto</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label>节点名称</label>
              <input
                className="input"
                value={node.title ?? ""}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Agent</label>
              <select
                className="select"
                value={node.agent ?? ""}
                onChange={(e) => patch({ agent: e.target.value })}
              >
                <option value="">未指定</option>
                <option value="codex">Codex</option>
                <option value="claude-code">Claude Code</option>
                {node.agent &&
                  !["codex", "claude-code"].includes(node.agent) && (
                    <option value={node.agent}>{node.agent}</option>
                  )}
              </select>
            </div>

            <div className="field">
              <label>默认 Prompt</label>
              <PromptField
                value={node.default_prompt ?? ""}
                agent={node.agent || props.agent}
                placeholder="/analysis 分析 docs/interview.md"
                onChange={(v) => patch({ default_prompt: v })}
              />
              <div className="hint">节点轮转时自动填入；输入 / 可调用本机 skill。</div>
            </div>

            <div className="field">
              <label>完成条件 · 事件</label>
              <input
                className="input"
                placeholder="Stop, SubagentStop"
                value={(node.done?.events ?? []).join(", ")}
                onChange={(e) =>
                  patchDone({
                    events: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
              />
            </div>

            <div className="field">
              <label>完成条件 · 产物</label>
              <input
                className="input"
                placeholder="docs/prd.md"
                value={(node.done?.artifacts ?? []).join(", ")}
                onChange={(e) =>
                  patchDone({
                    artifacts: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
              />
            </div>

            <div className="row2">
              <label className="sc-row">
                <span>需人工复核</span>
                <input
                  type="checkbox"
                  checked={!!node.review}
                  onChange={(e) => patch({ review: e.target.checked })}
                />
              </label>
              <label className="sc-row">
                <span>等待时拦截</span>
                <input
                  type="checkbox"
                  checked={!!node.blocking}
                  onChange={(e) => patch({ blocking: e.target.checked })}
                />
              </label>
            </div>
          </>
        )}
      </div>
      <div className="overlay-foot">
        <span className="hint">
          {props.creating ? "保存后会出现在绑定里的 SOP 列表" : "保存后立即生效，进行中的运行也同步"}
        </span>
        <button className="btn primary" style={{ flex: "none", padding: "0 12px" }} onClick={props.onSave}>
          {props.creating ? "创建" : "保存"}
        </button>
      </div>
    </div>
  );
}
