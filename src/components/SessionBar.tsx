export function SessionBar(props: {
  bound?: string;
  locked: boolean;
  options: { id: string; title: string; agent: string }[];
  /** 最近在非绑定会话里的活动；面板据此提示「改绑过去」。 */
  activeSession?: string | null;
  activeTitle?: string;
  onChange: (sessionId: string, force: boolean) => void;
  onNew: () => void;
  onUnbind: () => void;
}) {
  const active = props.activeSession && props.activeSession !== props.bound;
  return (
    <div className="sessionbar">
      <div className="sb-row">
        <span className="sb-label">会话</span>
        <select
          className="sb-select"
          value={props.bound ?? ""}
          disabled={props.options.length === 0}
          title={
            props.locked
              ? "切换会话：已绑定的会话切回它自己的运行；未绑定的会话回到绑定界面重新选 SOP"
              : "把这个 SOP 绑定到某个任务；开始推进后 hook 自动接入"
          }
          onChange={(e) => props.onChange(e.target.value, false)}
        >
          <option value="">未绑定</option>
          {props.options.map((s) => (
            <option key={s.id} value={s.id} title={`${s.agent || "agent"} · ${s.id}`}>
              {s.title || `${s.agent || "会话"} · ${s.id.slice(0, 8)}…`}
            </option>
          ))}
        </select>
        <button className="sb-plus" title="新建一次绑定：回到初始绑定界面选会话和 SOP" onClick={props.onNew}>
          +
        </button>
        {props.bound && (
          <button
            className="sb-plus sb-minus"
            title="解除绑定：hook 不再驱动这次运行，进度保留"
            onClick={props.onUnbind}
          >
            −
          </button>
        )}
      </div>
      {active && (
        <button
          className="sb-rebind"
          title="Hook 检测到你在这个会话里活动；改绑后只有它能推进 SOP"
          onClick={() => props.onChange(props.activeSession!, true)}
        >
          正在「{props.activeTitle || props.activeSession!.slice(0, 8)}」里活动 · 改绑
        </button>
      )}
    </div>
  );
}
