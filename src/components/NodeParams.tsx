import type { NodeView, SkillHelp } from "../types";

/** ⌘D 节点参数面板：占位与节点列表相同，按 CLI `-h` 的样子列出 Skill 参数约定。 */
export function NodeParams(props: {
  node: NodeView;
  help: SkillHelp | null;
  loading: boolean;
  onClose: () => void;
}) {
  const { node, help, loading } = props;
  const prompt = (node.default_prompt ?? node.prompt ?? "").trim();
  const hasSkillRef = /(?:^|\s)\/[^\s/]/.test(prompt);

  return (
    <div className="rail params">
      <div className="params-head">
        <span className="params-cmd">{help ? `/${help.name} -h` : "skill -h"}</span>
        <button className="params-back" onClick={props.onClose}>
          ⌘D 返回
        </button>
      </div>
      {loading ? (
        <div className="params-empty">正在读取 SKILL.md…</div>
      ) : !help ? (
        <div className="params-empty">
          {hasSkillRef
            ? "没找到对应的 SKILL.md，或该节点 Prompt 没有引用本机已安装的 /skill。"
            : "这个节点的 Prompt 没有引用 /skill，没有可查看的参数。"}
        </div>
      ) : (
        <>
          {help.description && <div className="params-desc">{help.description}</div>}
          {help.usage && <div className="params-usage">{help.usage}</div>}
          {help.params.length > 0 ? (
            <>
              {help.section && <div className="params-section">{help.section}</div>}
              <div className="params-list">
                {help.params.map((p, i) => (
                  <div className="params-row" key={`${p.flag}-${i}`}>
                    <span className="params-flag">{p.flag}</span>
                    <span className="params-text">{p.desc}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="params-empty">这个 SKILL 没有参数约定表，按 Prompt 里的占位符直接传入。</div>
          )}
        </>
      )}
    </div>
  );
}
