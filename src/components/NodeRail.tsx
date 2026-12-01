import { useEffect, useRef } from "react";
import type { NodeView } from "../types";
import { railMeta, railSide } from "../ui/format";

export function NodeRail(props: {
  nodes: NodeView[];
  shownId?: string;
  onSelect: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  // j/k 或点击选中节点时，把当前行带进可视区（列表长时尤其需要）。
  useEffect(() => {
    if (!props.shownId) return;
    ref.current
      ?.querySelector<HTMLElement>(`.rail-row[data-sel="true"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [props.shownId]);

  return (
    <div className="rail" ref={ref}>
      {props.nodes.map((node) => (
        <button
          key={node.id}
          className="rail-row"
          data-s={node.status}
          data-sel={props.shownId === node.id}
          onClick={() => props.onSelect(node.id)}
        >
          <span className="dot" data-s={node.status}>
            <i />
          </span>
          <span className="rail-main">
            <span className="rail-title">{node.title}</span>
            <span className="rail-meta">{railMeta(node)}</span>
          </span>
          <span className="rail-side">{railSide(node)}</span>
        </button>
      ))}
    </div>
  );
}
