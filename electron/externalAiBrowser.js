'use strict';

const net = require('node:net');

const DEFAULT_PROVIDERS = Object.freeze([
  { id: 'chatgpt', name: 'ChatGPT', company: 'OpenAI', url: 'https://chatgpt.com/', brand: 'openai', category: 'General' },
  { id: 'grok', name: 'Grok', company: 'xAI', url: 'https://grok.com/', brand: 'grok', category: 'General' },
  { id: 'claude', name: 'Claude', company: 'Anthropic', url: 'https://claude.ai/', brand: 'claude', category: 'General' },
  { id: 'gemini', name: 'Gemini', company: 'Google', url: 'https://gemini.google.com/app', brand: 'gemini', category: 'General' },
  { id: 'deepseek', name: 'DeepSeek', company: 'DeepSeek', url: 'https://chat.deepseek.com/', brand: 'deepseek', category: 'General' },
  { id: 'qwen', name: 'Qwen Chat', company: 'Alibaba', url: 'https://chat.qwen.ai/', brand: 'qwen', category: 'General' },
  { id: 'copilot', name: 'Copilot', company: 'Microsoft', url: 'https://copilot.microsoft.com/', brand: 'copilot', category: 'General' },
  { id: 'perplexity', name: 'Perplexity', company: 'Perplexity AI', url: 'https://www.perplexity.ai/', brand: 'perplexity', category: 'Research' },
  { id: 'mistral', name: 'Le Chat', company: 'Mistral AI', url: 'https://chat.mistral.ai/', brand: 'mistral', category: 'General' },
  { id: 'poe', name: 'Poe', company: 'Quora', url: 'https://poe.com/', brand: 'poe', category: 'Multi-model' },
  { id: 'meta-ai', name: 'Meta AI', company: 'Meta', url: 'https://www.meta.ai/', brand: 'metaai', category: 'General' },
  { id: 'kimi', name: 'Kimi', company: 'Moonshot AI', url: 'https://www.kimi.com/', brand: 'kimi', category: 'General' },
  { id: 'you', name: 'You.com', company: 'You.com', url: 'https://you.com/', brand: 'you', category: 'Research' },
  { id: 'huggingchat', name: 'HuggingChat', company: 'Hugging Face', url: 'https://huggingface.co/chat/', brand: 'huggingface', category: 'Multi-model' },
  { id: 'pi', name: 'Pi', company: 'Inflection AI', url: 'https://hey.pi.ai/', brand: 'pi', category: 'General' },
  { id: 'dola', name: 'Dola', company: 'ByteDance', url: 'https://www.dola.com/chat/', brand: 'dola', category: 'General' },
  { id: 'z-ai', name: 'Z.ai Chat', company: 'Zhipu AI', url: 'https://chat.z.ai/', brand: 'zai', category: 'General' },
  { id: 'minimax', name: 'MiniMax Agent', company: 'MiniMax', url: 'https://agent.minimax.io/', brand: 'minimax', category: 'General' },
  { id: 'longcat', name: 'LongCat', company: 'Meituan', url: 'https://longcat.ai/', brand: 'longcat', category: 'General' },
  { id: 'duck-ai', name: 'Duck.ai', company: 'DuckDuckGo', url: 'https://duck.ai/', brand: 'duckduckgo', category: 'Research' },
  { id: 'kagi', name: 'Kagi Assistant', company: 'Kagi', url: 'https://kagi.com/assistant', brand: 'kagi', category: 'Research' },
  { id: 'deepai', name: 'DeepAI Chat', company: 'DeepAI', url: 'https://deepai.com/chat', brand: 'deepai', category: 'Research' },
  { id: 'lmarena', name: 'LMArena', company: 'LMArena', url: 'https://lmarena.ai/', brand: 'lmarena', category: 'Multi-model' },
  { id: 'openrouter', name: 'OpenRouter Chat', company: 'OpenRouter', url: 'https://openrouter.ai/chat', brand: 'openrouter', category: 'Multi-model' },
  { id: 'venice', name: 'Venice AI', company: 'Venice', url: 'https://venice.ai/chat', brand: 'venice', category: 'Multi-model' },
  { id: 'hix', name: 'HIX AI', company: 'HIX', url: 'https://hix.ai/ai-chat', brand: 'hix', category: 'Multi-model' },
  { id: 'monica', name: 'Monica', company: 'Monica', url: 'https://monica.im/home/chat', brand: 'monica', category: 'Multi-model' },
  { id: 'sider', name: 'Sider', company: 'Sider', url: 'https://sider.ai/chat', brand: 'sider', category: 'Multi-model' },
  { id: 'genspark', name: 'Genspark AI Chat', company: 'Genspark', url: 'https://www.genspark.ai/', brand: 'genspark', category: 'Agent' },
  { id: 'character-ai', name: 'Character.AI', company: 'Character Technologies', url: 'https://character.ai/', brand: 'characterai', category: 'Companion & Character' },
  { id: 'replika', name: 'Replika', company: 'Luka', url: 'https://replika.com/app', brand: 'replika', category: 'Companion & Character' },
  { id: 'nomi', name: 'Nomi', company: 'Nomi', url: 'https://nomi.ai/', brand: 'nomi', category: 'Companion & Character' },
  { id: 'kindroid', name: 'Kindroid', company: 'Kindroid', url: 'https://kindroid.ai/', brand: 'kindroid', category: 'Companion & Character' },
  { id: 'polybuzz', name: 'PolyBuzz', company: 'PolyBuzz', url: 'https://www.polybuzz.ai/', brand: 'polybuzz', category: 'Companion & Character' },
  { id: 'chathub', name: 'ChatHub', company: 'ChatHub', url: 'https://app.chathub.gg/', brand: 'chathub', category: 'Multi-model' },
  { id: 'merlin', name: 'Merlin AI', company: 'Merlin', url: 'https://www.getmerlin.in/uk/chat', brand: 'merlin', category: 'Multi-model' },
  { id: 'chatllm', name: 'ChatLLM', company: 'Abacus.AI', url: 'https://chatllm.abacus.ai/', brand: 'abacus', category: 'Multi-model' },
  { id: 'ai-dungeon', name: 'AI Dungeon', company: 'Latitude', url: 'https://aidungeon.com/', brand: 'aidungeon', category: 'Creative & Story' },
]);
const PROVIDER_BY_ID = new Map(DEFAULT_PROVIDERS.map((provider) => [provider.id, provider]));
const ACCOUNT_SCHEMA = 2;
const ACCOUNT_ID_RE = /^[a-f0-9]{32}$/i;
const TAB_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;
const TRUSTED_AUTH_DOMAIN_ROOTS = Object.freeze([
  'google.com', 'microsoft.com', 'microsoftonline.com', 'live.com', 'office.com', 'outlook.com',
  'apple.com', 'icloud.com', 'github.com', 'x.com', 'twitter.com', 'facebook.com', 'meta.com',
  'auth0.com', 'okta.com', 'workos.com', 'onelogin.com', 'clerk.com', 'authkit.app',
]);
const PROVIDER_DOMAIN_ROOTS = Object.freeze({
  chatgpt: ['chatgpt.com', 'openai.com'], grok: ['grok.com', 'x.ai', 'x.com', 'twitter.com'],
  claude: ['claude.ai', 'anthropic.com'], gemini: ['google.com'], deepseek: ['deepseek.com'],
  qwen: ['qwen.ai', 'alibaba.com', 'taobao.com'], copilot: ['microsoft.com', 'microsoftonline.com', 'live.com', 'office.com', 'outlook.com'],
  perplexity: ['perplexity.ai'], mistral: ['mistral.ai'], poe: ['poe.com', 'quora.com'],
  'meta-ai': ['meta.ai', 'meta.com', 'facebook.com'], kimi: ['kimi.com', 'moonshot.cn'],
  you: ['you.com'], huggingchat: ['huggingface.co', 'hf.co'],
  pi: ['pi.ai'], dola: ['dola.com'], 'z-ai': ['z.ai'], minimax: ['minimax.io'],
  longcat: ['longcat.ai'], 'duck-ai': ['duck.ai', 'duckduckgo.com'], kagi: ['kagi.com'],
  deepai: ['deepai.com', 'deepai.org'], lmarena: ['lmarena.ai'], openrouter: ['openrouter.ai'],
  venice: ['venice.ai'], hix: ['hix.ai'], monica: ['monica.im'], sider: ['sider.ai'],
  genspark: ['genspark.ai'], 'character-ai': ['character.ai'], replika: ['replika.com'],
  nomi: ['nomi.ai'], kindroid: ['kindroid.ai'], polybuzz: ['polybuzz.ai'],
  chathub: ['chathub.gg'], merlin: ['getmerlin.in'], chatllm: ['abacus.ai'], 'ai-dungeon': ['aidungeon.com'],
});

