"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import appPackage from "../../package.json";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  BookOpen,
  Boxes,
  BrainCircuit,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileArchive,
  FileText,
  FolderOpen,
  Globe2,
  GraduationCap,
  Headphones,
  Highlighter,
  Keyboard,
  Layers3,
  Library,
  LockKeyhole,
  MessageSquare,
  MousePointer2,
  NotebookPen,
  Palette,
  PanelLeft,
  PenTool,
  Play,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  SplitSquareHorizontal,
  Square,
  Upload,
  Volume2,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import ModalPortal from "./ModalPortal";

type VisualKind =
  | "welcome"
  | "home"
  | "reader"
  | "tabs"
  | "tools"
  | "notes"
  | "canvas"
  | "session"
  | "history"
  | "library"
  | "ai"
  | "lesson"
  | "quiz"
  | "chat"
  | "providers"
  | "external"
  | "bridge"
  | "player"
  | "settings"
  | "backup";

type HelpPoint = { title: string; description: string };
type HelpSlide = {
  id: string;
  section: string;
  label: string;
  title: string;
  subtitle: string;
  icon: LucideIcon;
  visual: VisualKind;
  points: HelpPoint[];
  tip?: string;
};

const SLIDES: HelpSlide[] = [
  {
    id: "welcome", section: "GET STARTED", label: "Welcome & Home", title: "Welcome to MARGYN", subtitle: "A focused workspace for reading, annotating, organizing, and learning with AI.", icon: Sparkles, visual: "welcome",
    points: [
      { title: "Start from Home", description: "Open a PDF, return to a recent document, or create a blank page or infinite canvas." },
      { title: "Read and annotate", description: "Keep the source visible while you highlight, draw, write notes, and organize ideas." },
      { title: "Learn with AI", description: "Create lessons and quizzes from selected pages, or ask questions with your document as a reference." },
    ],
    tip: "Open this guide any time with the Help (?) button beside the version number in the top bar.",
  },
  {
    id: "tabs", section: "READ & CREATE", label: "Reader & Split View", title: "Read and compare documents", subtitle: "Each document has its own tab and reading position. Split View lets you keep two sources visible together.", icon: SplitSquareHorizontal, visual: "tabs",
    points: [
      { title: "Navigate the Reader", description: "Use the page controls and zoom to move through a PDF and make details easier to read." },
      { title: "Work with tabs", description: "Switch between open documents without losing each document's place. Close one tab without closing the others." },
      { title: "Compare in Split View", description: "Add a document to the second pane, then drag the divider to choose how much space each source gets." },
    ],
    tip: "Useful tab shortcuts: Ctrl+Tab, Ctrl+PageDown, and Ctrl+PageUp. You can change shortcuts in Settings.",
  },
  {
    id: "tools", section: "READ & CREATE", label: "Annotation & Canvas", title: "Capture ideas on and beside the page", subtitle: "Use drawing tools for quick visual notes and dedicated spaces for longer explanations.", icon: PenTool, visual: "tools",
    points: [
      { title: "Annotate the source", description: "Use Pen, Highlighter, Eraser, Text, Select, Snip, and shapes to mark important content." },
      { title: "Page Notes and Margin", description: "Keep longer text in Page Notes. Use Margin as a separate area for handwritten notes and sketches." },
      { title: "Blank Page and Infinite Canvas", description: "Create a fixed page for structured notes or an open canvas for diagrams and connected ideas." },
    ],
    tip: "Use Settings → Keyboard Shortcuts to review or customize drawing and note commands.",
  },
  {
    id: "history", section: "FOCUS & ORGANIZE", label: "Sessions & Library", title: "Track study sessions and keep projects organized", subtitle: "Sessions record focused study time, while History and Library help you return to previous work.", icon: Clock3, visual: "history",
    points: [
      { title: "Focus Sessions and Timer", description: "Start a session from the Reader, use the timer to structure a study block, and end the session when you finish." },
      { title: "History and the 7-day lock", description: "Review recorded sessions in History. Daily page totals remain hidden for seven days, then unlock automatically; the data is not deleted." },
      { title: "Library and project files", description: "Reopen saved work from Library. Save a MARGYN project when you need to keep its document and supported project data together." },
    ],
    tip: "A session is a record of focused study—not simply the time a PDF stays open.",
  },
  {
    id: "ai", section: "AI LEARNING", label: "AI Assistant", title: "Learn from your own material", subtitle: "Choose the AI workflow that matches the task, and keep the relevant pages attached as context.", icon: BrainCircuit, visual: "ai",
    points: [
      { title: "Lesson", description: "Select source pages, choose a teaching prompt and learner settings, then generate an explanation. Adaptive Private Mentor is the default mentor prompt." },
      { title: "Quiz", description: "Generate practice questions from selected pages, answer them in Quiz Runner, and review your results and saved attempts." },
      { title: "AI Chat and References", description: "Ask follow-up questions, attach supported files, and select PDF pages as references. Web Search and Think appear when the selected model supports them." },
    ],
    tip: "Check the selected source and page range before generating. Only share documents with AI services whose privacy terms you accept.",
  },
  {
    id: "external", section: "AI CONNECTIONS", label: "Providers & External AI", title: "Choose how MARGYN connects to AI", subtitle: "Built-in API providers and External AI websites are separate ways to use AI.", icon: Globe2, visual: "external",
    points: [
      { title: "Providers and models", description: "Connect a provider with its API key, test the connection, and choose a model with the capabilities and limits you need." },
      { title: "Cost and access", description: "Free Only is a protective preference, not a guarantee that a provider will never charge. Check pricing and account limits with the provider." },
      { title: "External AI accounts", description: "Open AI websites in the built-in browser. Each account keeps its own sign-in session and its own tabs; switch accounts from the account selector." },
    ],
    tip: "Providers send requests through an API. External AI opens the provider's website in its own browser session.",
  },
  {
    id: "player", section: "AI WORKFLOWS", label: "AI Bridge & Audio Player", title: "Move AI work in and out of MARGYN", subtitle: "AI Bridge packages selected material for an external AI service. Page Audio stores one generated recording per project page.", icon: Headphones, visual: "player",
    points: [
      { title: "Lesson and Quiz Bridge", description: "Export a source ZIP, give it to a compatible AI service, then import the returned result. Default shortcuts are Ctrl+L / Ctrl+Q and Ctrl+Shift+L / Ctrl+Shift+Q." },
      { title: "Export an audio lesson", description: "Ctrl+U creates a ZIP for the active page with its image, extracted text, the fixed Adaptive Private Mentor prompt, and spoken-lesson instructions." },
      { title: "Import and play audio", description: "Import a returned audio file with the Player button or copy one file in Windows File Explorer and press Ctrl+Shift+U. Each page can store one track; playback includes seeking, speed, and volume controls." },
    ],
    tip: "These are defaults. Customize them in Settings → Keyboard Shortcuts. The AI service generates the audio; MARGYN stores and plays it.",
  },
  {
    id: "settings", section: "SETTINGS & DATA", label: "Settings & Backup", title: "Personalize MARGYN and protect your work", subtitle: "Settings control the workspace experience, shortcuts, and the safety of locally managed data.", icon: Settings2, visual: "settings",
    points: [
      { title: "Appearance and layout", description: "Choose a theme and accent color, and adjust toolbar and workspace preferences." },
      { title: "Keyboard Shortcuts", description: "Record a new key combination, review conflicts, or restore defaults. Physical letter keys work across keyboard layouts, and either side's Ctrl/Shift keys is accepted." },
      { title: "Backup and Restore", description: "Create a protected backup and keep it somewhere safe. Restore replaces managed data, so back up current work before restoring." },
    ],
    tip: "Use Reset All Data only when you intentionally want to remove MARGYN's managed local data and preferences.",
  },
];

