"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ClipboardList,
  Compass,
  Layers,
  Map as MapIcon,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import * as store from "@/db/ai";
import { pageRangeLabel } from "@/ai/promptBuilder";
import { useAi } from "./aiContext";
import { AiModalLayer, Btn, Chip, Input, Spinner, cx } from "./ui";

function groupKey(result: store.ResultSummary): string {
  const anchor = Number(result.anchorPage ?? result.meta?.anchorPage);
  if (result.filePath && Number.isSafeInteger(anchor) && anchor > 0) {
    return `owner:${result.kind}:${result.filePath}:${anchor}`;
  }
  if (result.groupId) return result.groupId;
  return `legacy:${result.kind}:${result.filePath ?? "no-file"}:${[...result.pages].sort((a, b) => a - b).join(",")}`;
}

function ownerPage(result: store.ResultSummary): number | null {
  const anchor = Number(result.anchorPage ?? result.meta?.anchorPage);
  if (Number.isSafeInteger(anchor) && anchor > 0) return anchor;
  const first = result.pages.find((p) => Number.isSafeInteger(p) && p > 0);
  return first ?? null;
}

type ResultGroup = {
  id: string;
  items: store.ResultSummary[];
  pages: number[];
  fileName: string | null;
  updatedAt: number;
};

type PageIndexRow = {
  page: number;
  lessons: store.ResultSummary[];
  quizzes: store.ResultSummary[];
  updatedAt: number;
};

/** Survives LibraryView unmount so Lesson/Quiz sub-tab does not reset when leaving Saved. */
let persistedLibraryKind: "lesson" | "quiz" = "lesson";
try {
  const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("margyn-ai-library-kind") : null;
  if (raw === "lesson" || raw === "quiz") persistedLibraryKind = raw;
} catch { /* ignore */ }