function shortcutComboFromInput(input) {
  if (!input || (input.type && input.type !== 'keyDown')) return '';
  const rawKey = String(input.key || '').toLowerCase();
  const code = String(input.code || '');
  const ignoredRawKeys = new Set(['unidentified', 'dead', 'process', 'compose', 'unknown']);
  const aliases = {
    ' ': 'space', spacebar: 'space', enter: 'enter', return: 'enter', delete: 'delete', del: 'delete',
    escape: 'escape', esc: 'escape', pageup: 'pageup', pagedown: 'pagedown',
    arrowup: 'arrowup', arrowdown: 'arrowdown', arrowleft: 'arrowleft', arrowright: 'arrowright',
    '+': 'equal', '=': 'equal', '-': 'minus', subtract: 'minus', add: 'equal',
    numpadadd: 'equal', numpadsubtract: 'minus', numpaddecimal: 'decimal',
  };

  // Preserve semantic Delete when a pen/tablet driver maps its button to a
  // keypad decimal scancode. Otherwise prefer the physical code for printable
  // keys so the active input language never changes a binding (KeyU is stable).
  let token = (rawKey === 'delete' || rawKey === 'del') ? 'delete' : '';
  let match = /^Key([A-Z])$/i.exec(code);
  if (!token && match) token = match[1].toLowerCase();
  if (!token && (match = /^(?:Digit|Numpad)([0-9])$/i.exec(code))) token = match[1];
  if (!token) {
    const physicalAliases = {
      Equal: 'equal', Minus: 'minus', Space: 'space', NumpadAdd: 'equal',
      NumpadSubtract: 'minus', NumpadDecimal: 'decimal',
      Backquote: 'backquote', Backslash: 'backslash', BracketLeft: 'bracketleft',
      BracketRight: 'bracketright', Comma: 'comma', Period: 'period', Quote: 'quote',
      Semicolon: 'semicolon', Slash: 'slash', IntlBackslash: 'intlbackslash',
      IntlRo: 'intlro', IntlYen: 'intlyen', NumpadMultiply: 'multiply',
      NumpadDivide: 'divide', NumpadEqual: 'equal', NumpadComma: 'comma',
    };
    token = physicalAliases[code] || '';
  }
  if (!token && code && /^(Control|Shift|Alt|Meta)(Left|Right)?$/i.test(code)) return '';

  // Named keys are semantic; use KeyboardEvent.key when no printable
  // physical key was identified.
  if (!token && rawKey && !ignoredRawKeys.has(rawKey)) {
    token = aliases[rawKey] || rawKey;
    if (['control', 'ctrl', 'shift', 'alt', 'altgraph', 'meta', 'os', 'cmd'].includes(token)) return '';
  }
  if (!token && code) token = String(code).toLowerCase();
  if (!token) return '';

  const modifiers = new Set(Array.isArray(input.modifiers) ? input.modifiers.map((item) => String(item).toLowerCase()) : []);
  const hasControl = !!(input.control || input.ctrlKey || input.meta || input.metaKey || modifiers.has('control') || modifiers.has('ctrl') || modifiers.has('meta') || modifiers.has('command'));
  const hasAlt = !!(input.alt || input.altKey || modifiers.has('alt') || modifiers.has('altgraph'));
  const hasShift = !!(input.shift || input.shiftKey || modifiers.has('shift'));
  const parts = [];
  if (hasControl) parts.push('ctrl');
  if (hasAlt) parts.push('alt');
  if (hasShift && !(parts.length === 0 && (token === 'equal' || token === 'minus'))) parts.push('shift');
  parts.push(token);
  return parts.join('+');
}
function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  const ipVersion = net.isIP(host);
  if (ipVersion === 6) return host === '::' || host === '::1' || host.startsWith('::ffff:') || /^[f][c-d]/.test(host) || /^fe[89ab]/.test(host) || /^ff/.test(host);
  if (ipVersion === 4) {
    const [a, b] = host.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  return false;
}
function isSafeExternalAiUrl(rawUrl) {
  try { const url = new URL(String(rawUrl || '')); return url.protocol === 'https:' && !url.username && !url.password && !isPrivateOrLocalHost(url.hostname); }
  catch { return false; }
}
function hostMatchesDomainRoot(hostname, root) {
  const host = String(hostname || '').toLowerCase(); const domain = String(root || '').toLowerCase();
  return !!host && !!domain && (host === domain || host.endsWith(`.${domain}`));
}
function isAllowedExternalAiNavigation(rawUrl, providerId) {
  if (!isSafeExternalAiUrl(rawUrl)) return false;
  const provider = PROVIDER_BY_ID.get(String(providerId || ''));
  if (!provider) return false;
  try {
    const host = new URL(String(rawUrl)).hostname.toLowerCase();
    const roots = PROVIDER_DOMAIN_ROOTS[provider.id] || [new URL(provider.url).hostname.toLowerCase()];
    return roots.some((root) => hostMatchesDomainRoot(host, root)) || TRUSTED_AUTH_DOMAIN_ROOTS.some((root) => hostMatchesDomainRoot(host, root));
  } catch { return false; }
}
function isAllowedAnyExternalAiNavigation(rawUrl) {
  return DEFAULT_PROVIDERS.some((provider) => isAllowedExternalAiNavigation(rawUrl, provider.id));
}
function cleanName(value) { return String(value || '').trim().replace(/[\u0000-\u001f]/g, '').slice(0, 56); }
function normalizeTab(tab) {
  if (!tab || typeof tab !== 'object') return null;
  const id = String(tab.id || ''); const providerId = String(tab.providerId || '');
  if (!TAB_ID_RE.test(id) || !PROVIDER_BY_ID.has(providerId)) return null;
  return { id, providerId, title: String(tab.title || PROVIDER_BY_ID.get(providerId).name).slice(0, 100) };
}
function normalizeAccount(account) {
  if (!account || typeof account !== 'object') return null;
  const id = String(account.id || ''); const name = cleanName(account.name);
  if (!ACCOUNT_ID_RE.test(id) || !name) return null;
  const createdAt = Number.isFinite(Number(account.createdAt)) ? Number(account.createdAt) : Date.now();
  const updatedAt = Number.isFinite(Number(account.updatedAt)) ? Number(account.updatedAt) : createdAt;
  const tabs = Array.isArray(account.tabs) ? account.tabs.map(normalizeTab).filter(Boolean) : [];
  return { id: id.toLowerCase(), name, createdAt, updatedAt, order: Number.isFinite(Number(account.order)) ? Number(account.order) : createdAt, tabs, activeTabId: tabs.some((tab) => tab.id === account.activeTabId) ? account.activeTabId : (tabs[0]?.id || null) };
}

