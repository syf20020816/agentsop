import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SkillMeta } from "../types";

/** 匹配文本框尾部的 `/keyword`（行首或空白之后），用于 skill 补全。 */
const SLASH_RE = /(^|\s)\/([\w-]*)$/;

/** 默认 Prompt 输入框：输入 `/` 弹出本机 skill，选中后插入字面 `/skill-name `。 */
export function PromptField(props: {
  value: string;
  agent: string;
  placeholder?: string;
  autoFocus?: boolean;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [skills, setSkills] = useState<SkillMeta[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    let alive = true;
    invoke<SkillMeta[]>("list_skills", { agent: props.agent || null })
      .then((list) => {
        if (alive) setSkills(list);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [props.agent]);

  // 同名 skill 可能在多个 Agent 各装一份，只展示一条。
  const items = useMemo(() => {
    const q = query.toLowerCase();
    const seen = new Set<string>();
    return skills.filter((s) => {
      if (q && !s.name.toLowerCase().includes(q)) return false;
      if (seen.has(s.name)) return false;
      seen.add(s.name);
      return true;
    });
  }, [skills, query]);

  // 列表可滚动：键盘上下选择时把当前项带进可视区。
  useEffect(() => {
    if (!open) return;
    menuRef.current
      ?.querySelector<HTMLElement>(`.slash-item:nth-child(${active + 1})`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const insert = (name: string) => {
    const next = props.value.replace(SLASH_RE, (_m, lead: string) => `${lead}/${name} `);
    props.onChange(next);
    setOpen(false);
    ref.current?.focus();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || items.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + items.length) % items.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      insert(items[Math.min(active, items.length - 1)].name);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="slash-wrap">
      <textarea
        ref={ref}
        className="textarea"
        autoFocus={props.autoFocus}
        placeholder={props.placeholder}
        value={props.value}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          const v = e.target.value;
          props.onChange(v);
          const m = v.match(SLASH_RE);
          setQuery(m?.[2] ?? "");
          setActive(0);
          setOpen(!!m);
        }}
      />
      {open && items.length > 0 && (
        <div className="slash-menu" ref={menuRef}>
          {items.map((s, i) => (
            <button
              key={s.name}
              className={`slash-item ${i === active ? "is-on" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                insert(s.name);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="slash-name">/{s.name}</span>
              <span className="slash-desc">{s.description || s.agent}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