function MiniWindow({ children, label = "MARGYN" }: { children: React.ReactNode; label?: string }) {
  return (
    <div className="w-full max-w-[520px] mx-auto rounded-2xl border border-nm-edge bg-nm-panel shadow-2xl overflow-hidden text-left" dir="ltr">
      <div className="h-9 px-3 flex items-center gap-2 border-b border-nm-edge bg-nm-deep/80">
        <span className="flex gap-1"><i className="w-2 h-2 rounded-full bg-rose-400/80"/><i className="w-2 h-2 rounded-full bg-amber-400/80"/><i className="w-2 h-2 rounded-full bg-emerald-400/80"/></span>
        <span className="text-[10px] tracking-[.22em] font-bold text-nm-dim">{label}</span>
        <span className="ml-auto flex items-center gap-1 text-[10px] text-nm-accent border border-nm-accent/30 bg-nm-accent/10 rounded px-1.5 py-0.5">v{appPackage.version}</span>
      </div>
      <div className="p-3">{children}</div>
    </div>
  );
}

function Visual({ kind }: { kind: VisualKind }) {
  const chip = "rounded-lg border border-nm-edge bg-nm-raise px-2.5 py-1.5 text-[11px] font-medium text-nm-muted";
  const activeChip = "rounded-lg border border-nm-accent/40 bg-nm-accent/12 px-2.5 py-1.5 text-[11px] font-semibold text-nm-accent";
  const line = "h-1.5 rounded-full bg-nm-edge";
  const accentLine = "h-1.5 rounded-full bg-nm-accent/80";

  if (kind === "welcome") return (
    <MiniWindow label="YOUR LEARNING WORKSPACE">
      <div className="grid grid-cols-2 gap-2">
        {[{ icon: BookOpen, title: "READ", text: "PDF workspace" }, { icon: NotebookPen, title: "ANNOTATE", text: "Notes & ideas" }, { icon: GraduationCap, title: "LEARN", text: "Lessons & quizzes" }, { icon: BrainCircuit, title: "ASK", text: "AI conversations" }].map((item) => <div key={item.title} className="rounded-xl bg-nm-raise border border-nm-edge p-3"><item.icon size={18} className="text-nm-accent mb-2"/><div className="text-[11px] font-bold tracking-widest text-nm-text">{item.title}</div><div className="text-[10px] text-nm-dim mt-1">{item.text}</div></div>)}
      </div>
      <div className="mt-3 flex items-center gap-2 rounded-xl bg-nm-accent/10 border border-nm-accent/25 p-2.5"><Sparkles size={16} className="text-nm-accent"/><span className="text-[11px] text-nm-text">One page · One workspace · Many ways to learn</span></div>
    </MiniWindow>
  );
  if (kind === "home") return (
    <MiniWindow label="HOME">
      <div className="flex items-center justify-between mb-3"><div><div className="text-[12px] font-semibold text-nm-text">Continue learning</div><div className="text-[10px] text-nm-dim mt-1">Open a document or return to recent work</div></div><div className={activeChip}><FolderOpen size={12} className="inline mr-1"/>Open PDF</div></div>
      <div className="grid grid-cols-2 gap-2"><div className="rounded-xl border border-nm-accent/30 bg-nm-accent/10 p-3"><FileText size={18} className="text-nm-accent mb-2"/><div className="text-[11px] font-semibold text-nm-text">New Page</div><div className="text-[10px] text-nm-dim mt-1">Blank or infinite canvas</div></div><div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><Library size={18} className="text-nm-muted mb-2"/><div className="text-[11px] font-semibold text-nm-text">Library</div><div className="text-[10px] text-nm-dim mt-1">Saved projects & files</div></div></div>
      <div className="mt-3 text-[10px] uppercase tracking-widest text-nm-dim">Recent documents</div><div className="mt-2 space-y-1.5">{["Research Notes.pdf","Programming.pdf"].map((name) => <div key={name} className="flex items-center gap-2 bg-nm-raise rounded-lg p-2"><FileText size={13} className="text-nm-accent"/><span className="text-[10px] text-nm-muted">{name}</span><span className="ml-auto text-[9px] text-nm-dim">Open →</span></div>)}</div>
    </MiniWindow>
  );
  if (kind === "reader") return (
    <MiniWindow label="READER · ACTIVE DOCUMENT">
      <div className="flex items-center gap-2 pb-2 border-b border-nm-edge"><span className={activeChip}>Page 11 / 84</span><span className={chip}>−</span><span className={chip}>125%</span><span className={chip}>+</span><span className="ml-auto flex items-center gap-1 text-[10px] text-emerald-400"><CheckCircle2 size={12}/> Saved</span></div>
      <div className="mt-3 grid grid-cols-[1fr_42px] gap-3"><div className="bg-white rounded-lg p-4 min-h-[178px] text-slate-800"><div className="text-[11px] font-bold">A SYSTEM OF IDEAS</div><div className="mt-3 space-y-2"><div className="h-1.5 w-4/5 bg-slate-200 rounded"/><div className="h-1.5 w-full bg-slate-200 rounded"/><div className="h-1.5 w-11/12 bg-slate-200 rounded"/><div className="h-7 w-3/4 mx-auto my-3 rounded bg-blue-100 border border-blue-200 flex items-center justify-center text-[9px] text-blue-700">Figure / Formula</div><div className="h-1.5 w-5/6 bg-slate-200 rounded"/><div className="h-1.5 w-2/3 bg-slate-200 rounded"/></div></div><div className="rounded-xl border border-nm-edge bg-nm-raise flex flex-col items-center gap-3 py-3"><MousePointer2 size={14} className="text-nm-accent"/><PenTool size={14} className="text-nm-muted"/><Highlighter size={14} className="text-nm-muted"/><NotebookPen size={14} className="text-nm-muted"/></div></div>
    </MiniWindow>
  );
  if (kind === "tabs") return (
    <MiniWindow label="MULTI-DOCUMENT WORKSPACE">
      <div className="flex gap-1 mb-3">{["Research.pdf","Chapter 2.pdf","Notes"].map((t, i) => <div key={t} className={`${i === 0 ? activeChip : chip} truncate`}>{t}</div>)}</div>
      <div className="grid grid-cols-2 gap-2"><div className="rounded-xl border border-nm-accent/35 bg-nm-raise p-3"><div className="text-[10px] text-nm-accent mb-2">LEFT PANE</div><div className="h-24 rounded bg-white p-2"><div className="h-1 w-3/4 bg-slate-200 rounded mb-2"/><div className="h-1 w-full bg-slate-200 rounded mb-2"/><div className="h-9 bg-blue-100 rounded"/></div></div><div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><div className="text-[10px] text-nm-muted mb-2">RIGHT PANE</div><div className="h-24 rounded bg-white p-2"><div className="h-1 w-full bg-slate-200 rounded mb-2"/><div className="h-1 w-2/3 bg-slate-200 rounded mb-2"/><div className="h-9 bg-amber-100 rounded"/></div></div></div>
      <div className="mt-2 flex items-center justify-center gap-2 text-[10px] text-nm-dim"><SplitSquareHorizontal size={13}/> Compare two sources side by side</div>
    </MiniWindow>
  );
  if (kind === "tools") return (
    <MiniWindow label="ANNOTATION TOOLKIT">
      <div className="flex flex-wrap gap-1.5 mb-3">{[{ I: MousePointer2, t: "Select" }, { I: PenTool, t: "Pen" }, { I: Highlighter, t: "Highlight" }, { I: Square, t: "Shapes" }].map(({ I, t }) => <span className={t === "Pen" ? activeChip : chip} key={t}><I size={12} className="inline mr-1"/>{t}</span>)}</div>
      <div className="relative h-40 rounded-xl bg-white overflow-hidden p-4"><div className="text-[11px] font-bold text-slate-700">ANNOTATE THE IMPORTANT PARTS</div><div className="mt-3 space-y-2"><div className="h-1.5 w-full bg-slate-200 rounded"/><div className="h-1.5 w-5/6 bg-yellow-200 rounded"/><div className="h-1.5 w-4/5 bg-slate-200 rounded"/><div className="h-1.5 w-full bg-slate-200 rounded"/><div className="h-1.5 w-3/4 bg-yellow-200 rounded"/></div><div className="absolute right-8 bottom-4 w-20 h-8 border-2 border-sky-500 rounded-md rotate-[-4deg]"/><div className="absolute left-12 bottom-5 w-16 h-1 bg-rose-500 rotate-[-8deg] rounded-full"/><div className="absolute left-14 bottom-8 text-[10px] font-semibold text-emerald-600 rotate-[-5deg]">Remember!</div></div>
      <div className="mt-2 flex gap-2 items-center"><span className="w-4 h-4 rounded-full bg-rose-500"/><span className="w-4 h-4 rounded-full bg-amber-400"/><span className="w-4 h-4 rounded-full bg-sky-500"/><span className="text-[10px] text-nm-dim ml-1">Color · Size · Style</span></div>
    </MiniWindow>
  );
  if (kind === "notes") return (
    <MiniWindow label="PAGE NOTES · PAGE 11">
      <div className="flex items-center gap-2 pb-3 border-b border-nm-edge"><NotebookPen size={16} className="text-nm-accent"/><span className="text-[12px] font-semibold text-nm-text">My page notes</span><span className="ml-auto text-[10px] text-emerald-400">Saved</span></div>
      <div className="grid grid-cols-2 gap-2 mt-3"><div className="rounded-xl bg-nm-raise border border-nm-edge p-3"><div className="text-[10px] text-nm-dim mb-2">RICH TEXT</div><div className="flex gap-1 text-[10px] text-nm-muted"><b>B</b><i>I</i><u>U</u><span className="ml-auto">≡</span></div><div className="mt-3 text-[11px] font-semibold text-nm-text">Key idea</div><div className="text-[10px] leading-relaxed text-nm-dim mt-1">Write a summary that belongs to this page.</div></div><div className="rounded-xl bg-nm-raise border border-nm-edge p-3"><div className="text-[10px] text-nm-dim mb-2">MARGIN SPACE</div><div className="h-24 rounded-lg border border-dashed border-nm-accent/40 bg-nm-accent/5 flex items-center justify-center"><PenTool size={19} className="text-nm-accent"/></div><div className="text-[10px] text-nm-dim mt-2">Separate visual notes</div></div></div>
    </MiniWindow>
  );
  if (kind === "canvas") return (
    <MiniWindow label="BLANK PAGE / INFINITE CANVAS">
      <div className="grid grid-cols-2 gap-2 mb-3"><div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><FileText size={17} className="text-nm-accent mb-2"/><div className="text-[11px] font-semibold text-nm-text">Blank Page</div><div className="text-[10px] text-nm-dim">Fixed page bounds</div></div><div className="rounded-xl border border-nm-accent/35 bg-nm-accent/10 p-3"><Layers3 size={17} className="text-nm-accent mb-2"/><div className="text-[11px] font-semibold text-nm-text">Infinite Canvas</div><div className="text-[10px] text-nm-dim">Expand ideas freely</div></div></div>
      <div className="relative rounded-xl h-32 border border-nm-edge overflow-hidden bg-[radial-gradient(rgb(var(--nm-muted)/.2)_1px,transparent_1px)] [background-size:14px_14px]"><div className="absolute left-[12%] top-[25%] rounded-lg border border-sky-400/50 bg-sky-400/10 px-3 py-2 text-[10px] text-nm-text">Concept A</div><div className="absolute right-[12%] top-[25%] rounded-lg border border-emerald-400/50 bg-emerald-400/10 px-3 py-2 text-[10px] text-nm-text">Concept B</div><div className="absolute left-[42%] top-[59%] rounded-lg border border-amber-400/50 bg-amber-400/10 px-3 py-2 text-[10px] text-nm-text">Example</div><div className="absolute left-[32%] top-[40%] w-[37%] border-t border-dashed border-nm-accent rotate-[12deg]"/></div>
    </MiniWindow>
  );
  if (kind === "session") return (
    <MiniWindow label="FOCUS SESSION">
      <div className="flex items-center justify-between"><span className={activeChip}><span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5"/>SESSION ACTIVE</span><span className="text-[10px] text-nm-dim">Programming.pdf</span></div>
      <div className="my-5 flex items-center justify-center gap-4"><div className="w-24 h-24 rounded-full border-[5px] border-nm-accent/30 border-t-nm-accent flex flex-col items-center justify-center"><div className="text-xl font-mono font-bold text-nm-text">18:42</div><div className="text-[9px] text-nm-dim">FOCUS TIMER</div></div><div><div className="text-[11px] text-nm-dim">READING RANGE</div><div className="text-lg font-semibold text-nm-text mt-1">11 <span className="text-nm-dim">→</span> 24</div><div className="text-[10px] text-nm-dim mt-1">Last page tracked</div></div></div>
      <div className="flex gap-1">{[1,2,3,4,5,6,7,8,9,10,11,12].map((n) => <div key={n} className={`h-1.5 flex-1 rounded-full ${n < 10 ? "bg-nm-accent" : "bg-nm-edge"}`}/>)}</div>
    </MiniWindow>
  );
  if (kind === "history") return (
    <MiniWindow label="THE 7-DAY LOCK">
      <div className="flex items-center gap-2 mb-3"><CalendarDays size={16} className="text-nm-accent"/><span className="text-[12px] font-semibold text-nm-text">Reading activity</span><span className="ml-auto text-[10px] text-nm-dim">This week</span></div>
      <div className="grid grid-cols-7 gap-1.5">{["M","T","W","T","F","S","S"].map((d,i)=><div key={`${d}-${i}`} className="text-center text-[9px] text-nm-dim">{d}</div>)}{Array.from({length:14},(_,i)=><div key={i} className={`aspect-square rounded-lg flex items-center justify-center border ${i===2||i===5||i===8||i===10?"bg-nm-accent/15 border-nm-accent/30 text-nm-accent":"bg-nm-raise border-nm-edge text-nm-dim"}`}><span className="text-[10px]">{i+1}</span></div>)}</div>
      <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/8 p-3 flex items-center gap-3"><LockKeyhole size={20} className="text-amber-400"/><div><div className="text-[11px] font-semibold text-nm-text">Stats locked</div><div className="text-[10px] text-nm-dim mt-1">Page totals unlock after 7 days</div></div><div className="ml-auto text-base font-mono text-amber-400">06:12</div></div>
    </MiniWindow>
  );
  if (kind === "library") return (
    <MiniWindow label="LOCAL LIBRARY">
      <div className="flex items-center justify-between mb-3"><div className="text-[12px] font-semibold text-nm-text">Your documents</div><span className={activeChip}>Recent</span></div>
      <div className="space-y-2">{[{n:"Programming.pdf",t:"PDF",v:"24 pages"},{n:"Research Project.margyn",t:"PROJECT",v:"Saved project"},{n:"Study Notes.pdf",t:"PDF",v:"Annotated"}].map((f,i)=><div key={f.n} className="flex items-center gap-3 rounded-xl border border-nm-edge bg-nm-raise p-2.5"><div className={`w-9 h-10 rounded-lg flex items-center justify-center ${i===1?"bg-nm-accent/12 text-nm-accent":"bg-nm-panel text-nm-muted"}`}>{i===1?<FileArchive size={16}/>:<FileText size={16}/>}</div><div className="min-w-0"><div className="text-[11px] text-nm-text font-medium truncate">{f.n}</div><div className="text-[10px] text-nm-dim mt-1">{f.v}</div></div><span className="ml-auto text-[9px] tracking-wider text-nm-dim">{f.t}</span></div>)}</div>
      <div className="mt-3 grid grid-cols-2 gap-2"><span className={chip}><ArrowDownToLine size={12} className="inline mr-1"/>Export PDF</span><span className={chip}><FileArchive size={12} className="inline mr-1"/>Save Project</span></div>
    </MiniWindow>
  );
  if (kind === "ai") return (
    <MiniWindow label="AI ASSISTANT">
      <div className="flex flex-wrap gap-1.5 mb-3">{["Lesson","Quiz","Chat","Saved","Providers","Settings","External AI"].map((s,i)=><span key={s} className={i===0?activeChip:chip}>{s}</span>)}</div>
      <div className="rounded-xl border border-nm-accent/25 bg-nm-accent/10 p-3"><div className="flex items-center gap-2"><BrainCircuit size={17} className="text-nm-accent"/><div className="text-[11px] font-semibold text-nm-text">Study with context</div></div><div className="text-[10px] text-nm-dim mt-2">Choose source pages → choose a tool → review the result</div><div className="mt-3 flex items-center gap-1.5"><span className={chip}>PDF pages 4–8</span><span className="text-nm-accent text-[11px]">→</span><span className={activeChip}>Generate</span></div></div>
    </MiniWindow>
  );
  if (kind === "lesson") return (
    <MiniWindow label="LESSON WORKSPACE">
      <div className="flex items-center gap-2 mb-3"><GraduationCap size={17} className="text-nm-accent"/><span className="text-[12px] font-semibold text-nm-text">Adaptive Private Mentor</span></div>
      <div className="grid grid-cols-2 gap-2"><div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><div className="text-[10px] text-nm-dim">SOURCE PAGES</div><div className="mt-2 text-lg font-bold text-nm-text">4–8</div><div className="text-[10px] text-nm-muted">Selected pages</div></div><div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><div className="text-[10px] text-nm-dim">TEACHING STYLE</div><div className="mt-2 text-[12px] font-bold text-nm-text">Private Mentor</div><div className="text-[10px] text-nm-muted">Personalised</div></div></div>
      <div className="mt-3 rounded-xl bg-nm-raise border border-nm-edge p-3"><div className="text-[11px] font-semibold text-nm-text">Your lesson</div><div className="mt-2 space-y-1.5"><div className="h-1.5 w-full rounded bg-nm-edge"/><div className="h-1.5 w-11/12 rounded bg-nm-edge"/><div className="h-1.5 w-4/5 rounded bg-nm-edge"/><div className="h-1.5 w-2/3 rounded bg-nm-accent/50"/></div></div>
    </MiniWindow>
  );
  if (kind === "quiz") return (
    <MiniWindow label="QUIZ RUNNER">
      <div className="flex items-center justify-between mb-3"><span className="text-[11px] text-nm-dim">QUESTION 03 / 10</span><span className={activeChip}>Medium</span></div>
      <div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><div className="text-[12px] font-semibold text-nm-text leading-relaxed">Which statement best describes the key concept?</div><div className="space-y-2 mt-3">{["Option A · Definition", "Option B · Example", "Option C · Application", "Option D · Exception"].map((o,i)=><div key={o} className={`rounded-lg border px-3 py-2 text-[10px] ${i===2?"border-nm-accent/50 bg-nm-accent/10 text-nm-text":"border-nm-edge text-nm-muted"}`}><span className="inline-flex w-4 h-4 mr-2 rounded-full border border-current items-center justify-center">{String.fromCharCode(65+i)}</span>{o}</div>)}</div></div>
      <div className="flex items-center gap-2 mt-3"><div className="h-1.5 bg-nm-accent rounded-full w-1/3"/><div className="h-1.5 bg-nm-edge rounded-full flex-1"/><span className="text-[10px] text-nm-dim">3 of 10</span></div>
    </MiniWindow>
  );
  if (kind === "chat") return (
    <MiniWindow label="AI CHAT · PDF REFERENCE">
      <div className="flex items-center gap-2 mb-3"><span className={activeChip}><FileText size={11} className="inline mr-1"/>Programming.pdf · pp. 4–8</span><span className="ml-auto text-[10px] text-nm-dim">Context attached</span></div>
      <div className="space-y-2"><div className="ml-auto max-w-[82%] rounded-xl rounded-br-sm bg-nm-accent/15 border border-nm-accent/25 px-3 py-2 text-[10px] text-nm-text">Explain the difference using the attached pages.</div><div className="mr-auto max-w-[90%] rounded-xl rounded-bl-sm bg-nm-raise border border-nm-edge px-3 py-2"><div className="flex items-center gap-1 text-[10px] text-nm-accent mb-1"><Sparkles size={11}/> MARGYN AI</div><div className="space-y-1.5"><div className="h-1.5 w-full bg-nm-edge rounded"/><div className="h-1.5 w-11/12 bg-nm-edge rounded"/><div className="h-1.5 w-4/5 bg-nm-edge rounded"/></div><div className="mt-2 flex gap-1"><span className={chip}>Source 1</span><span className={chip}>Source 2</span></div></div></div>
      <div className="mt-3 rounded-lg border border-nm-edge bg-nm-deep p-2 flex items-center justify-between"><span className="text-[10px] text-nm-dim">Message MARGYN AI…</span><div className="flex gap-2 text-nm-accent"><Search size={13}/><Zap size={13}/></div></div>
    </MiniWindow>
  );
  if (kind === "providers") return (
    <MiniWindow label="AI PROVIDERS & MODELS">
      <div className="grid grid-cols-2 gap-2">{[{n:"OpenAI",m:"GPT models"},{n:"Google",m:"Gemini"},{n:"Anthropic",m:"Claude"},{n:"OpenRouter",m:"Multi-model"},{n:"DeepSeek",m:"Reasoning"},{n:"Custom",m:"Compatible API"}].map((p,i)=><div key={p.n} className={`rounded-xl border p-3 ${i===0?"border-nm-accent/35 bg-nm-accent/8":"border-nm-edge bg-nm-raise"}`}><div className="flex items-center justify-between"><span className="text-[11px] font-semibold text-nm-text">{p.n}</span>{i===0&&<Check size={12} className="text-emerald-400"/>}</div><div className="text-[10px] text-nm-dim mt-1">{p.m}</div></div>)}</div>
      <div className="mt-3 flex items-center justify-between rounded-xl bg-nm-raise border border-nm-edge p-3"><div><div className="text-[11px] font-semibold text-nm-text">Selected model</div><div className="text-[10px] text-nm-dim mt-1">Provider capability aware</div></div><span className={activeChip}>FREE_ONLY</span></div>
    </MiniWindow>
  );
  if (kind === "external") return (
    <MiniWindow label="EXTERNAL AI · ACCOUNT WORKSPACE">
      <div className="flex items-center gap-2 mb-3"><span className="text-[10px] text-nm-dim">ACCOUNT</span><span className={activeChip}>AC_1_Ali <Check size={10} className="inline ml-1 text-emerald-400"/></span><span className={chip}>AC_2_Ali</span><span className="ml-auto text-[10px] text-nm-accent">+ Add</span></div>
      <div className="flex flex-wrap gap-1.5">{["ChatGPT","Meta AI","Kimi","Perplexity","Claude","Gemini"].map((t,i)=><span key={t} className={i===0?activeChip:chip}>{t}</span>)}</div>
      <div className="mt-3 rounded-xl border border-nm-edge bg-nm-raise p-3 flex items-center gap-3"><Globe2 size={20} className="text-nm-accent"/><div><div className="text-[11px] text-nm-text font-semibold">Account-scoped browser session</div><div className="text-[10px] text-nm-dim mt-1">Each account keeps its own sign-in state</div></div></div>
    </MiniWindow>
  );
  if (kind === "bridge") return (
    <MiniWindow label="AI BRIDGE · MANUAL WORKFLOW">
      <div className="flex items-center justify-center gap-2"><div className="rounded-xl border border-nm-edge bg-nm-raise p-3 text-center"><FileArchive size={23} className="mx-auto text-nm-accent"/><div className="mt-2 text-[10px] text-nm-text">MARGYN ZIP</div><div className="text-[9px] text-nm-dim">Page + prompt</div></div><ArrowLeftRight size={17} className="text-nm-accent"/><div className="rounded-xl border border-nm-accent/35 bg-nm-accent/10 p-3 text-center"><BrainCircuit size={23} className="mx-auto text-nm-accent"/><div className="mt-2 text-[10px] text-nm-text">External AI</div><div className="text-[9px] text-nm-dim">Generate result</div></div><ArrowLeftRight size={17} className="text-nm-accent"/><div className="rounded-xl border border-nm-edge bg-nm-raise p-3 text-center"><Upload size={23} className="mx-auto text-emerald-400"/><div className="mt-2 text-[10px] text-nm-text">Import</div><div className="text-[9px] text-nm-dim">Lesson / Quiz</div></div></div>
      <div className="grid grid-cols-2 gap-2 mt-4"><span className={chip}>Ctrl + L · Lesson ZIP</span><span className={chip}>Ctrl + Q · Quiz ZIP</span><span className={chip}>Ctrl + Shift + L · Import Lesson</span><span className={chip}>Ctrl + Shift + Q · Import Quiz</span></div>
    </MiniWindow>
  );
  if (kind === "player") return (
    <MiniWindow label="PAGE AUDIO PLAYER">
      <div className="flex items-center gap-3"><div className="w-12 h-12 rounded-xl bg-nm-accent/12 border border-nm-accent/25 flex items-center justify-center"><Headphones size={22} className="text-nm-accent"/></div><div className="min-w-0"><div className="text-[12px] font-semibold text-nm-text">Page 11 · Audio lesson</div><div className="text-[10px] text-nm-dim mt-1">Programming.pdf</div></div><span className="ml-auto text-[10px] text-emerald-400">Ready</span></div>
      <div className="mt-4 flex items-center justify-between"><span className="text-[10px] font-mono text-nm-muted">02:14</span><div className="flex-1 mx-3 flex items-center gap-[3px] h-10">{Array.from({length:38},(_,i)=><i key={i} className={`flex-1 rounded-full ${i<18?"bg-nm-accent":"bg-nm-edge"}`} style={{height:`${16+((i*17)%24)}%`}}/>)}</div><span className="text-[10px] font-mono text-nm-muted">08:36</span></div>
      <div className="h-1.5 rounded-full bg-nm-edge overflow-hidden"><div className="h-full w-[28%] rounded-full bg-nm-accent"/></div>
      <div className="mt-3 flex items-center justify-between"><span className={chip}>−10s</span><span className="w-9 h-9 rounded-full bg-nm-accent text-white flex items-center justify-center"><Play size={14} fill="currentColor"/></span><span className={chip}>+10s</span><span className={activeChip}>1.25×</span><span className={chip}><Volume2 size={12} className="inline"/></span></div>
    </MiniWindow>
  );
  if (kind === "settings") return (
    <MiniWindow label="PERSONAL SETTINGS">
      <div className="grid grid-cols-2 gap-2"><div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><div className="flex items-center gap-2 text-[11px] text-nm-text font-semibold"><Palette size={14} className="text-nm-accent"/> Appearance</div><div className="mt-3 flex gap-1.5">{["#4D72BC","#159B92","#A83D4A","#8B5CC6","#C28B2C"].map((c)=><i key={c} className="w-5 h-5 rounded-full" style={{background:c}}/>)}</div><div className="mt-2 text-[10px] text-nm-dim">Accent colors</div></div><div className="rounded-xl border border-nm-edge bg-nm-raise p-3"><div className="flex items-center gap-2 text-[11px] text-nm-text font-semibold"><Keyboard size={14} className="text-nm-accent"/> Shortcuts</div><div className="mt-3 flex gap-1"><kbd className={chip}>Ctrl</kbd><kbd className={chip}>S</kbd></div><div className="mt-2 text-[10px] text-nm-dim">Editable key bindings</div></div></div>
      <div className="mt-3 rounded-xl border border-nm-edge bg-nm-raise p-3 flex items-center justify-between"><span className="text-[11px] text-nm-text">Toolbar placement</span><span className={activeChip}>Floating / Docked</span></div>
    </MiniWindow>
  );
  return (
    <MiniWindow label="BACKUP & RESTORE">
      <div className="rounded-xl border border-nm-accent/30 bg-nm-accent/10 p-4 flex items-center gap-3"><div className="w-11 h-11 rounded-xl bg-nm-accent/12 flex items-center justify-center"><FileArchive size={22} className="text-nm-accent"/></div><div><div className="text-[12px] font-semibold text-nm-text">MARGYN Backup</div><div className="text-[10px] text-nm-dim mt-1">Managed local data · one archive</div></div><span className="ml-auto text-[10px] text-emerald-400">Ready</span></div>
      <div className="flex gap-2 mt-3"><div className="flex-1 rounded-xl border border-nm-edge bg-nm-raise p-3 text-center"><ArrowDownToLine size={18} className="mx-auto text-nm-accent"/><div className="mt-2 text-[11px] text-nm-text font-semibold">Create Backup</div></div><div className="flex-1 rounded-xl border border-nm-edge bg-nm-raise p-3 text-center"><Upload size={18} className="mx-auto text-nm-muted"/><div className="mt-2 text-[11px] text-nm-text font-semibold">Restore</div></div></div>
      <div className="mt-3 text-[10px] text-amber-400 flex items-center gap-2"><ShieldCheck size={13}/> Restore replaces current managed data</div>
    </MiniWindow>
  );
}

