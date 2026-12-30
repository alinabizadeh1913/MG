/** Shared types for MARGYN's AI subsystem (renderer side). */

export type AiKind = "lesson" | "quiz";

export type FreeTier = "possible" | "none-known" | "unknown";

export interface ProviderStatus {
  configured: boolean;
  persisted: boolean;
  stale?: boolean;
  baseUrl?: string;
  enabled?: boolean;
  keyCount?: number;
}

export interface ProviderMeta {
  id: string;
  name: string;
  baseUrl: string;
  keyUrl: string;
  contextTokens: number;
  suggestedModels: string[];
  freeTier: FreeTier;
  note: string;
  capabilities: {
    text: boolean;
    images: boolean | "model";
    stream: boolean;
    json: "native" | "prompt" | "model";
  };
  customBase: boolean;
  status: ProviderStatus;
}

export interface NormImage {
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string; // base64 (no data: prefix)
  /** Original PDF page dimensions in PDF points, when rendered from a page. */
  pageWidth?: number;
  pageHeight?: number;
}

export interface NormMessage {
  role: "user" | "assistant";
  text: string;
  images?: NormImage[];
}

export interface WebSearchSource {
  title: string;
  url: string;
  content?: string;
  score?: number;
  publishedDate?: string | null;
}

export type ChatSearchMode = "auto" | "native" | "external";
export type ReasoningEffort = "low" | "medium" | "high";

export interface NormRequest {
  system?: string;
  messages: NormMessage[];
  json?: boolean;
  stream?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
  /** Optional adaptive provider-native reasoning mode. */
  thinking?: boolean;
  reasoningEffort?: ReasoningEffort;
  /** Provider-native web search is used only when the selected model advertises support. */
  webSearchMode?: "native";
}

export interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface AiResult {
  text: string;
  usage: AiUsage;
  finishReason: string | null;
  truncated: boolean;
  model: string;
  providerId: string;
  attempts?: number;
  keyName?: string;
  keysTried?: number;
  rateLimit?: Record<string, string>;
  sources?: WebSearchSource[];
}

export interface AiErrorInfo {
  code:
    | "auth"
    | "forbidden"
    | "rate_limit"
    | "quota"
    | "context_length"
    | "unsupported_model"
    | "unsupported_input"
    | "bad_request"
    | "server"
    | "network"
    | "dns"
    | "tls"
    | "region"
    | "busy"
    | "billing_blocked"
    | "free_limit_reached"
    | "free_fallback_violation"
    | "free_model_mismatch"
    | "timeout"
    | "cancelled"
    | "invalid_response"
    | "not_configured"
    | "unknown";
  message: string;
  retryable?: boolean;
  status?: number;
  retryAfterMs?: number;
  providerId?: string;
}

export interface FallbackEntry {
  providerId: string;
  /** Legacy settings field. Zero-Cost Lock ignores all provider fallbacks. */
  auto: boolean;
}

import { DEFAULT_PERSISTENCE, type PersistenceSettings } from "./persistence";

export interface LessonDefaults {
  /** teaching style id from TEACHING_STYLES */
  teachingStyle: string;
  /** explanatory depth passed into the lesson prompt builder */
  depth: string;
  /** default learner name injected into lesson prompts that use {{student_name}} */
  studentName: string;
}

export interface QuizDefaults {
  questionCount: number;
  difficultyDistribution: Record<Difficulty, number>;
  language: string;
  examStyle: string;
  showAnswers: "after_submit" | "immediately";
  includeExplanations: boolean;
}

export interface AiSettings {
  /** User profile shown in AI Settings — first name is the primary display name for chat. */
  userFirstName: string;
  /** Optional family / last name (English or any script). */
  userLastName: string;
  /**
   * Active (primary) provider used across lesson, quiz and chat.
   * Must be enabled + configured; null = automatic ranking among connected routes.
   */
  preferredProvider: string | null;
  /**
   * Explicit failover order after the active provider.
   * Providers listed here are tried in this order on limit/quota/auth errors
   * before any automatic ranking of remaining routes.
   */
  providerPriority: string[];
  /** persisted mirror of provider enable/disable choices (the main process remains authoritative) */
  providerAvailability: Record<string, boolean>;
  /** persisted billing-policy snapshot; policy enforcement remains in the Electron main process */
  billingMode: "FREE_ONLY" | "PAID_ENABLED";
  /** chosen model per provider id */
  models: Record<string, string>;
  fallbacks: FallbackEntry[];
  /** when true, ask before switching to another provider/model on limit errors */
  confirmSwitch: boolean;
  /**
   * when true (and confirmSwitch is false), exhausted/rate-limited routes
   * automatically continue to the next candidate ordered by model strength.
   * when false, switching only happens if the user confirms (confirmSwitch)
   * or is not attempted beyond the primary route.
   */
  autoSwitchOnLimit: boolean;
  /** prefer providers that may offer a free tier when choosing automatically */
  freeFirst: boolean;
  /** default output language for lessons (empty = follow source) */
  language: string;
  /** When enabled, attach rendered PDF page images across all AI source workflows. */
  sendPageImages: boolean;
  /** defaults that are applied by the Lesson workspace */
  lessonDefaults: LessonDefaults;
  /** defaults that are applied by the Quiz workspace */
  quizDefaults: QuizDefaults;
  defaultTemplate: { lesson?: string; quiz?: string };
  /** what is kept, where (see persistence.ts) */
  persistence: PersistenceSettings;
  /** legacy additional instructions field, retained for compatibility */
  customInstructions: string;
  /**
   * Display direction for all chat messages (global + project).
   * "auto" detects RTL scripts (Persian/Arabic/Hebrew/…) vs LTR per message.
   */
  chatTextDir: "auto" | "rtl" | "ltr";
  /** Default Chat web-search toggle; individual conversations may turn it off. */
  chatSearchEnabled: boolean;
  /** Default search routing: native when supported, otherwise external Tavily. */
  chatSearchMode: ChatSearchMode;
  /** Explicit consent for provider-native Search, which can use billable provider tool quota. */
  chatNativeSearchAcknowledged: boolean;
  /** Default reasoning toggle for models that support an explicit thinking mode. */
  chatThinkingEnabled: boolean;
  /** Persisted reasoning depth used when an explicit Thinking toggle is enabled. */
  chatReasoningEffort: ReasoningEffort;
}