function createExternalAiBrowser({ app, WebContentsView, session, fs, path, crypto, clipboard = null, getMainWindow, safeStorage = null, getAiBridgeShortcuts = () => ({}), isShortcutRecording = () => false, dispatchShortcut = () => {}, onPerformanceEvent = () => {} }) {
  if (!app || !WebContentsView || !session || !fs || !path || !crypto || typeof getMainWindow !== 'function') throw new TypeError('External AI browser requires Electron and filesystem dependencies.');
  const tabs = new Map();
  const configuredSessions = new WeakSet();
  const sessionsByAccount = new Map();
  const sessionOperations = new Map();
  const accountsBeingCleared = new Set();
  const accountsFile = () => path.join(app.getPath('userData'), 'external-ai-accounts.json');
  const legacyProfilesFile = () => path.join(app.getPath('userData'), 'external-ai-profiles.json');
  let accountsCache = null;
  let activeAccountId = null;
  // Set while a backup reads the browser profiles; page opens wait for it.
  let backupLock = null;
  const pendingOpens = new Set();
  // False until the splash screen fully dismisses — BrowserViews must stay hidden above HTML.
  let appSurfaceReady = false;
  const emitPerformanceEvent = (event) => {
    try { onPerformanceEvent({ at: new Date().toISOString(), ...event }); }
    catch { /* instrumentation must never affect browser behaviour */ }
  };

  // Keep the embedded pages on Electron's bundled Chromium version, but do not
  // expose the Electron product token to websites. This makes provider-side
  // responsive/client feature detection behave much closer to ordinary Chrome
  // without spoofing a different browser version or weakening web security.
  function applyBrowserLikeDefaults(webContents) {
    try {
      const current = String(webContents.getUserAgent?.() || "");
      const browserLike = current.replace(/\s+Electron\/[\d.]+/gi, "").trim();
      if (browserLike && browserLike !== current) webContents.setUserAgent(browserLike);
    } catch { /* use Chromium's built-in default if the API is unavailable */ }
    try { webContents.setZoomFactor?.(1); } catch {}
  }

  function writeJsonAtomic(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const backup = `${file}.bak`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    const hadTarget = fs.existsSync(file);
    if (hadTarget) fs.copyFileSync(file, backup);
    try { fs.renameSync(temporary, file); }
    catch (firstError) {
      try { fs.rmSync(file, { force: true }); } catch {}
      try { fs.renameSync(temporary, file); }
      catch (replaceError) {
        if (hadTarget && fs.existsSync(backup)) {
          try { fs.renameSync(backup, file); } catch {}
        }
        try { fs.rmSync(temporary, { force: true }); } catch {}
        throw replaceError || firstError;
      }
    }
  }
  function readAccounts() {
    if (accountsCache) return accountsCache.map((account) => ({ ...account, tabs: account.tabs.map((tab) => ({ ...tab })) }));
    let raw = [];
    let hasCurrentStore = false;
    let parsed = null;
    let usedBackup = false;
    for (const [index, candidate] of [accountsFile(), `${accountsFile()}.bak`].entries()) {
      try {
        const value = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        if (Number(value?.schema) >= ACCOUNT_SCHEMA && Array.isArray(value?.accounts)) { parsed = value; usedBackup = index === 1; break; }
      } catch {}
    }
    if (parsed) {
      if (usedBackup) { try { fs.copyFileSync(`${accountsFile()}.bak`, accountsFile()); } catch {} }
      hasCurrentStore = true;
      raw = parsed.accounts;
      activeAccountId = typeof parsed.activeAccountId === 'string' ? parsed.activeAccountId : null;
    }
    if (!hasCurrentStore) quarantineUnreadableStore();
    if (!hasCurrentStore) {
      // Safe, one-time migration: each legacy provider-specific profile becomes
      // its own account with the SAME immutable ID, so its existing persistent
      // Chromium partition and login cookies remain exactly where they are.
      // We intentionally never merge old profiles because that would merge
      // identities and could expose one login to another account.
      try {
        const legacy = JSON.parse(fs.readFileSync(legacyProfilesFile(), 'utf8'));
        if (Array.isArray(legacy?.profiles)) raw = legacy.profiles.map((profile, index) => ({
          id: profile.id, name: profile.name, createdAt: profile.createdAt, updatedAt: profile.updatedAt,
          order: index, tabs: [], activeTabId: null,
        }));
      } catch {}
    }
    accountsCache = raw.map(normalizeAccount).filter(Boolean).sort((a, b) => a.order - b.order);
    if (!activeAccountId || !accountsCache.some((account) => account.id === activeAccountId)) activeAccountId = accountsCache[0]?.id || null;
    // Empty is a valid state (for example after the user deliberately deletes
    // their last account); the renderer offers a clear create-account action.
    persistAccounts();
    return accountsCache.map((account) => ({ ...account, tabs: account.tabs.map((tab) => ({ ...tab })) }));
  }
  // Called only when neither the store nor its backup could be used. Writing an
  // empty list over them would orphan every account partition (an apparent
  // logout). A read error (locked file, permissions) aborts without writing;
  // damaged content is moved aside, intact, for recovery.
  function quarantineUnreadableStore() {
    const stamp = Date.now();
    const present = [accountsFile(), `${accountsFile()}.bak`].filter((file) => fs.existsSync(file));
    for (const file of present) {
      try { fs.readFileSync(file, 'utf8'); }
      catch { throw new Error('MARGYN could not read your External AI account list. Nothing was changed; close other programs using it and restart.'); }
    }
    for (const file of present) fs.renameSync(file, `${file}.corrupt-${stamp}`);
  }
  function persistAccounts() {
    if (!accountsCache) return;
    writeJsonAtomic(accountsFile(), { schema: ACCOUNT_SCHEMA, activeAccountId, accounts: accountsCache });
  }
  function findAccount(accountId) {
    const id = String(accountId || '');
    if (!ACCOUNT_ID_RE.test(id)) return null;
    return readAccounts().find((account) => account.id === id.toLowerCase()) || null;
  }
  function accountPartition(accountId) {
    if (!ACCOUNT_ID_RE.test(String(accountId || ''))) throw new Error('Invalid External AI account.');
    return `persist:margyn-external-ai-${String(accountId).toLowerCase()}`;
  }
  function notify(tabId, type, extra = {}) {
    const win = getMainWindow();
    if (!win || win.isDestroyed?.() || !win.webContents || win.webContents.isDestroyed()) return;
    try { win.webContents.send('external-ai:event', { tabId, type, ...extra }); } catch {}
  }
  function currentWindowSize(win) {
    try { const size = win.getContentSize(); return { width: Math.max(0, Number(size?.[0]) || 0), height: Math.max(0, Number(size?.[1]) || 0) }; }
    catch { return { width: 0, height: 0 }; }
  }
  function safeBounds(input, win) {
    const size = currentWindowSize(win); const x = Math.max(0, Math.floor(Number(input?.x) || 0)); const y = Math.max(0, Math.floor(Number(input?.y) || 0));
    const width = Math.max(0, Math.min(Math.floor(Number(input?.width) || 0), size.width - x)); const height = Math.max(0, Math.min(Math.floor(Number(input?.height) || 0), size.height - y));
    if (width < 80 || height < 80) return null;
    return { x, y, width, height };
  }
  // ---- Cookie vault --------------------------------------------------------
  // Chromium drops session cookies on exit, which signs some services out. They
  // are kept OS-encrypted here, per account. "<id>.restore" holds the cookies of
  // an imported backup until that account's session is first configured.
  const sessionReady = new Map();
  const cookieTimers = new Map();
  const vaultFile = (accountId, kind) => path.join(app.getPath('userData'), 'external-ai-session-cookies', `${accountId}.${kind}`);
  const canUseVault = () => {
    try { return !!safeStorage?.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text'; }
    catch { return false; }
  };
  function cookieDetails(c) {
    const host = String(c.domain || '').replace(/^\./, '');
    const details = { url: `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite };
    if (!c.hostOnly) details.domain = c.domain;
    if (!c.session && c.expirationDate) details.expirationDate = c.expirationDate;
    // Electron 44's public cookies.set() contract does not expose a
    // partitionKey parameter. A partitioned cookie must never be downgraded
    // into an unpartitioned cookie by silently dropping that key. Backup
    // snapshots the cookie objects through session.cookies.get() because
    // Chromium keeps Network/Cookies open; loadVaultCookies() retains any
    // partitioned vault entry intact instead of silently changing its scope.
    return details;
  }
  async function loadVaultCookies(accountId, ses) {
    for (const kind of ['session', 'restore']) {
      const file = vaultFile(accountId, kind);
      try {
        const cookies = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
        let failed = 0;
        for (const cookie of cookies) {
          if (cookie.expirationDate && cookie.expirationDate < Date.now() / 1000) continue;
          // Electron 44's public Cookies.set API has no partitionKey field.
          // Keep the encrypted restore entry rather than turning a CHIPS
          // cookie into an ordinary cookie with weaker site isolation.
          if (cookie.partitionKey || cookie.partitionKeyOpaque) { failed++; continue; }
          try { await ses.cookies.set(cookieDetails(cookie)); } catch { failed++; }
        }
        if (failed) console.warn(`External AI: ${failed} saved cookie(s) could not be safely restored by the public Electron cookie API; encrypted data was retained where applicable.`);
        if (kind === 'restore' && failed === 0) { await ses.cookies.flushStore(); fs.rmSync(file, { force: true }); }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('External AI: saved cookies could not be restored; the file was kept.', error.message);
      }
    }
  }
  async function saveSessionCookies(accountId, ses) {
    if (!canUseVault() || !ses.cookies?.get) return;
    await sessionReady.get(accountId);
    if (accountsBeingCleared.has(accountId)) return;
    const cookies = (await ses.cookies.get({})).filter((cookie) => cookie.session);
    const file = vaultFile(accountId, 'session');
    if (!cookies.length) { fs.rmSync(file, { force: true }); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, safeStorage.encryptString(JSON.stringify(cookies)), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  function forgetVaultCookies(accountId) {
    clearTimeout(cookieTimers.get(accountId));
    for (const kind of ['session', 'restore']) fs.rmSync(vaultFile(accountId, kind), { force: true });
  }
  function watchCookies(accountId, ses) {
    if (!canUseVault()) return;
    if (['session', 'restore'].some((kind) => fs.existsSync(vaultFile(accountId, kind)))) sessionReady.set(accountId, loadVaultCookies(accountId, ses));
    // Debounced, so a crash loses at most a couple of seconds of sign-in changes.
    ses.cookies?.on?.('changed', () => {
      clearTimeout(cookieTimers.get(accountId));
      const timer = setTimeout(() => { void saveSessionCookies(accountId, ses).catch(() => {}); }, 2000);
      timer.unref?.();
      cookieTimers.set(accountId, timer);
    });
  }
  const DEFAULT_TAB_CLOSE_TIMEOUT_MS = 5000;
  const DEFAULT_SERVICE_WORKER_IDLE_TIMEOUT_MS = 5000;

  function waitForWebContentsDestroyed(webContents, timeoutMs) {
    if (!webContents || webContents.isDestroyed?.()) return Promise.resolve();
    if (typeof webContents.once !== 'function') {
      return Promise.reject(new Error('A browser page cannot be monitored while it closes; backup/shutdown was stopped for safety.'));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        webContents.removeListener?.('destroyed', onDestroyed);
        if (error) reject(error); else resolve();
      };
      const onDestroyed = () => finish();
      const timer = setTimeout(() => finish(new Error('An External AI page did not close within the safe timeout.')), timeoutMs);
      webContents.once('destroyed', onDestroyed);
      // Some test doubles and synchronous teardown paths destroy before the
      // event can be observed; verify the authoritative destroyed state too.
      setImmediate(() => { if (webContents.isDestroyed?.()) finish(); });
    });
  }

  async function waitForServiceWorkersIdle(accountId, ses, timeoutMs = DEFAULT_SERVICE_WORKER_IDLE_TIMEOUT_MS) {
    const serviceWorkers = ses?.serviceWorkers;
    if (!serviceWorkers || typeof serviceWorkers.getAllRunning !== 'function') {
      throw new Error(`The running Service Workers for External AI account ${accountId} cannot be verified by this Electron runtime. Backup/shutdown was stopped for safety.`);
    }
    const deadline = Date.now() + timeoutMs;
    let running = [];
    do {
      let snapshot;
      try { snapshot = serviceWorkers.getAllRunning(); }
      catch (error) { throw new Error(`Could not inspect Service Workers for External AI account ${accountId}: ${error.message}`); }
      running = Object.values(snapshot || {});
      if (!running.length) return true;
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() <= deadline);
    const scopes = running.map((worker) => String(worker?.scope || worker?.scriptUrl || 'unknown scope')).slice(0, 3);
    throw Object.assign(new Error(`Service Workers for External AI account ${accountId} are still active${scopes.length ? ` (${scopes.join(', ')})` : ''}. Close the AI site and retry.`), {
      code: 'SERVICE_WORKERS_ACTIVE', accountId, scopes,
    });
  }

  /** Close owned pages and verify their renderers/workers have quiesced. */
  async function closeAllTabsAndWait({ timeoutMs = DEFAULT_TAB_CLOSE_TIMEOUT_MS, serviceWorkerTimeoutMs = DEFAULT_SERVICE_WORKER_IDLE_TIMEOUT_MS } = {}) {
    const entries = Array.from(tabs.entries());
    const waits = new Set();
    const tabIdsByAccount = new Map();
    for (const [tabId, entry] of entries) {
      if (!tabIdsByAccount.has(entry.accountId)) tabIdsByAccount.set(entry.accountId, []);
      tabIdsByAccount.get(entry.accountId).push(tabId);
      const contents = entry.view?.webContents;
      if (contents && !contents.isDestroyed?.()) waits.add(waitForWebContentsDestroyed(contents, timeoutMs));
      for (const popup of entry.popupWindows || []) {
        const popupContents = popup?.webContents;
        if (popupContents && !popupContents.isDestroyed?.()) waits.add(waitForWebContentsDestroyed(popupContents, timeoutMs));
      }
    }
    for (const tabId of entries.map(([tabId]) => tabId)) closeTab(tabId, { flush: false });
    for (const [accountId, tabIds] of tabIdsByAccount) {
      if (tabIds.length) notify('', 'account-tabs-suspended', { accountId, tabIds });
    }
    await Promise.all(waits);
    for (const [accountId, ses] of sessionsByAccount) {
      await waitForServiceWorkersIdle(accountId, ses, serviceWorkerTimeoutMs);
    }
    return true;
  }

  /** Stops live pages, verifies worker quiescence, then snapshots each account's cookies. */
  async function snapshotForBackup() {
    const accounts = readAccounts();
    await closeAllTabsAndWait();
    const result = [];
    for (const account of accounts) {
      const ses = configureSession(account.id);
      await sessionReady.get(account.id);
      await waitForServiceWorkersIdle(account.id, ses);
      await flushSession(account.id, ses);
      result.push({ accountId: account.id, cookies: await ses.cookies.get({}) });
    }
    return result;
  }
  function configureSession(accountId) {
    const ses = session.fromPartition(accountPartition(accountId), { cache: true });
    if (!configuredSessions.has(ses)) {
      // An account session is shared by all of its provider tabs. Resolve the
      // origin against the whole supported catalogue rather than binding the
      // session's permission policy to whichever provider opened it first.
      ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
        const url = details?.requestingUrl || webContents?.getURL?.() || '';
        callback(permission === 'clipboard-sanitized-write' && isAllowedAnyExternalAiNavigation(url));
      });
      ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
        const origin = requestingOrigin || webContents?.getURL?.() || '';
        return permission === 'clipboard-sanitized-write' && isAllowedAnyExternalAiNavigation(origin);
      });
      configuredSessions.add(ses);
      watchCookies(String(accountId), ses);
    }
    sessionsByAccount.set(String(accountId), ses);
    return ses;
  }
  function runSessionOperation(accountId, operation) {
    const previous = sessionOperations.get(accountId) || Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    sessionOperations.set(accountId, next);
    return next.finally(() => { if (sessionOperations.get(accountId) === next) sessionOperations.delete(accountId); });
  }
  function flushSession(accountId, ses) {
    if (!ses) return Promise.resolve();
    clearTimeout(cookieTimers.get(accountId));
    cookieTimers.delete(accountId);
    return runSessionOperation(accountId, async () => {
      const failures = [];
      try {
        if (typeof ses.flushStorageData !== 'function') throw new Error('DOM storage flush is unavailable.');
        await Promise.resolve(ses.flushStorageData());
      } catch (error) { failures.push(`storage: ${error.message}`); }
      try {
        if (typeof ses.cookies?.flushStore !== 'function') throw new Error('Cookie database flush is unavailable.');
        await ses.cookies.flushStore();
      } catch (error) { failures.push(`cookies: ${error.message}`); }
      try { await saveSessionCookies(accountId, ses); }
      catch (error) { failures.push(`encrypted session-cookie vault: ${error.message}`); }
      if (failures.length) {
        throw Object.assign(new Error(`Could not flush External AI account ${accountId}: ${failures.join('; ')}`), {
          code: 'SESSION_FLUSH_FAILED', accountId, failures,
        });
      }
    });
  }
  async function flushAllSessions() {
    const active = new Map(sessionsByAccount);
    for (const entry of tabs.values()) if (entry.session) active.set(entry.accountId, entry.session);
    const results = await Promise.allSettled(Array.from(active, ([accountId, ses]) => flushSession(accountId, ses)));
    const failures = results.flatMap((result, index) => result.status === 'rejected' ? [{ accountId: Array.from(active.keys())[index], message: result.reason?.message || String(result.reason) }] : []);
    if (failures.length) {
      throw Object.assign(new Error(`Failed to flush ${failures.length} of ${active.size} External AI account session(s): ${failures.map((item) => `${item.accountId}: ${item.message}`).join(' | ')}`), {
        code: 'SESSION_FLUSH_FAILED', failures,
      });
    }
    return true;
  }
  async function withBackupLock(task) {
    if (backupLock) throw new Error('A backup operation is already running.');
    if (accountsBeingCleared.size) throw new Error('A storage operation is running. Export again when it finishes.');
    let release;
    backupLock = new Promise((resolve) => { release = resolve; });
    try { return await task(); }
    finally { backupLock = null; release(); }
  }
  function assertNoBackup() {
    if (backupLock) throw new Error('A backup is being written. Try again when it finishes.');
  }
  function closeTab(tabId, options = {}) {
    pendingOpens.delete(tabId);
    const entry = tabs.get(tabId); if (!entry) return false;
    tabs.delete(tabId);
    if (options.flush !== false) void flushSession(entry.accountId, entry.session);
    for (const popup of entry.popupWindows || []) { try { if (!popup.isDestroyed?.()) popup.close(); } catch {} }
    entry.popupWindows?.clear?.();
    try { const win = getMainWindow(); if (win && !win.isDestroyed?.()) win.contentView.removeChildView(entry.view); } catch {}
    try { if (entry.view.webContents && !entry.view.webContents.isDestroyed()) entry.view.webContents.close(); } catch {}
    return true;
  }
  function closeAllTabs(options = {}) { for (const tabId of Array.from(tabs.keys())) closeTab(tabId, options); return true; }
  // Closes one account's pages and forgets its open-tab list. Cookies, storage,
  // the partition and the account itself are deliberately left untouched.
  function closeAccountTabs(accountId) {
    const account = findAccount(accountId); if (!account) throw new Error('The selected External AI account no longer exists.');
    if (accountsBeingCleared.has(account.id)) throw new Error('A storage operation is already running for this account.');
    const owned = Array.from(tabs.entries()).filter(([, entry]) => entry.accountId === account.id);
    const tabIds = Array.from(new Set([...account.tabs.map((tab) => tab.id), ...owned.map(([tabId]) => tabId)]));
    // Persist first: if the write fails, nothing has been closed yet.
    const previous = accountsCache;
    accountsCache = readAccounts().map((item) => item.id === account.id ? { ...item, tabs: [], activeTabId: null, updatedAt: Date.now() } : item);
    try { persistAccounts(); } catch (error) { accountsCache = previous; throw error; }
    for (const tabId of tabIds) closeTab(tabId, { flush: false });
    void flushSession(account.id, sessionsByAccount.get(account.id));
    notify('', 'account-tabs-closed', { accountId: account.id, tabIds });
    return { ok: true, accountId: account.id, tabIds };
  }
  function hideAllViews() {
    for (const entry of tabs.values()) { entry.desiredVisible = false; entry.performanceVisible = false; try { entry.view.setVisible(false); } catch {} }
  }
  // WebRTC may otherwise enumerate every network interface (including ones a
  // VPN does not cover). Restrict ICE to the default route. This reduces, but
  // does not eliminate, IP exposure.
  function limitWebRtcExposure(wc) {
    try { wc.setWebRTCIPHandlingPolicy?.('default_public_interface_only'); } catch {}
  }
  function openTab(request) {
    const { tabId, providerId, accountId, url: requestedUrl } = request;
    // providerId is only the catalogue key for the remote AI WEBSITE being
    // opened. It never selects or derives the browser profile: partition and
    // Session ownership are determined exclusively by accountId below.
    const safeTabId = String(tabId || ''); if (!TAB_ID_RE.test(safeTabId)) throw new Error('Invalid external AI tab identifier.');
    const provider = PROVIDER_BY_ID.get(String(providerId || '')); if (!provider) throw new Error('This external AI website is not available.');
    let startUrl = provider.url;
    if (requestedUrl != null && requestedUrl !== '') {
      if (!isAllowedExternalAiNavigation(requestedUrl, provider.id)) throw new Error('The duplicated page URL is not allowed for this AI provider.');
      startUrl = String(requestedUrl).slice(0, 4096);
    }
    const resolvedAccountId = String(accountId || ''); const account = findAccount(resolvedAccountId);
    if (!account) throw new Error('The selected External AI account no longer exists.');
    if (accountsBeingCleared.has(account.id)) throw new Error('This External AI account is currently clearing or deleting its browser storage. Try again when the operation finishes.');
    if (backupLock) {
      pendingOpens.add(safeTabId);
      return backupLock.then(() => (pendingOpens.delete(safeTabId) ? openTab(request) : { ok: false, reused: false }));
    }
    const existing = tabs.get(safeTabId);
    if (existing) {
      if (existing.providerId === provider.id && existing.accountId === account.id) {
        // A remounted renderer has lost the failure it was showing; repeat it.
        if (existing.navigationError?.message) notify(safeTabId, 'error', { accountId: account.id, providerId: provider.id, message: existing.navigationError.message });
        return { ok: true, reused: true };
      }
      throw new Error('This tab identifier is already owned by another External AI tab.');
    }
    const win = getMainWindow(); if (!win || win.isDestroyed?.()) throw new Error('MARGYN window is not available.');
    const accountSession = configureSession(account.id);
    const view = new WebContentsView({ webPreferences: {
      session: accountSession, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      allowRunningInsecureContent: false, webviewTag: false, devTools: false, backgroundThrottling: true,
      spellcheck: true, enableWebSQL: false, navigateOnDragDrop: false, autoplayPolicy: 'user-gesture-required', v8CacheOptions: 'code',
    } });
    view.setBackgroundColor('#ffffff'); view.setVisible(false); view.setBounds({ x: 0, y: 0, width: 1, height: 1 });
    const wc = view.webContents;
    applyBrowserLikeDefaults(wc);
    limitWebRtcExposure(wc);
    const entry = { view, webContents: wc, providerId: provider.id, accountId: account.id, session: accountSession, loading: false, desiredVisible: false, performanceVisible: false, navigationStartedAt: null, contextMenuOpen: false, bounds: null, navigationError: null, popupWindows: new Set() };
    wc.on('context-menu', (event, params = {}) => {
      event.preventDefault();
      entry.contextMenuOpen = true;
      entry.performanceVisible = false;
      try { view.setVisible(false); } catch {}
      const rect = entry.bounds || { x: 0, y: 0 };
      notify(safeTabId, 'context-menu', {
        ...identity,
        x: Math.max(0, Math.round(rect.x + (Number(params.x) || 0))),
        y: Math.max(0, Math.round(rect.y + (Number(params.y) || 0))),
        selectionText: String(params.selectionText || '').slice(0, 10000),
        linkURL: String(params.linkURL || '').slice(0, 2048),
        isEditable: !!params.isEditable,
        mediaType: String(params.mediaType || ''),
        canGoBack: !!wc.canGoBack?.(),
        canGoForward: !!wc.canGoForward?.(),
      });
    });
    wc.on('before-input-event', (event, input) => {
      // A focused native External AI WebContentsView does not bubble key events
      // to the React window. Handle app-level F11 here as well, and forward Esc
      // so the External AI fullscreen overlay can close without stealing Esc
      // from the hosted page.
      if (input?.type === 'keyDown' && (input.key === 'F11' || input.code === 'F11')) {
        event.preventDefault();
        if (!input.isAutoRepeat) {
          const win = getMainWindow();
          if (win && !win.isDestroyed()) win.setFullScreen(!win.isFullScreen());
        }
        return;
      }
      if (input?.type === 'keyDown' && input.key === 'Escape') {
        const win = getMainWindow();
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send('external-ai-escape');
        }
      }
      const rawKey = String(input?.key || '').toLowerCase();
      if ((input?.control || input?.meta) && ['t', 'n'].includes(rawKey)) { event.preventDefault(); return; }
      if (isShortcutRecording()) return;
      const combo = shortcutComboFromInput(input); if (!combo) return;
      const bindings = getAiBridgeShortcuts() || {}; if (!Object.values(bindings).includes(combo)) return;
      event.preventDefault();
      if (!input.isAutoRepeat) dispatchShortcut(combo); // holding the keys runs the action once
    });
    const popupWindowOptions = {
      width: 720, height: 760, minWidth: 420, minHeight: 420, autoHideMenuBar: true,
      webPreferences: {
        partition: accountPartition(account.id), nodeIntegration: false, contextIsolation: true,
        sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
        webviewTag: false, devTools: false, backgroundThrottling: true,
      },
    };
    const attachPopupGuards = (childWindow) => {
      if (!childWindow) return;
      entry.popupWindows.add(childWindow);
      childWindow.on?.('closed', () => entry.popupWindows.delete(childWindow));
      const child = childWindow.webContents;
      if (!child || child.isDestroyed()) return;
      applyBrowserLikeDefaults(child);
      limitWebRtcExposure(child);
      child.setWindowOpenHandler(({ url }) => {
        if (url === 'about:blank' || isAllowedExternalAiNavigation(url, provider.id)) return { action: 'allow', overrideBrowserWindowOptions: popupWindowOptions };
        notify(safeTabId, 'blocked-navigation', { message: 'MARGYN blocked a popup outside the current AI service and its trusted sign-in providers.' });
        return { action: 'deny' };
      });
      const guardPopupNavigation = (event, targetUrl) => {
        if (!isAllowedExternalAiNavigation(targetUrl, provider.id)) {
          event.preventDefault();
          notify(safeTabId, 'blocked-navigation', { message: 'MARGYN blocked an untrusted popup redirect.' });
        }
      };
      child.on('will-navigate', guardPopupNavigation);
      child.on('will-redirect', guardPopupNavigation);
      child.on('did-create-window', attachPopupGuards);
      child.on('render-process-gone', () => { try { childWindow.close(); } catch {} });
    };
    wc.setWindowOpenHandler(({ url }) => {
      if (url === 'about:blank' || isAllowedExternalAiNavigation(url, provider.id)) {
        // OAuth/identity popups receive a separate native window but explicitly
        // reuse this account's partition. No preload or privileged bridge is
        // attached to the untrusted remote page.
        return { action: 'allow', overrideBrowserWindowOptions: popupWindowOptions };
      }
      notify(safeTabId, 'blocked-navigation', { message: 'MARGYN blocked an untrusted sign-in or popup destination.' });
      return { action: 'deny' };
    });
    wc.on('did-create-window', attachPopupGuards);
    const checkNavigation = (event, targetUrl) => {
      if (!isAllowedExternalAiNavigation(targetUrl, provider.id)) {
        event.preventDefault(); notify(safeTabId, 'blocked-navigation', { message: 'MARGYN blocked navigation outside this AI service and its trusted sign-in providers.' });
      }
    };
    wc.on('will-attach-webview', (event) => event.preventDefault());
    wc.on('will-navigate', checkNavigation);
    // Redirects inside third-party sub-frames (bot checks, payment widgets) are
    // not top-level navigations; cancelling them breaks the provider page.
    wc.on('will-redirect', (event, targetUrl, _isInPlace, isMainFrame) => {
      if ((event.isMainFrame ?? isMainFrame) !== false) checkNavigation(event, event.url || targetUrl);
    });
    const identity = { accountId: account.id, providerId: provider.id };
    const beginLoading = () => {
      entry.navigationError = null;
      if (entry.loading) return;
      entry.loading = true;
      entry.navigationStartedAt = process.hrtime.bigint();
      entry.performanceVisible = false;
      try { view.setVisible(false); } catch {}
      notify(safeTabId, 'loading', identity);
    };
    const finishLoading = () => {
      if (!entry.loading) return;
      entry.loading = false;
      // Chromium also "finishes" its own error page. Keep the view hidden then,
      // so MARGYN's explanation and Retry button stay visible.
      if (entry.navigationError) return;
      if (entry.desiredVisible && entry.bounds && appSurfaceReady && !entry.contextMenuOpen) {
        try { view.setBounds(entry.bounds); view.setVisible(true); entry.performanceVisible = true; } catch {}
      }
      if (entry.navigationStartedAt) {
        emitPerformanceEvent({
          event: "external-ai-navigation-loaded",
          tabId: safeTabId,
          providerId: provider.id,
          elapsedMs: Number(process.hrtime.bigint() - entry.navigationStartedAt) / 1e6,
        });
        entry.navigationStartedAt = null;
      }
      notify(safeTabId, 'loaded', identity);
    };
    // Only a new top-level document covers the page. did-start-loading also
    // fires for iframes and single-page-app route changes, which must not.
    wc.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
      if ((details?.isMainFrame ?? isMainFrame) && !(details?.isSameDocument ?? isInPlace)) beginLoading();
    });
    wc.on('dom-ready', () => notify(safeTabId, 'dom-ready', identity));
    wc.on('did-stop-loading', () => { finishLoading(); notify(safeTabId, 'stopped-loading', identity); });
    wc.on('did-finish-load', finishLoading);
    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      const message = classifyNavigationError({ code: errorCode, message: errorDescription });
      entry.loading = false; entry.navigationError = { code: errorCode, message };
      entry.performanceVisible = false;
      try { view.setVisible(false); } catch {}
      notify(safeTabId, 'error', { ...identity, code: errorCode, message });
    });
    wc.on('render-process-gone', (_event, details) => {
      const message = `The embedded page process stopped (${String(details?.reason || 'unknown')}). Reopen this tab to retry.`;
      entry.loading = false; entry.navigationError = { code: 'renderer-gone', message };
      entry.performanceVisible = false;
      try { view.setVisible(false); } catch {}
      notify(safeTabId, 'error', { ...identity, message });
    });
    wc.on('did-navigate', (_event, url) => notify(safeTabId, 'navigated', { accountId: account.id, providerId: provider.id, url: String(url || '').slice(0, 300) }));
    wc.on('did-navigate-in-page', (_event, url) => notify(safeTabId, 'navigated-in-page', { accountId: account.id, providerId: provider.id, url: String(url || '').slice(0, 300) }));
    win.contentView.addChildView(view); tabs.set(safeTabId, entry);
    const load = () => {
      if (wc.isDestroyed?.()) return;
      void wc.loadURL(startUrl).catch((error) => notify(safeTabId, 'error', { accountId: account.id, providerId: provider.id, message: classifyNavigationError(error) }));
    };
    // Saved cookies must be back in place before the first request.
    const ready = sessionReady.get(account.id);
    if (ready) void ready.then(load); else load();
    return { ok: true, reused: false };
  }
  // Codes are Chromium's net_error_list values.
  function classifyNavigationError(error) {
    const code = Number(error?.code ?? error?.errno); const message = String(error?.message || error?.description || 'The AI website could not be loaded.');
    if ([-105, -137].includes(code) || /name_not_resolved|dns/i.test(message)) return 'DNS lookup failed. Check your internet connection or DNS settings, then retry.';
    if (code === -106 || /internet_disconnected/i.test(message)) return 'The device appears to be offline. Reconnect and retry.';
    if (code === -21 || /network_changed/i.test(message)) return 'The network changed (for example a VPN connected or disconnected). Retry to reconnect.';
    if (code === -127 || /proxy_auth/i.test(message)) return 'Your proxy requires a sign-in, which MARGYN does not handle yet. Use a system VPN or a proxy without a password prompt.';
    if ([-111, -130, -131, -115, -336].includes(code) || /proxy|tunnel_connection/i.test(message)) return 'The configured proxy could not be used. Check your system proxy or VPN settings, then retry.';
    if ((code <= -200 && code > -300) || code === -107 || /cert|ssl|tls/i.test(message)) return 'The secure connection could not be verified. MARGYN did not bypass certificate validation.';
    if ([-7, -118].includes(code) || /timeout|timed[ _]out/i.test(message)) return 'The website took too long to respond. Check the connection and retry.';
    if ([-100, -101, -102, -109].includes(code)) return 'The connection was closed or refused. Check your network, VPN or firewall, then retry.';
    if (code === -2 || /ERR_FAILED/i.test(message)) return 'The website refused or interrupted the embedded navigation. This may be a provider-side restriction; try again or open the official site externally.';
    return message.slice(0, 240);
  }
  // Native BrowserViews paint above every HTML layer (including the splash
  // screen). Until the renderer reports the main surface is ready, force every
  // view hidden regardless of desiredVisible so ChatGPT etc. never flash during boot.
  function dismissContextMenu(tabId) {
    const entry = tabs.get(String(tabId || ''));
    if (!entry || !entry.contextMenuOpen) return false;
    entry.contextMenuOpen = false;
    if (!appSurfaceReady || !entry.desiredVisible || !entry.bounds || entry.loading || entry.navigationError || entry.accountId !== activeAccountId) return true;
    try { entry.view.setBounds(entry.bounds); entry.view.setVisible(true); } catch {}
    return true;
  }
  function contextAction({ tabId, action, selectedText, linkURL }) {
    const entry = tabs.get(String(tabId || ''));
    if (!entry || !entry.webContents || entry.webContents.isDestroyed()) throw new Error('The selected External AI tab is no longer available.');
    const wc = entry.webContents;
    switch (String(action || '')) {
      case 'back': if (wc.canGoBack?.()) wc.goBack(); return true;
      case 'forward': if (wc.canGoForward?.()) wc.goForward(); return true;
      case 'reload': wc.reload(); return true;
      case 'undo': wc.undo?.(); return true;
      case 'redo': wc.redo?.(); return true;
      case 'cut': wc.cut?.(); return true;
      case 'copy': wc.copy?.(); return true;
      case 'paste': wc.paste?.(); return true;
      case 'select-all': wc.selectAll?.(); return true;
      case 'copy-selection': {
        const text = String(selectedText || '').slice(0, 10000);
        if (!text) return false;
        if (!clipboard?.writeText) throw new Error('System clipboard access is unavailable.');
        clipboard.writeText(text);
        return true;
      }
      case 'copy-link': {
        const url = String(linkURL || '').slice(0, 2048);
        if (!isSafeExternalAiUrl(url)) return false;
        if (!clipboard?.writeText) throw new Error('System clipboard access is unavailable.');
        clipboard.writeText(url);
        return true;
      }
      default: throw new Error('Unsupported External AI context-menu action.');
    }
  }

  function getTabUrl(tabId) {
    const entry = tabs.get(String(tabId || ''));
    if (!entry || !entry.webContents || entry.webContents.isDestroyed()) return null;
    const currentUrl = String(entry.webContents.getURL?.() || '');
    return isAllowedExternalAiNavigation(currentUrl, entry.providerId) ? currentUrl.slice(0, 4096) : null;
  }

  function setAppSurfaceReady(ready) {
    appSurfaceReady = !!ready;
    if (!appSurfaceReady) {
      for (const entry of tabs.values()) {
        entry.performanceVisible = false;
        try { entry.view.setVisible(false); } catch {}
      }
      return false;
    }
    // Re-apply layout for the tab that wanted to be visible.
    for (const [id, entry] of tabs) {
      if (!entry.desiredVisible || !entry.bounds || entry.loading || entry.navigationError || entry.contextMenuOpen) continue;
      if (entry.accountId !== activeAccountId) continue;
      try { entry.view.setBounds(entry.bounds); entry.view.setVisible(true); } catch {}
    }
    return true;
  }
  function setLayout({ tabId, bounds, visible }) {
    const win = getMainWindow(); if (!win || win.isDestroyed?.()) return false;
    const targetId = String(tabId || '');
    const applyStartedAt = process.hrtime.bigint();
    for (const [id, entry] of tabs) {
      const shouldShow = !!visible && id === targetId && entry.accountId === activeAccountId;
      entry.desiredVisible = shouldShow;
      if (!shouldShow) {
        try { entry.view.setVisible(false); } catch {}
        entry.performanceVisible = false;
        continue;
      }
      const rect = safeBounds(bounds, win);
      if (!rect) { entry.bounds = null; entry.view.setVisible(false); entry.performanceVisible = false; continue; }
      entry.bounds = rect; entry.view.setBounds(rect);
      // Still hide while the splash / boot surface is covering the window.
      const shouldActuallyShow = !!appSurfaceReady && !entry.loading && !entry.navigationError && !entry.contextMenuOpen;
      entry.view.setVisible(shouldActuallyShow);
      if (shouldActuallyShow && !entry.performanceVisible) {
        emitPerformanceEvent({
          event: "external-ai-native-view-visible",
          tabId: id,
          providerId: entry.providerId,
          mainProcessApplyMs: Number(process.hrtime.bigint() - applyStartedAt) / 1e6,
        });
      }
      entry.performanceVisible = shouldActuallyShow;
    }
    return true;
  }
  function listAccounts() {
    const live = Array.from(tabs.values());
    return readAccounts().map((account) => ({ ...account, liveTabCount: live.filter((entry) => entry.accountId === account.id).length }));
  }
  function createAccount({ name }) {
    const safeName = cleanName(name); if (!safeName) throw new Error('Enter a name for this External AI account.');
    const accounts = readAccounts();
    if (accounts.some((account) => account.name.toLocaleLowerCase() === safeName.toLocaleLowerCase())) throw new Error('An External AI account with this name already exists. Choose a different name.');
    let id;
    do { id = crypto.randomBytes(16).toString('hex'); } while (accounts.some((account) => account.id === id));
    const now = Date.now();
    const account = { id, name: safeName, createdAt: now, updatedAt: now, order: accounts.length, tabs: [], activeTabId: null };
    hideAllViews();
    accountsCache = [...accounts, account]; activeAccountId = account.id; persistAccounts();
    return { ...account, tabs: [] };
  }
  function renameAccount(accountId, name) {
    const safeName = cleanName(name); if (!safeName) throw new Error('Enter a valid account name.');
    const accounts = readAccounts(); const index = accounts.findIndex((account) => account.id === String(accountId || '').toLowerCase());
    if (index < 0) throw new Error('The selected External AI account no longer exists.');
    if (accounts.some((account, accountIndex) => accountIndex !== index && account.name.toLocaleLowerCase() === safeName.toLocaleLowerCase())) throw new Error('An External AI account with this name already exists. Choose a different name.');
    accountsCache = accounts; accountsCache[index] = { ...accountsCache[index], name: safeName, updatedAt: Date.now() }; persistAccounts();
    return listAccounts().find((account) => account.id === accountId);
  }
  function setActiveAccount(accountId) {
    const account = findAccount(accountId); if (!account) throw new Error('The selected External AI account no longer exists.');
    hideAllViews();
    activeAccountId = account.id; persistAccounts(); return activeAccountId;
  }
  function saveAccountTabs(accountId, payload) {
    const accounts = readAccounts(); const index = accounts.findIndex((account) => account.id === String(accountId || '').toLowerCase());
    if (index < 0) throw new Error('The selected External AI account no longer exists.');
    const nextTabs = Array.isArray(payload?.tabs) ? payload.tabs.map(normalizeTab).filter(Boolean) : [];
    const ids = new Set(); for (const tab of nextTabs) { if (ids.has(tab.id)) throw new Error('Duplicate External AI tab identifier.'); ids.add(tab.id); }
    for (const other of accounts) {
      if (other.id !== String(accountId || '').toLowerCase() && other.tabs.some((tab) => ids.has(tab.id))) throw new Error('An External AI tab identifier is already assigned to another account.');
    }
    const activeTabId = nextTabs.some((tab) => tab.id === payload?.activeTabId) ? payload.activeTabId : (nextTabs[0]?.id || null);
    accountsCache = accounts; accountsCache[index] = { ...accountsCache[index], tabs: nextTabs, activeTabId, updatedAt: Date.now() }; persistAccounts();
    return { tabs: nextTabs, activeTabId };
  }
  async function clearAccountStorage(accountId) {
    assertNoBackup();
    const account = findAccount(accountId); if (!account) throw new Error('The selected External AI account no longer exists.');
    if (accountsBeingCleared.has(account.id)) throw new Error('A storage operation is already running for this account.');
    accountsBeingCleared.add(account.id);
    try {
      const owned = Array.from(tabs.entries()).filter(([, entry]) => entry.accountId === account.id);
      // Stop every account-owned page and OAuth popup before clearing. The
      // per-account operation queue serializes pending cookie flushes with the
      // destructive clear, preventing a late flush from restoring stale data.
      for (const [tabId] of owned) closeTab(tabId, { flush: false });
      const ses = configureSession(account.id);
      await runSessionOperation(account.id, async () => {
        try { ses.flushStorageData?.(); } catch {}
        try { await ses.cookies?.flushStore?.(); } catch {}
        await sessionReady.get(account.id);
        await ses.clearStorageData();
        await ses.clearCache();
        forgetVaultCookies(account.id);
        try { ses.flushStorageData?.(); } catch {}
        try { await ses.cookies?.flushStore?.(); } catch {}
      });
      const tabIds = owned.map(([tabId]) => tabId);
      notify('', 'account-storage-cleared', { accountId: account.id, tabIds });
      return { ok: true, accountId: account.id, closedTabs: owned.length, tabIds, cleared: ['cookies', 'localStorage', 'sessionStorage', 'IndexedDB', 'Cache Storage', 'service workers', 'HTTP cache', 'other Chromium session storage'] };
    } finally { accountsBeingCleared.delete(account.id); }
  }
  async function deleteAccount(accountId) {
    assertNoBackup();
    const account = findAccount(accountId); if (!account) return false;
    if (accountsBeingCleared.has(account.id)) throw new Error('A storage operation is already running for this account.');
    accountsBeingCleared.add(account.id);
    try {
      for (const [tabId, entry] of Array.from(tabs.entries())) if (entry.accountId === account.id) closeTab(tabId, { flush: false });
      const ses = configureSession(account.id);
      await runSessionOperation(account.id, async () => {
        try { ses.flushStorageData?.(); } catch {}
        try { await ses.cookies?.flushStore?.(); } catch {}
        await sessionReady.get(account.id);
        await ses.clearStorageData(); await ses.clearCache(); forgetVaultCookies(account.id);
        try { ses.flushStorageData?.(); } catch {}
        try { await ses.cookies?.flushStore?.(); } catch {}
      });
      sessionsByAccount.delete(account.id);
      accountsCache = readAccounts().filter((entry) => entry.id !== account.id);
      if (activeAccountId === account.id) { hideAllViews(); activeAccountId = accountsCache[0]?.id || null; }
      persistAccounts(); notify('', 'account-deleted', { accountId: account.id, activeAccountId });
      return true;
    } finally { accountsBeingCleared.delete(account.id); }
  }
  async function resetAllAccounts() {
    assertNoBackup();
    const accounts = readAccounts();
    accounts.forEach((account) => accountsBeingCleared.add(account.id));
    try {
      closeAllTabs({ flush: false });
      for (const account of accounts) {
        const ses = configureSession(account.id);
        await runSessionOperation(account.id, async () => {
          try { ses.flushStorageData?.(); } catch {}
          try { await ses.cookies?.flushStore?.(); } catch {}
          await sessionReady.get(account.id);
        await ses.clearStorageData(); await ses.clearCache(); forgetVaultCookies(account.id);
          try { ses.flushStorageData?.(); } catch {}
          try { await ses.cookies?.flushStore?.(); } catch {}
        });
      }
      sessionsByAccount.clear(); accountsCache = []; activeAccountId = null; persistAccounts();
      notify('', 'reset'); return { ok: true, clearedAccounts: accounts.length };
    } finally { accounts.forEach((account) => accountsBeingCleared.delete(account.id)); }
  }


  // Approximate on-disk size of one account's profile (site data and caches).
  // Returns -1 when it cannot be measured.
  async function directorySize(dir) {
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch (error) { return error.code === 'ENOENT' ? 0 : -1; }
    let total = 0;
    for (const entry of entries) {
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) total += Math.max(0, await directorySize(child));
      else if (entry.isFile()) { try { total += (await fs.promises.stat(child)).size; } catch {} }
    }
    return total;
  }
  async function accountStorageStatus(accountId) {
    const account = findAccount(accountId);
    if (!account) return { accountId: String(accountId || ''), hasData: false, cookieCount: 0, bytes: 0 };
    let cookieCount = -1;
    try {
      const ses = configureSession(account.id);
      await sessionReady.get(account.id);
      const cookies = ses.cookies?.get ? await ses.cookies.get({}) : [];
      cookieCount = Array.isArray(cookies) ? cookies.length : 0;
    } catch {}
    let bytes = -1;
    try {
      const folder = accountPartition(account.id).slice('persist:'.length);
      bytes = await directorySize(path.join(app.getPath('sessionData'), 'Partitions', folder));
    } catch {}
    // Sites may keep sign-ins outside cookies, so stored files count as data too.
    return { accountId: account.id, hasData: cookieCount !== 0 || bytes !== 0, cookieCount, bytes };
  }
  /** Clears every account's website data. Accounts and tab lists are kept. */
  async function clearAllAccountStorage() {
    const failed = [];
    const accounts = readAccounts();
    for (const account of accounts) {
      try { await clearAccountStorage(account.id); }
      catch { failed.push(account.name); }
    }
    return { ok: !failed.length, clearedAccounts: accounts.length - failed.length, failed };
  }

  return {
    providers: () => DEFAULT_PROVIDERS.map((provider) => ({ ...provider })),
    listAccounts, createAccount, renameAccount, deleteAccount, setActiveAccount, saveAccountTabs, clearAccountStorage,
    accountStorageStatus, clearAllAccountStorage, withBackupLock,
    getActiveAccountId: () => { readAccounts(); return activeAccountId; },
    openTab, setLayout, setAppSurfaceReady, dismissContextMenu, contextAction, getTabUrl, closeTab, closeAllTabs, closeAllTabsAndWait, closeAccountTabs, flushAllSessions, resetAllAccounts, snapshotForBackup,
    isSafeExternalAiUrl, getOpenTabCount: () => tabs.size,
    getTabOwnership: (tabId) => { const entry = tabs.get(tabId); return entry ? { accountId: entry.accountId, providerId: entry.providerId } : null; },
  };
}

module.exports = { DEFAULT_PROVIDERS, isSafeExternalAiUrl, isAllowedExternalAiNavigation, shortcutComboFromInput, TRUSTED_AUTH_DOMAIN_ROOTS, createExternalAiBrowser };