export default function HelpCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const activeSlide = SLIDES[activeIndex];
  const grouped = useMemo(() => {
    const result: { name: string; items: { slide: HelpSlide; index: number }[] }[] = [];
    SLIDES.forEach((slide, index) => {
      let group = result.find((item) => item.name === slide.section);
      if (!group) { group = { name: slide.section, items: [] }; result.push(group); }
      group.items.push({ slide, index });
    });
    return result;
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => closeRef.current?.focus(), 40);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); return; }
      if (event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); setActiveIndex((value) => Math.min(SLIDES.length - 1, value + 1)); return; }
      if (event.key === "ArrowLeft") { event.preventDefault(); event.stopPropagation(); setActiveIndex((value) => Math.max(0, value - 1)); return; }
      if (event.key === "Home") { event.preventDefault(); event.stopPropagation(); setActiveIndex(0); return; }
      if (event.key === "End") { event.preventDefault(); event.stopPropagation(); setActiveIndex(SLIDES.length - 1); return; }
      // Do not let application shortcuts act on the workspace behind this tour.
      if ((event.ctrlKey || event.metaKey || event.altKey) && event.key.length === 1) {
        event.preventDefault(); event.stopPropagation();
      }
      if (event.key === "Tab" && panelRef.current) {
        const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])"));
        if (!focusable.length) return;
        const first = focusable[0]; const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, onClose]);

  if (!open || !activeSlide) return null;

  const Icon = activeSlide.icon;
  const progress = ((activeIndex + 1) / SLIDES.length) * 100;
  const goTo = (index: number) => setActiveIndex(Math.max(0, Math.min(SLIDES.length - 1, index)));

  return (
    <ModalPortal active={open} priority={20}>
      <div className="fixed inset-0 z-[2147483646] flex items-center justify-center bg-nm-deep/95 p-2 sm:p-4 lg:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="margyn-help-title"
          aria-describedby="margyn-help-description"
          dir="ltr"
          className="relative flex h-[min(920px,96dvh)] w-[min(1500px,98vw)] flex-col overflow-hidden rounded-[24px] border border-white/10 bg-nm-deep text-nm-text shadow-[0_12px_42px_rgba(0,0,0,.24)] outline-none"
          onMouseDown={(event) => event.stopPropagation()}
        >

          <header className="relative z-10 flex shrink-0 items-center justify-between gap-4 border-b border-nm-edge bg-nm-panel/90 px-4 py-3 sm:px-6 sm:py-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-nm-accent/30 bg-nm-accent/10 text-nm-accent"><CircleHelp size={21}/></div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h1 id="margyn-help-title" className="text-sm font-bold tracking-tight sm:text-base">MARGYN Help Center</h1><span className="rounded-full border border-nm-accent/25 bg-nm-accent/10 px-2 py-0.5 text-[10px] font-semibold text-nm-accent">QUICK GUIDE</span></div>
                <p id="margyn-help-description" className="mt-0.5 text-[11px] text-nm-dim sm:text-[12px]">A concise guide to the main features and workflows</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden text-left sm:block" dir="ltr"><div className="text-[11px] font-semibold tabular-nums text-nm-text">{String(activeIndex + 1).padStart(2, "0")} <span className="text-nm-dim">/ {String(SLIDES.length).padStart(2, "0")}</span></div><div className="mt-1 h-1 w-24 overflow-hidden rounded-full bg-nm-edge"><div className="h-full rounded-full bg-nm-accent transition-all duration-300" style={{ width: `${progress}%` }}/></div></div>
              <button ref={closeRef} type="button" onClick={onClose} aria-label="Close help" title="Close help (Esc)" className="flex h-9 w-9 items-center justify-center rounded-xl border border-nm-edge bg-nm-raise text-nm-muted transition hover:border-nm-accent/40 hover:bg-nm-accent/10 hover:text-nm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nm-accent"><X size={17}/></button>
            </div>
          </header>

          <div className="relative z-10 flex min-h-0 flex-1">
            <aside className="hidden w-[260px] shrink-0 flex-col border-r border-nm-edge bg-nm-panel/65 lg:flex">
              <div className="border-b border-nm-edge px-4 py-4"><div className="text-[11px] font-bold tracking-[.16em] text-nm-dim">GUIDE CONTENTS</div><div className="mt-1 text-xs text-nm-muted">Select a chapter to jump directly to it.</div></div>
              <nav aria-label="Help chapters" className="min-h-0 flex-1 overflow-y-auto p-2.5">
                {grouped.map((group) => <div key={group.name} className="mb-4"><div className="px-2 pb-1.5 pt-1 text-[10px] font-bold tracking-wide text-nm-dim">{group.name}</div><div className="space-y-1">{group.items.map(({ slide, index }) => { const ActiveIcon = slide.icon; const selected = index === activeIndex; return <button key={slide.id} type="button" onClick={() => goTo(index)} aria-current={selected ? "step" : undefined} className={`group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${selected ? "border border-nm-accent/30 bg-nm-accent/10 text-nm-text" : "border border-transparent text-nm-muted hover:bg-nm-raise hover:text-nm-text"}`}><span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${selected ? "bg-nm-accent text-nm-accent-ink" : "bg-nm-raise text-nm-dim group-hover:text-nm-accent"}`}><ActiveIcon size={14}/></span><span className="min-w-0 flex-1 truncate text-[11px] font-medium">{slide.label}</span><span className={`text-[10px] tabular-nums ${selected ? "text-nm-accent" : "text-nm-dim"}`}>{String(index + 1).padStart(2, "0")}</span></button>; })}</div></div>)}
              </nav>
              <div className="border-t border-nm-edge p-3"><div className="rounded-xl border border-nm-accent/20 bg-nm-accent/5 p-3"><div className="flex items-center gap-2 text-[11px] font-semibold text-nm-text"><Keyboard size={13} className="text-nm-accent"/> KEYBOARD GUIDE</div><p className="mt-1 text-[10px] leading-5 text-nm-dim">Left Arrow: Previous · Right Arrow: Next · Esc: Close</p></div></div>
            </aside>

            <main className="flex min-w-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-nm-edge bg-nm-panel/45 px-3 py-2 lg:hidden">
                {SLIDES.map((slide, index) => <button key={slide.id} type="button" onClick={() => goTo(index)} aria-current={index === activeIndex ? "step" : undefined} className={`shrink-0 rounded-lg border px-3 py-1.5 text-[11px] transition ${index === activeIndex ? "border-nm-accent/40 bg-nm-accent/10 text-nm-accent" : "border-nm-edge bg-nm-raise text-nm-muted"}`}>{String(index + 1).padStart(2, "0")} · {slide.label}</button>)}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 xl:p-8">
                <div className="mx-auto grid min-h-full max-w-[1120px] grid-cols-1 items-center gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(380px,.95fr)] xl:gap-10">
                  <section className="flex min-w-0 flex-col justify-center">
                    <div className="mb-4 flex items-center gap-2"><span className="rounded-full border border-nm-accent/25 bg-nm-accent/10 px-3 py-1 text-[10px] font-bold tracking-wide text-nm-accent">{activeSlide.section}</span><span className="text-[11px] text-nm-dim">Step {activeIndex + 1} of {SLIDES.length}</span></div>
                    <div className="mb-4 flex items-start gap-3"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-nm-accent/30 bg-nm-accent/10 text-nm-accent "><Icon size={24}/></div><div className="min-w-0"><h2 className="text-xl font-bold leading-relaxed tracking-tight text-nm-text sm:text-2xl xl:text-[28px]">{activeSlide.title}</h2><p className="mt-1 text-xs leading-7 text-nm-muted sm:text-[13px]">{activeSlide.subtitle}</p></div></div>

                    <div className="space-y-3">
                      {activeSlide.points.map((point, index) => <div key={`${activeSlide.id}-${point.title}`} className="flex gap-3 rounded-xl border border-nm-edge/80 bg-nm-panel/65 p-3.5 transition hover:border-nm-accent/25"><span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-nm-accent/10 text-[11px] font-bold tabular-nums text-nm-accent">{index + 1}</span><div className="min-w-0"><h3 className="text-[12px] font-bold text-nm-text">{point.title}</h3><p className="mt-1 text-[11px] leading-6 text-nm-muted sm:text-[12px]">{point.description}</p></div></div>)}
                    </div>

                    {activeSlide.tip && <div className="mt-4 flex gap-2.5 rounded-xl border border-nm-accent/25 bg-nm-accent/7 p-3.5"><Sparkles size={15} className="mt-0.5 shrink-0 text-nm-accent"/><p className="text-[11px] leading-6 text-nm-muted"><strong className="text-nm-accent">TIP: </strong>{activeSlide.tip}</p></div>}
                  </section>

                  <section className="flex min-w-0 flex-col justify-center rounded-[22px] border border-nm-edge bg-nm-panel/45 p-3.5 sm:p-5">
                    <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2 text-[11px] font-bold text-nm-text"><PanelLeft size={13} className="text-nm-accent"/> FEATURE PREVIEW</div><span className="text-[10px] text-nm-dim">MARGYN UI GUIDE</span></div>
                    <Visual kind={activeSlide.visual}/>
                    <p className="mt-3 text-center text-[10px] leading-5 text-nm-dim">This illustration is a feature preview, not a screenshot of your personal documents or account.</p>
                  </section>
                </div>
              </div>

              <footer className="relative flex shrink-0 items-center justify-between gap-3 border-t border-nm-edge bg-nm-panel/90 px-3 py-3 sm:px-6 sm:py-4">
                <button type="button" onClick={() => goTo(activeIndex - 1)} disabled={activeIndex === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-nm-edge bg-nm-raise px-3.5 text-[11px] font-semibold text-nm-muted transition hover:border-nm-accent/35 hover:text-nm-text disabled:cursor-not-allowed disabled:opacity-35"><ChevronLeft size={15}/> Previous</button>
                <div className="hidden flex-1 items-center justify-center gap-1.5 sm:flex">{SLIDES.map((slide, index) => <button key={slide.id} type="button" onClick={() => goTo(index)} aria-label={`Go to step ${index + 1}`} aria-current={index === activeIndex ? "step" : undefined} className={`h-1.5 rounded-full transition-all ${index === activeIndex ? "w-7 bg-nm-accent" : index < activeIndex ? "w-2 bg-nm-accent/45" : "w-2 bg-nm-edge hover:bg-nm-muted"}`}/>)}</div>
                <div className="flex items-center gap-2"><span className="hidden text-[10px] text-nm-dim sm:inline">{activeIndex + 1} / {SLIDES.length}</span><button type="button" onClick={() => activeIndex === SLIDES.length - 1 ? onClose() : goTo(activeIndex + 1)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-nm-accent/35 bg-nm-accent px-4 text-[11px] font-bold text-nm-accent-ink shadow-[0_5px_18px_rgb(var(--nm-accent)/.18)] transition hover:brightness-110">{activeIndex === SLIDES.length - 1 ? "Finish" : "Next"}{activeIndex === SLIDES.length - 1 ? <Check size={15}/> : <ChevronRight size={15}/>}</button></div>
              </footer>
            </main>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
