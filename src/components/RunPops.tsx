import type { BrokenSop, Snapshot, SopMeta } from "../types";

/** 「我的 SOP」下拉：有活着的运行就继续，没有就新起一次；读失败的文件灰列在最后。 */
export function RunsPop(props: {
  sops: SopMeta[];
  brokenSops?: BrokenSop[];
  runs: Snapshot[];
  onLoadRun: (runId: string) => void;
  onStartRun: (sopName: string) => void;
}) {
  return (
    <div className="pop">
      <div className="pop-head">我的 SOP</div>
      {props.sops.map((sop) => {
        const latest = props.runs
          .filter((r) => r.sop.name === sop.name)
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
        const live = latest && (latest.run_status === "running" || latest.run_status === "paused");
        return (
          <button
            className="pop-item"
            key={sop.name}
            onClick={() => (live ? props.onLoadRun(latest.run_id) : props.onStartRun(sop.name))}
          >
            <span className={`dot ${live ? "running" : ""}`} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{sop.title}</span>
            <span className="meta">
              {live
                ? `${latest.nodes.filter((n) => n.status === "done").length}/${latest.nodes.length}`
                : `${sop.nodes} 节点`}
            </span>
          </button>
        );
      })}
      {(props.brokenSops ?? []).map((b) => (
        <div key={b.name} className="pop-item is-broken" title={b.error}>
          <span className="dot" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{b.name}</span>
          <span className="meta">读取失败</span>
        </div>
      ))}
    </div>
  );
}

/** 「更多」菜单：空态（无运行）时没有「状态目录」。 */
export function MoreMenu(props: {
  onCreateSop: () => void;
  onEditSop: (() => void) | null;
  onHelp: () => void;
  onStateDir: (() => void) | null;
}) {
  return (
    <div className="pop">
      <button className="pop-item" onClick={props.onCreateSop}>
        新建 SOP
      </button>
      {props.onEditSop && (
        <button className="pop-item" onClick={props.onEditSop}>
          编辑 SOP<span className="meta">⌘K</span>
        </button>
      )}
      {props.onStateDir && (
        <button className="pop-item" onClick={props.onStateDir}>
          状态目录
        </button>
      )}
      <button className="pop-item" onClick={props.onHelp}>
        快捷键<span className="meta">?</span>
      </button>
    </div>
  );
}
