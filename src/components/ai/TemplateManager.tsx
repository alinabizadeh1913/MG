"use client";
import React, { useMemo, useRef, useState } from "react";
import { Copy, Plus, Search, Star, Trash2, Eye } from "lucide-react";
import type { AiKind } from "@/ai/types";
import { PRIVATE_MENTOR_TEMPLATE_ID, TEMPLATE_VARS, renderTemplate, type PromptTemplate } from "@/ai/templates";
import * as store from "@/db/ai";
import { useAi } from "./aiContext";
import { Btn, Chip, Empty, Field, Input, Modal, Select, TextArea, cx } from "./ui";

const SAMPLE: Record<string, string> = {
  student_name: "Alex", subject: "Biology", course: "BIO 101", student_level: "first-year university", depth: "deep", language: "English", terminology: "standard textbook terms",
  exam_type: "final exam", learning_objective: "understand the process", emphasize: "key mechanisms", avoid: "history", teaching_style: "Step-by-step",
  response_structure: "headings + review", question_count: "10", difficulty: "3 easy, 5 normal, 2 hard", question_types: "multiple_choice, true_false",
  choices_count: "4", exam_style: "university", additional_instructions: "Keep it concise.", page_range: "3-4",
};

export function TemplatePicker({
  kind,
  value,
  onChange,
  trailing,
}: {
  kind: AiKind;
  value: string;
  onChange: (id: string) => void;
  /** Extra controls (e.g. Custom prompt) — centered with Manage on the same row. */
  trailing?: React.ReactNode;
}) {
  const ai = useAi();
  const list = ai.templates[kind];
  const builtins = list.filter((t) => t.builtin), mine = list.filter((t) => !t.builtin);
  return (
    <Field label="Prompt template">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Prompt template">
            {mine.length > 0 && <optgroup label="Your templates">{mine.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
            <optgroup label="Built-in">{builtins.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
          </Select>
        </div>
        <Btn variant="soft" className="shrink-0 self-center" onClick={() => ai.openTemplates(kind)}>Manage</Btn>
        {trailing ? <div className="flex shrink-0 items-center self-center gap-2">{trailing}</div> : null}
      </div>
    </Field>
  );
}

export function TemplateManager({ kind, onClose }: { kind: AiKind; onClose: () => void }) {
  const ai = useAi();
  const list = ai.templates[kind];
  const defId = ai.settings.defaultTemplate[kind] || (kind === "lesson" && list.some((t) => t.id === PRIVATE_MENTOR_TEMPLATE_ID) ? PRIVATE_MENTOR_TEMPLATE_ID : list[0]?.id);
  const [sel, setSel] = useState<string>(defId);
  const [q, setQ] = useState("");
  const current = list.find((t) => t.id === sel) ?? list[0];
  const [draft, setDraft] = useState<PromptTemplate | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const editing = draft ?? current;
  const readOnly = !!editing?.builtin;

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return list.filter((t) => !n || `${t.name} ${t.description} ${t.category}`.toLowerCase().includes(n));
  }, [list, q]);
  const groups = useMemo(() => {
    const m = new Map<string, PromptTemplate[]>();
    for (const t of filtered) { const k = t.builtin ? `Built-in · ${t.category || "General"}` : `Yours · ${t.category || "General"}`; (m.get(k) ?? m.set(k, []).get(k)!).push(t); }
    return [...m.entries()].sort((a, b) => Number(!a[0].includes("Signature")) - Number(!b[0].includes("Signature")) || a[0].localeCompare(b[0]));
  }, [filtered]);

  const rendered = useMemo(() => (editing ? renderTemplate(editing.body, SAMPLE) : null), [editing]);
  const dirty = !!draft;

  const select = (id: string) => { setSel(id); setDraft(null); setConfirmDel(false); };
  const create = async () => {
    const t = await store.saveTemplate({ id: "", kind, name: "New template", description: "", category: "Custom", body: kind === "lesson" ? "Teach {{page_content}} in {{language}}.\n" : "Write {{question_count}} questions in {{language}} about {{page_content}}.\n" }, ai.scopeFor("templates"));
    await ai.reloadTemplates(); setSel(t.id); setDraft(null);
  };
  const duplicate = async () => {
    if (!editing) return;
    const t = await store.saveTemplate({ id: "", kind, name: `${editing.name} (copy)`, description: editing.description, category: editing.category || "Custom", body: editing.body }, ai.scopeFor("templates"));
    await ai.reloadTemplates(); setSel(t.id); setDraft(null);
  };
  const save = async () => {
    if (!draft || draft.builtin) return;
    if (!draft.name.trim() || !draft.body.trim()) return;
    await store.saveTemplate({ id: draft.id, kind, name: draft.name.trim(), description: draft.description, category: draft.category.trim(), body: draft.body });
    await ai.reloadTemplates(); setDraft(null);
  };
  const remove = async () => {
    if (!current || current.builtin) return;
    await store.deleteTemplate(current.id);
    if (ai.settings.defaultTemplate[kind] === current.id) await ai.updateSettings({ defaultTemplate: { [kind]: undefined } });
    await ai.reloadTemplates(); setConfirmDel(false); setSel(list.find((t) => t.id !== current.id)?.id ?? "");
  };
  const makeDefault = () => editing && ai.updateSettings({ defaultTemplate: { [kind]: editing.id } });
  const insertVar = (name: string) => {
    if (!editing || readOnly) return;
    const el = bodyRef.current;
    const body = editing.body;
    const s = el?.selectionStart ?? body.length, e = el?.selectionEnd ?? body.length;
    const next = body.slice(0, s) + `{{${name}}}` + body.slice(e);
    setDraft({ ...editing, body: next });
    requestAnimationFrame(() => { el?.focus(); const pos = s + name.length + 4; el?.setSelectionRange(pos, pos); });
  };
  const vars = TEMPLATE_VARS.filter((v) => v.kinds.includes(kind));

  return (
    <Modal wide title={kind === "lesson" ? "Lesson prompt templates" : "Quiz prompt templates"} onClose={onClose}
      footer={<>{dirty && <span className="me-auto text-[12px] text-amber-400">Unsaved changes</span>}<Btn onClick={onClose}>Close</Btn><Btn variant="primary" disabled={!dirty || readOnly || !draft?.name.trim() || !draft?.body.trim()} onClick={save}>Save template</Btn></>}>
      <div className="grid min-h-[420px] grid-cols-[230px_1fr] gap-4">
        <div className="flex min-h-0 flex-col gap-2">
          <div className="relative"><Search size={13} className="pointer-events-none absolute start-2.5 top-2.5 text-[rgb(var(--nm-dim))]" /><Input className="ps-7" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search templates" aria-label="Search templates" /></div>
          <Btn variant="soft" onClick={create}><Plus size={13} />New template</Btn>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pe-1">
            {groups.length === 0 && <div className="py-4 text-center text-[12px] text-[var(--mg-muted)]">No matches</div>}
            {groups.map(([g, ts]) => (
              <div key={g}>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[rgb(var(--nm-dim))]">{g}</div>
                {ts.map((t) => (
                  <button key={t.id} onClick={() => select(t.id)} className={cx("mb-1 flex w-full items-center gap-1.5 rounded-lg px-2 py-2 text-start text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]", t.id === current?.id ? "bg-[var(--mg-surface-2)] text-[var(--mg-text)]" : "text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)]")}>
                    <span className="min-w-0 flex-1 truncate" dir="auto">{t.name}</span>{t.id === defId && <Star size={11} className="shrink-0 fill-current text-[var(--mg-ember)]" aria-label="Default" />}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
        {!editing ? <Empty title="No template selected" /> : (
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {readOnly && <Chip>Built-in · read only</Chip>}
              <span className="flex-1" />
              <Btn size="sm" onClick={makeDefault} disabled={editing.id === defId}><Star size={12} />Set as default</Btn>
              <Btn size="sm" onClick={duplicate}><Copy size={12} />{readOnly ? "Duplicate to edit" : "Duplicate"}</Btn>
              {!readOnly && (confirmDel ? <><Btn size="sm" variant="danger" onClick={remove}>Confirm delete</Btn><Btn size="sm" onClick={() => setConfirmDel(false)}>Cancel</Btn></> : <Btn size="sm" variant="danger" onClick={() => setConfirmDel(true)}><Trash2 size={12} />Delete</Btn>)}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Name"><Input value={editing.name} disabled={readOnly} onChange={(e) => setDraft({ ...editing, name: e.target.value })} /></Field>
              <Field label="Category"><Input value={editing.category} disabled={readOnly} onChange={(e) => setDraft({ ...editing, category: e.target.value })} placeholder="e.g. Exam prep" /></Field>
            </div>
            <Field label="Description"><Input value={editing.description} disabled={readOnly} onChange={(e) => setDraft({ ...editing, description: e.target.value })} /></Field>
            <Field label="Prompt" hint="Write any instructions you like. Variables are replaced when you generate; your original text is never changed.">
              <TextArea ref={bodyRef} rows={9} value={editing.body} readOnly={readOnly} onChange={(e) => setDraft({ ...editing, body: e.target.value })} className="font-mono text-[12.5px]" />
            </Field>
            {!readOnly && (
              <div className="flex flex-wrap gap-1">
                {vars.map((v) => <button key={v.name} title={v.hint} onClick={() => insertVar(v.name)} className="rounded-md bg-[var(--mg-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--mg-muted)] hover:text-[var(--mg-text)]">{`{{${v.name}}}`}</button>)}
              </div>
            )}
            {rendered && rendered.unknown.length > 0 && <div className="text-[12px] text-amber-400">Unknown variable{rendered.unknown.length > 1 ? "s" : ""}: {rendered.unknown.map((u) => `{{${u}}}`).join(", ")} (they will be sent as plain text).</div>}
            <div>
              <div className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-[var(--mg-muted)]"><Eye size={12} />Preview with sample values</div>
              <pre dir="auto" className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--mg-bg)] p-2.5 text-[12px] text-[var(--mg-muted)]">{rendered?.text}</pre>
              <div className="mt-1 text-[11px] text-[rgb(var(--nm-dim))]">{"{{page_content}}"} stands for the selected pages, which are always sent separately as clearly-marked source material.</div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