/**
 * A safe partial-update shape for AI settings.
 * Nested settings objects are intentionally partial because the persistence
 * layer merges their leaves with the latest durable snapshot. This keeps UI
 * controls from needing to resend unrelated defaults and avoids stale-state
 * overwrites when multiple settings panels update concurrently.
 */
export type AiSettingsPatch =
  Omit<Partial<AiSettings>, "lessonDefaults" | "quizDefaults" | "persistence"> & {
    lessonDefaults?: Partial<LessonDefaults>;
    quizDefaults?: Omit<Partial<QuizDefaults>, "difficultyDistribution"> & {
      difficultyDistribution?: Partial<Record<Difficulty, number>>;
    };
    persistence?: Omit<Partial<PersistenceSettings>, "overrides"> & {
      overrides?: Partial<PersistenceSettings["overrides"]>;
    };
  };

export const DEFAULT_AI_SETTINGS: AiSettings = {
  userFirstName: "",
  userLastName: "",
  preferredProvider: null,
  providerPriority: [],
  providerAvailability: {},
  billingMode: "FREE_ONLY",
  models: {},
  fallbacks: [],
  confirmSwitch: false,
  autoSwitchOnLimit: true,
  freeFirst: true,
  language: "Persian",
  sendPageImages: false,
  lessonDefaults: { teachingStyle: "university", depth: "deep", studentName: "" },
  quizDefaults: {
    questionCount: 10,
    difficultyDistribution: { easy: 0, normal: 0, hard: 0, very_hard: 7, expert: 3 },
    language: "Persian",
    examStyle: "",
    showAnswers: "after_submit",
    includeExplanations: false,
  },
  defaultTemplate: {},
  persistence: DEFAULT_PERSISTENCE,
  customInstructions: "",
  chatTextDir: "auto",
  chatSearchEnabled: false,
  chatSearchMode: "auto",
  chatNativeSearchAcknowledged: false,
  chatThinkingEnabled: false,
  chatReasoningEffort: "high",
};

export interface SourcePage {
  page: number;
  text: string;
  image?: NormImage | null;
}

export type Difficulty = "easy" | "normal" | "hard" | "very_hard" | "expert";
export const DIFFICULTIES: Difficulty[] = ["easy", "normal", "hard", "very_hard", "expert"];

export type QuestionType =
  | "multiple_choice"
  | "true_false"
  | "short_answer"
  | "conceptual"
  | "definition"
  | "application"
  | "scenario"
  | "comparison"
  | "calculation"
  | "essay";

export type QuestionFormat = "mcq" | "tf" | "open";

export interface QuizQuestion {
  id: string;
  slot?: number;
  type: QuestionType;
  format: QuestionFormat;
  difficulty: Difficulty;
  prompt: string;
  choices?: string[];
  /** indices into choices (mcq) */
  correct?: number[];
  /** true/false answer */
  tf?: boolean;
  /** model answer for open questions */
  answer?: string;
  keyPoints?: string[];
  explanation: string;
  sourcePages: number[];
  evidence?: string;
  /** flags such as "unverified" | "needs-context" | "multi-answer" */
  flags: string[];
}

export interface QuizConfig {
  total: number;
  distribution: Record<Difficulty, number>;
  types: QuestionType[];
  /** answer format for analytical types (conceptual, application…) */
  analyticalFormat: "mcq" | "open";
  choicesCount: number;
  allowMultiple: boolean;
  includeExplanations: boolean;
  showAnswers: "after_submit" | "immediately";
  language: string;
  examStyle: string;
  focus: string;
}