export function LibraryView() {
  const ai = useAi();
  const [kind, setKindState] = useState<"lesson" | "quiz">(persistedLibraryKind);
  const setKind = useCallback((next: "lesson" | "quiz") => {
    persistedLibraryKind = next;
    setKindState(next);
    try { sessionStorage.setItem("margyn-ai-library-kind", next); } catch { /* ignore */ }
  }, []);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<store.ResultSummary[]>([]);
  const [itemsScope, setItemsScope] = useState("");
  const [loading, setLoading] = useState(true);
  const [docItems, setDocItems] = useState<store.ResultSummary[]>([]);
  const [docLoading, setDocLoading] = useState(true);
  const [docScope, setDocScope] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [expandedPages, setExpandedPages] = useState<Record<number, boolean>>({});
  const [del, setDel] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pageDeleteTarget, setPageDeleteTarget] = useState<{
    filePath: string;
    fileName: string | null;
    page: number;
    lessonCount: number;
    quizCount: number;
  } | null>(null);
  const [pageDeletePhrase, setPageDeletePhrase] = useState("");
  const [pageDeleteBusy, setPageDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [busySave, setBusySave] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const docSeq = useRef(0);

  const load = useCallback(async (query: string) => {
    const requestId = ++requestSeq.current;
    const filePath = ai.filePath;
    setLoading(true);
    const scopeKey = JSON.stringify([filePath, ai.currentPage, kind]);
    try {
      if (!filePath || ai.currentPage < 1) {
        if (requestId === requestSeq.current) {
          setItems([]);
          setItemsScope(scopeKey);
        }
        return;
      }
      const rows = await store.listResults({
        filePath,
        pageNumber: ai.currentPage,
        kind,
        q: query,
        limit: 200,
        offset: 0,
      });
      if (requestId === requestSeq.current) {
        setItems(rows);
        setItemsScope(scopeKey);
      }
    } finally {
      if (requestId === requestSeq.current) setLoading(false);
    }
  }, [ai.filePath, ai.currentPage, kind]);

  /** Full document index for both Lessons and Quizzes, independent of the selected tab/search. */
  const loadDocIndex = useCallback(async () => {
    const requestId = ++docSeq.current;
    const filePath = ai.filePath;
    setDocLoading(true);
    const scopeKey = JSON.stringify([filePath, "document-index"]);
    try {
      if (!filePath) {
        if (requestId === docSeq.current) {
          setDocItems([]);
          setDocScope(scopeKey);
        }
        return;
      }
      const [lessons, quizzes] = await Promise.all([
        store.listResults({ filePath, kind: "lesson", limit: 200, offset: 0 }),
        store.listResults({ filePath, kind: "quiz", limit: 200, offset: 0 }),
      ]);
      if (requestId === docSeq.current) {
        setDocItems([...lessons, ...quizzes]);
        setDocScope(scopeKey);
      }
    } finally {
      if (requestId === docSeq.current) setDocLoading(false);
    }
  }, [ai.filePath]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(q); }, q ? 220 : 0);
    return () => {
      clearTimeout(timer);
      requestSeq.current += 1;
    };
  }, [q, load]);

  useEffect(() => {
    void loadDocIndex();
    return () => { docSeq.current += 1; };
  }, [loadDocIndex]);

  const activeScope = JSON.stringify([ai.filePath, ai.currentPage, kind]);
  const isScopeLoading = loading || itemsScope !== activeScope;
  const isDocLoading = docLoading || docScope !== JSON.stringify([ai.filePath, "document-index"]);

  const groups = useMemo<ResultGroup[]>(() => {
    if (itemsScope !== activeScope) return [];
    const map = new Map<string, ResultGroup>();
    for (const result of items) {
      const id = groupKey(result);
      let group = map.get(id);
      if (!group) {
        group = { id, items: [], pages: [], fileName: result.fileName, updatedAt: result.updatedAt };
        map.set(id, group);
      }
      group.items.push(result);
      group.updatedAt = Math.max(group.updatedAt, result.updatedAt);
      if (!group.fileName && result.fileName) group.fileName = result.fileName;
      for (const page of result.pages) if (!group.pages.includes(page)) group.pages.push(page);
    }
    return [...map.values()]
      .map((group) => ({
        ...group,
        pages: group.pages.sort((a, b) => a - b),
        items: group.items.sort((a, b) => b.updatedAt - a.updatedAt),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [items, itemsScope, activeScope]);

  const pageIndex = useMemo<PageIndexRow[]>(() => {
    const map = new Map<number, PageIndexRow>();
    for (const result of docItems) {
      const page = ownerPage(result);
      if (page == null) continue;
      let row = map.get(page);
      if (!row) {
        row = { page, lessons: [], quizzes: [], updatedAt: result.updatedAt };
        map.set(page, row);
      }
      if (result.kind === "lesson") row.lessons.push(result);
      else if (result.kind === "quiz") row.quizzes.push(result);
      row.updatedAt = Math.max(row.updatedAt, result.updatedAt);
    }
    for (const row of map.values()) {
      row.lessons.sort((a, b) => b.updatedAt - a.updatedAt);
      row.quizzes.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return [...map.values()].sort((a, b) => a.page - b.page);
  }, [docItems]);

  const pageStats = useMemo(() => {
    let lessons = 0;
    let quizzes = 0;
    for (const row of pageIndex) {
      lessons += row.lessons.length;
      quizzes += row.quizzes.length;
    }
    return { pages: pageIndex.length, lessons, quizzes };
  }, [pageIndex]);

  const remove = async (id: string) => {
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await store.deleteResult(id);
      setDel(null);
      setItems((current) => current.filter((item) => item.id !== id));
      setDocItems((current) => current.filter((item) => item.id !== id));
      await Promise.all([load(q), loadDocIndex()]);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Could not delete this saved item.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const beginPageDelete = (row: PageIndexRow) => {
    if (!ai.filePath || (!row.lessons.length && !row.quizzes.length)) return;
    setDel(null);
    setDeleteError("");
    setPageDeletePhrase("");
    setPageDeleteTarget({
      filePath: ai.filePath,
      fileName: docItems.find((item) => item.filePath === ai.filePath)?.fileName ?? null,
      page: row.page,
      lessonCount: row.lessons.length,
      quizCount: row.quizzes.length,
    });
  };

  const pageDeleteConfirmPhrase = pageDeleteTarget ? `DELETE PAGE ${pageDeleteTarget.page}` : "";

  const runPageDelete = async () => {
    const target = pageDeleteTarget;
    if (!target || pageDeletePhrase.trim() !== `DELETE PAGE ${target.page}`) return;
    setPageDeleteBusy(true);
    setDeleteError("");
    try {
      const deletedIds = await store.deleteResultsForPage(target.filePath, target.page);
      const gone = new Set(deletedIds);
      setItems((current) => current.filter((item) => !gone.has(item.id)));
      setDocItems((current) => current.filter((item) => !gone.has(item.id)));
      setPageDeleteTarget(null);
      setPageDeletePhrase("");
      await Promise.all([load(q), loadDocIndex()]);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Could not clear this page's saved content.");
    } finally {
      setPageDeleteBusy(false);
    }
  };

  const toggleGroup = (id: string) =>
    setExpanded((current) => ({ ...current, [id]: !current[id] }));
  const togglePage = (page: number) =>
    setExpandedPages((current) => ({ ...current, [page]: !current[page] }));

  const openResult = (id: string, resultKind: "lesson" | "quiz") => {
    ai.openResult(id, resultKind);
  };

  const saveResult = async (id: string) => {
    setBusySave(id);
    try {
      await store.promoteToSaved(id);
      await Promise.all([load(q), loadDocIndex()]);
    } finally {
      setBusySave(null);
    }
  };

  const Icon = kind === "lesson" ? BookOpen : ClipboardList;
  const noun = kind === "lesson" ? "lesson" : "quiz set";

  return (
    <div className="space-y-3 p-3">
      <div
        className="flex rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-1"
        role="tablist"
        aria-label="Saved AI content type"
      >
        <button
          type="button"
          role="tab"
          aria-selected={kind === "lesson"}
          onClick={() => setKind("lesson")}
          className={cx(
            "flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-[12px] font-semibold transition-colors",
            kind === "lesson"
              ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.14)] text-[var(--mg-accent)]"
              : "border-transparent text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]",
          )}
        >
          <BookOpen size={14} />
          Lesson
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={kind === "quiz"}
          onClick={() => setKind("quiz")}
          className={cx(
            "flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-[12px] font-semibold transition-colors",
            kind === "quiz"
              ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.14)] text-[var(--mg-accent)]"
              : "border-transparent text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]",
          )}
        >
          <ClipboardList size={14} />
          Quiz
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] px-3 py-2">
        <span className="text-[11px] text-[var(--mg-muted)]">
          {pageStats.lessons + pageStats.quizzes} saved item(s) across {pageStats.pages} page(s) in this document.
        </span>
        <span className="ms-auto text-[10.5px] text-[var(--mg-muted)]">
          Bulk deletion is available one page at a time.
        </span>
      </div>

      {(del || pageDeleteTarget) && (
        <AiModalLayer
          onClose={deleteBusy || pageDeleteBusy ? undefined : () => { setDel(null); setPageDeleteTarget(null); setPageDeletePhrase(""); setDeleteError(""); }}
          closeOnBackdrop={!(deleteBusy || pageDeleteBusy)}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="saved-delete-title" className="w-full max-w-[min(100%,24rem)] overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] shadow-2xl">
            {del ? (
              <>
                <div className="border-b border-[var(--mg-border)] px-5 py-4">
                  <div id="saved-delete-title" className="text-[14px] font-semibold text-[var(--mg-text)]">
                    Delete this {noun}?
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--mg-muted)]">This item and its attached data will be permanently removed.</div>
                </div>
                {deleteError && <p role="alert" className="px-5 pt-3 text-[11px] text-red-400">{deleteError}</p>}
                <div className="flex justify-end gap-2 border-t border-[var(--mg-border)] px-5 py-3">
                  <Btn size="sm" disabled={deleteBusy} onClick={() => { setDel(null); setDeleteError(""); }}>Cancel</Btn>
                  <Btn size="sm" variant="danger" disabled={deleteBusy} onClick={() => void remove(del)}>
                    {deleteBusy ? <Spinner /> : <Trash2 size={12} />}
                    Confirm delete
                  </Btn>
                </div>
              </>
            ) : pageDeleteTarget ? (
              <>
                <div className="border-b border-[var(--mg-border)] px-5 py-4">
                  <div id="saved-delete-title" className="text-[14px] font-semibold text-[var(--mg-text)]">
                    Delete all Saved content on Page {pageDeleteTarget.page}?
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--mg-muted)]">
                    Every Lesson and Quiz attached to this page in {pageDeleteTarget.fileName || "this document"} will be removed. Other pages and documents will remain untouched.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Chip tone="accent">{pageDeleteTarget.lessonCount} lessons</Chip>
                    <Chip tone="ok">{pageDeleteTarget.quizCount} quizzes</Chip>
                  </div>
                </div>
                <div className="space-y-2.5 px-5 py-4">
                  <p className="text-[11px] text-[var(--mg-muted)]">
                    To confirm, type <code className="rounded bg-[var(--mg-bg)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--mg-text)]">{pageDeleteConfirmPhrase}</code>.
                  </p>
                  <Input
                    value={pageDeletePhrase}
                    onChange={(e) => setPageDeletePhrase(e.target.value)}
                    placeholder={pageDeleteConfirmPhrase}
                    className="font-mono text-[12px]"
                    autoFocus
                  />
                  {deleteError && <p role="alert" className="text-[11px] text-red-400">{deleteError}</p>}
                </div>
                <div className="flex justify-end gap-2 border-t border-[var(--mg-border)] px-5 py-3">
                  <Btn size="sm" disabled={pageDeleteBusy} onClick={() => { setPageDeleteTarget(null); setPageDeletePhrase(""); setDeleteError(""); }}>Cancel</Btn>
                  <Btn size="sm" variant="danger" disabled={pageDeleteBusy || pageDeletePhrase.trim() !== pageDeleteConfirmPhrase} onClick={() => void runPageDelete()}>
                    {pageDeleteBusy ? <Spinner /> : <Trash2 size={12} />}
                    Delete page content
                  </Btn>
                </div>
              </>
            ) : null}
          </div>
        </AiModalLayer>
      )}

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            size={14}
            className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--mg-muted)]"
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={
              ai.filePath
                ? "Search saved items on this page…"
                : "Open a PDF to browse saved work"
            }
            className="ps-8"
            aria-label="Search saved lessons and quizzes"
          />
        </div>
        {ai.currentPage > 0 && (
          <Chip tone="accent" title="Current PDF page">
            Page {ai.currentPage}
          </Chip>
        )}
      </div>

      {/* ── Document-wide index ───────────────────────────────────────── */}
      <section className="overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)]">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--mg-border)] px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--mg-muted)]">
              <MapIcon size={12} className="text-[var(--mg-accent)]" />
              Across this document
            </div>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-[rgb(var(--nm-dim))]">
              Each page groups its Lessons and Quizzes. You can open items individually or clear all saved AI content from one page at a time.
            </p>
          </div>
          {!isDocLoading && pageStats.pages > 0 && (
            <div className="flex shrink-0 flex-wrap justify-end gap-1">
              <Chip>{pageStats.pages} page{pageStats.pages === 1 ? "" : "s"}</Chip>
              <Chip tone="accent">
                {pageStats.lessons} lesson{pageStats.lessons === 1 ? "" : "s"}
              </Chip>
              <Chip tone="ok">
                {pageStats.quizzes} quiz{pageStats.quizzes === 1 ? "" : "zes"}
              </Chip>
            </div>
          )}
        </header>

        {isDocLoading ? (
          <div className="flex justify-center py-8 text-[var(--mg-muted)]">
            <Spinner />
          </div>
        ) : !ai.filePath ? (
          <div className="m-3 rounded-xl border border-dashed border-[var(--mg-border)] bg-[var(--mg-bg)]/60 px-4 py-8">
            <div className="mx-auto flex max-w-[280px] flex-col items-center text-center">
              <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] text-[var(--mg-muted)] shadow-sm">
                <FileGlyph />
              </span>
              <div className="text-[13px] font-semibold text-[var(--mg-text)]">No document open</div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--mg-muted)]">
                Open a PDF or project to map which pages already have lessons and quizzes across the whole file.
              </p>
            </div>
          </div>
        ) : pageIndex.length === 0 ? (
          <div className="m-3 rounded-xl border border-dashed border-[rgb(var(--nm-accent)/0.28)] bg-[rgb(var(--nm-accent)/0.04)] px-4 py-8">
            <div className="mx-auto flex max-w-[300px] flex-col items-center text-center">
              <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[rgb(var(--nm-accent)/0.12)] text-[var(--mg-accent)]">
                <Compass size={22} strokeWidth={1.75} />
              </span>
              <div className="text-[13px] font-semibold text-[var(--mg-text)]">
                {kind === "lesson" ? "No lessons mapped yet" : "No quizzes mapped yet"}
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--mg-muted)]">
                {kind === "lesson"
                  ? "This is your document map. After you generate a lesson on any page, that page appears here so you can jump back later."
                  : "This is your document map. After you generate a quiz on any page, that page appears here so you can jump back later."}
              </p>
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--mg-border)]" role="list">
            {pageIndex.map((row) => {
              const isCurrent = row.page === ai.currentPage;
              const isOpen = expandedPages[row.page] ?? isCurrent;
              const latestLesson = row.lessons[0];
              const latestQuiz = row.quizzes[0];
              const preview = kind === "quiz" ? (latestQuiz ?? latestLesson) : (latestLesson ?? latestQuiz);

              return (
                <li
                  key={row.page}
                  className={cx(
                    "transition-colors",
                    isCurrent && "bg-[rgb(var(--nm-accent)/0.06)]",
                  )}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => togglePage(row.page)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        togglePage(row.page);
                      }
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-start outline-none hover:bg-[var(--mg-surface-2)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--mg-accent)]"
                    aria-expanded={isOpen}
                  >
                    <span
                      className={cx(
                        "flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-xl border text-[11px] font-bold leading-none",
                        isCurrent
                          ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.14)] text-[var(--mg-accent)]"
                          : "border-[var(--mg-border)] bg-[var(--mg-bg)] text-[var(--mg-text)]",
                      )}
                    >
                      <span className="text-[9px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">
                        p
                      </span>
                      {row.page}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-[var(--mg-text)]">
                          Page {row.page}
                        </span>
                        {isCurrent && <Chip tone="accent">Here</Chip>}
                        {row.lessons.length > 0 && (
                          <Chip tone="accent" title={`${row.lessons.length} lesson version(s)`}>
                            <BookOpen size={11} className="me-0.5 inline" />
                            {row.lessons.length}
                          </Chip>
                        )}
                        {row.quizzes.length > 0 && (
                          <Chip tone="ok" title={`${row.quizzes.length} quiz set(s)`}>
                            <ClipboardList size={11} className="me-0.5 inline" />
                            {row.quizzes.length}
                          </Chip>
                        )}
                      </span>
                      {preview && (
                        <span
                          dir="auto"
                          className="mt-0.5 block truncate text-[11.5px] text-[var(--mg-muted)]"
                        >
                          {preview.title}
                        </span>
                      )}
                    </span>

                    <span className="flex shrink-0 items-center gap-1.5">
                      {kind === "lesson" && latestLesson && (
                        <Btn
                          size="sm"
                          variant="primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            openResult(latestLesson.id, "lesson");
                          }}
                          title="Open latest lesson on this page"
                        >
                          <BookOpen size={12} />
                          Open
                        </Btn>
                      )}
                      {kind === "quiz" && latestQuiz && (
                        <Btn
                          size="sm"
                          variant="primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            openResult(latestQuiz.id, "quiz");
                          }}
                          title="Open latest quiz on this page"
                        >
                          <ClipboardList size={12} />
                          Open
                        </Btn>
                      )}
                      <ChevronDown
                        size={16}
                        className={cx(
                          "text-[var(--mg-muted)] transition-transform",
                          isOpen && "rotate-180",
                        )}
                      />
                    </span>
                  </div>

                  {isOpen && (
                    <div className="space-y-2 border-t border-[var(--mg-border)] bg-[var(--mg-bg)]/50 px-3 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface)] px-2.5 py-2">
                        <div className="text-[11px] text-[var(--mg-muted)]">
                          Page {row.page}: {row.lessons.length} lesson(s) · {row.quizzes.length} quiz(zes)
                        </div>
                        <Btn size="sm" variant="danger" onClick={() => beginPageDelete(row)}>
                          <Trash2 size={12} />Delete all on this page
                        </Btn>
                      </div>
                      {kind === "lesson" && row.lessons.length > 0 && (
                        <IndexKindBlock
                          label="Lessons"
                          icon={<BookOpen size={13} />}
                          items={row.lessons}
                          kind="lesson"
                          busySave={busySave}
                          canSave={ai.canSave("lessons")}
                          onOpen={openResult}
                          onSave={saveResult}
                          onDel={(id) => { setDeleteError(""); setDel(id); }}
                        />
                      )}
                      {kind === "quiz" && row.quizzes.length > 0 && (
                        <IndexKindBlock
                          label="Quizzes"
                          icon={<ClipboardList size={13} />}
                          items={row.quizzes}
                          kind="quiz"
                          busySave={busySave}
                          canSave={ai.canSave("quizzes")}
                          onOpen={openResult}
                          onSave={saveResult}
                          onDel={(id) => { setDeleteError(""); setDel(id); }}
                        />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ── This page (kind-filtered) ─────────────────────────────────── */}
      <div className="flex items-center gap-2 pt-2">
        <div className="h-px min-w-0 flex-1 bg-[var(--mg-border)]" />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--mg-border)] bg-[var(--mg-surface)] px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--mg-text)]">
          <Layers size={11} className="text-[var(--mg-accent)]" />
          This page · {noun}s
        </span>
        <div className="h-px min-w-0 flex-1 bg-[var(--mg-border)]" />
      </div>

      <div className="space-y-2">
        {!isScopeLoading && groups.length === 0 && (
          <div className="overflow-hidden rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)]">
            <div className="flex items-stretch gap-0">
              <div className="w-1 shrink-0 bg-[var(--mg-accent)]/70" aria-hidden />
              <div className="flex min-w-0 flex-1 items-start gap-3 px-3.5 py-3.5">
                <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--mg-surface-2)] text-[var(--mg-muted)]">
                  {kind === "lesson" ? <BookOpen size={18} /> : <ClipboardList size={18} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-[var(--mg-text)]">
                      {ai.filePath && ai.currentPage > 0
                        ? `Nothing on page ${ai.currentPage} yet`
                        : `No ${noun}s on this page yet`}
                    </span>
                    {ai.filePath && ai.currentPage > 0 && (
                      <Chip tone="accent">Page {ai.currentPage}</Chip>
                    )}
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-[var(--mg-muted)]">
                    {ai.filePath && ai.currentPage > 0
                      ? kind === "lesson"
                        ? "Generate a lesson for this page and the latest version will land in this strip — separate from the document map above."
                        : "Generate a quiz for this page and the latest set will land in this strip — separate from the document map above."
                      : "Open a PDF page to see saved work tied only to that page."}
                  </p>
                  <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[var(--mg-surface-2)] px-2 py-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--mg-muted)]">
                    <Sparkles size={11} className="text-[var(--mg-accent)]" />
                    {kind === "lesson" ? "Page lesson tray" : "Page quiz tray"}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {groups.map((group) => {
          const isOpen = expanded[group.id] ?? true;
          const versions = group.items.length;
          const latest = group.items[0];
          return (
            <section
              key={group.id}
              className="overflow-hidden rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)]"
            >
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-start outline-none hover:bg-[var(--mg-surface-2)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--mg-accent)]"
                aria-expanded={isOpen}
              >
                <span className="text-[var(--mg-accent)]">
                  <Icon size={15} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12.5px] font-semibold text-[var(--mg-text)]">
                      {kind === "lesson" ? "Lesson versions" : "Quiz sets"}
                    </span>
                    <Chip>
                      {versions}{" "}
                      {versions === 1
                        ? kind === "lesson"
                          ? "version"
                          : "set"
                        : kind === "lesson"
                          ? "versions"
                          : "sets"}
                    </Chip>
                    {group.pages.length > 0 && (
                      <Chip>{pageRangeLabel(group.pages)}</Chip>
                    )}
                  </span>
                  {latest && (
                    <span
                      dir="auto"
                      className="mt-0.5 block truncate text-[11.5px] text-[var(--mg-muted)]"
                    >
                      {latest.title}
                    </span>
                  )}
                </span>
                <ChevronDown
                  size={16}
                  className={cx(
                    "shrink-0 text-[var(--mg-muted)] transition-transform",
                    isOpen && "rotate-180",
                  )}
                />
              </button>
              {isOpen && (
                <div className="space-y-2 border-t border-[var(--mg-border)] px-2.5 py-2.5">
                  {group.items.map((result, index) => (
                    <article
                      key={result.id}
                      className="rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] p-2.5"
                    >
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 text-[var(--mg-accent)]">
                          <Icon size={14} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div
                            dir="auto"
                            className="break-words text-[12px] font-semibold text-[var(--mg-text)]"
                          >
                            {result.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {kind === "lesson" && (
                              <Chip>Version {versions - index}</Chip>
                            )}
                            {kind === "quiz" && (
                              <Chip>{result.questionCount} questions</Chip>
                            )}
                            {result.attemptCount > 0 && (
                              <Chip>{result.attemptCount} attempts</Chip>
                            )}
                            {result.bestScore != null && (
                              <Chip tone="ok">
                                Best {Math.round(result.bestScore)}%
                              </Chip>
                            )}
                            {result.scope === "temp" ? (
                              <Chip tone="warn">Temporary</Chip>
                            ) : (
                              <Chip tone="ok">Saved</Chip>
                            )}
                            {result.model && (
                              <Chip title="Provider · model">
                                {result.provider} · {result.model}
                              </Chip>
                            )}
                            <span className="text-[10.5px] text-[rgb(var(--nm-dim))]">
                              {new Date(result.updatedAt).toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Btn
                          size="sm"
                          variant="primary"
                          onClick={() => openResult(result.id, kind)}
                        >
                          Open
                        </Btn>
                        {result.scope === "temp" &&
                          ai.canSave(kind === "lesson" ? "lessons" : "quizzes") && (
                            <Btn
                              size="sm"
                              variant="soft"
                              disabled={busySave === result.id}
                              onClick={() => void saveResult(result.id)}
                            >
                              {busySave === result.id ? <Spinner /> : null}
                              Save permanently
                            </Btn>
                          )}
                        <Btn
                          size="sm"
                          variant="danger"
                          onClick={() => { setDeleteError(""); setDel(result.id); }}
                          aria-label={`Delete ${kind}`}
                        >
                          <Trash2 size={12} />
                          Delete
                        </Btn>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {isScopeLoading && (
        <div className="flex justify-center py-3 text-[var(--mg-muted)]">
          <Spinner />
        </div>
      )}
    </div>
  );
}

function FileGlyph() {
  return (
    <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] text-[var(--mg-muted)]">
      <BookOpen size={18} />
    </span>
  );
}

function IndexKindBlock({
  label,
  icon,
  items,
  kind,
  busySave,
  canSave,
  onOpen,
  onSave,
  onDel,
}: {
  label: string;
  icon: React.ReactNode;
  items: store.ResultSummary[];
  kind: "lesson" | "quiz";
  busySave: string | null;
  canSave: boolean;
  onOpen: (id: string, kind: "lesson" | "quiz") => void;
  onSave: (id: string) => void;
  onDel: (id: string | null) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--mg-muted)]">
        <span className="text-[var(--mg-accent)]">{icon}</span>
        {label}
        <span className="font-normal normal-case tracking-normal text-[rgb(var(--nm-dim))]">
          · {items.length}
        </span>
      </div>
      <div className="space-y-1.5">
        {items.map((result, index) => (
          <div
            key={result.id}
            className="rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface)] px-2.5 py-2"
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div
                  dir="auto"
                  className="break-words text-[12px] font-medium text-[var(--mg-text)]"
                >
                  {result.title}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {kind === "lesson" && (
                    <Chip>v{items.length - index}</Chip>
                  )}
                  {kind === "quiz" && (
                    <Chip>{result.questionCount} q</Chip>
                  )}
                  {result.attemptCount > 0 && (
                    <Chip>{result.attemptCount} att</Chip>
                  )}
                  {result.bestScore != null && (
                    <Chip tone="ok">{Math.round(result.bestScore)}%</Chip>
                  )}
                  {result.scope === "temp" ? (
                    <Chip tone="warn">Temp</Chip>
                  ) : (
                    <Chip tone="ok">Saved</Chip>
                  )}
                  <span className="text-[10px] text-[rgb(var(--nm-dim))]">
                    {new Date(result.updatedAt).toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-1">
                <Btn
                  size="sm"
                  variant="primary"
                  onClick={() => onOpen(result.id, kind)}
                >
                  Open
                </Btn>
                {result.scope === "temp" && canSave && (
                  <Btn
                    size="sm"
                    variant="soft"
                    disabled={busySave === result.id}
                    onClick={() => void onSave(result.id)}
                  >
                    {busySave === result.id ? <Spinner /> : null}
                    Save
                  </Btn>
                )}
                <Btn
                  size="sm"
                  variant="danger"
                  onClick={() => onDel(result.id)}
                  aria-label={`Delete ${kind}`}
                  title={`Delete this ${kind}`}
                >
                  <Trash2 size={12} />
                </Btn>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
