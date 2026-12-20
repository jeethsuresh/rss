import { useSyncExternalStore, useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type {
  AILogEntry,
  AIStatus,
  AITestResult,
  BackendEventName,
  ErrorLogEntry,
  Feed,
  FeedImportResult,
  MlbTeam,
  ReaderBackend,
  Settings,
  SyncStatus,
} from "@rss-reader/shared";
import { GENERIC_ERROR_MESSAGE } from "../lib/errors";
import { SportsLogo } from "../components/SportsSpinner";
import { DeviceFeatures } from "../lib/pwa";

type Props = {
  backend: ReaderBackend;
  settings: Settings;
  onSettings: (s: Settings) => void;
  onClose: () => void;
  onOpenArticle: (articleId: string) => Promise<void>;
  applyTheme: (theme: Settings["theme"]) => void;
  initialSection?: SettingsSection;
  webApp?: boolean;
};

type SettingsSection = "server" | "general" | "permissions" | "feeds" | "ai" | "sports" | "errors";

// The Android shell publishes its own release after the hosted page loads.
function subscribeToRelease(refresh: () => void) {
  window.addEventListener("gravitas:release", refresh);
  return () => window.removeEventListener("gravitas:release", refresh);
}

function VersionDetails() {
  const android = useSyncExternalStore(
    subscribeToRelease,
    () => document.documentElement.dataset.androidRelease,
    () => undefined,
  );
  const date = import.meta.env.RELEASE_DATE;
  return (
    <section className="muted">
      <h2>Version</h2>
      {android && <p>Android {android}</p>}
      <p>
        {android && "Web "}{import.meta.env.APP_VERSION} · Released{" "}
        <time dateTime={date}>{date}</time>
      </p>
    </section>
  );
}

export function SettingsPage({
  backend,
  settings,
  onSettings,
  onClose,
  onOpenArticle,
  applyTheme,
  initialSection = "general",
  webApp = false,
}: Props) {
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [feedFilter, setFeedFilter] = useState("");
  const [importText, setImportText] = useState("");
  const [importResult, setImportResult] = useState<FeedImportResult | null>(null);
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(null);
  const [aiTest, setAiTest] = useState<AITestResult | null>(null);
  const [aiLogs, setAiLogs] = useState<AILogEntry[]>([]);
  const [errorLogs, setErrorLogs] = useState<ErrorLogEntry[]>([]);
  const logPanelRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [reindexCount, setReindexCount] = useState<number | null>(null);
  const [generalSaving, setGeneralSaving] = useState(false);
  const [aiSaving, setAiSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [mlbTeams, setMlbTeams] = useState<MlbTeam[]>([]);
  const [followedIds, setFollowedIds] = useState<number[]>([]);
  const [teamFilter, setTeamFilter] = useState("");
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [serverUrl, setServerUrl] = useState("http://127.0.0.1:8787");
  const [serverUsername, setServerUsername] = useState("");
  const [serverPassword, setServerPassword] = useState("");
  const [serverInviteKey, setServerInviteKey] = useState("");
  const [serverBusy, setServerBusy] = useState<"login" | "register" | "sync" | "disconnect" | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const [pollDraft, setPollDraft] = useState(String(settings.defaultPollIntervalSeconds));
  const [aiBaseUrlDraft, setAiBaseUrlDraft] = useState(settings.aiBaseUrl);
  const [aiModelDraft, setAiModelDraft] = useState(settings.aiModel);

  // Refs so Save always reads the latest draft even if a blur/re-render races the click.
  const pollDraftRef = useRef(pollDraft);
  const aiBaseUrlDraftRef = useRef(aiBaseUrlDraft);
  const aiModelDraftRef = useRef(aiModelDraft);
  pollDraftRef.current = pollDraft;
  aiBaseUrlDraftRef.current = aiBaseUrlDraft;
  aiModelDraftRef.current = aiModelDraft;

  const pollParsed = Number(pollDraft);
  const pollValid = Number.isFinite(pollParsed) && pollParsed >= 60;
  const generalDirty = pollValid && pollParsed !== settings.defaultPollIntervalSeconds;
  const aiDirty =
    aiBaseUrlDraft.trim() !== (settings.aiBaseUrl ?? "").trim() ||
    aiModelDraft.trim() !== (settings.aiModel ?? "").trim();
  const serverManagedAI = !backend.sync;

  const reloadFeeds = useCallback(async () => {
    setFeeds(await backend.feeds.list());
  }, [backend]);

  useEffect(() => {
    void reloadFeeds();
    void backend.ai.status().then(setAiStatus).catch(() => undefined);
    void backend.ai.logs(200).then(setAiLogs).catch(() => undefined);
    void backend.sync?.status().then((status) => {
      setSyncStatus(status);
      if (status.serverUrl) setServerUrl(status.serverUrl);
      if (status.username) setServerUsername(status.username);
    }).catch(() => undefined);
  }, [backend, reloadFeeds]);

  useEffect(() => {
    if (section !== "errors") return;
    void backend.errors.list(1000).then(setErrorLogs).catch(() => undefined);
  }, [backend, section]);

  useEffect(() => {
    if (section !== "sports") return;
    void Promise.all([backend.sports.teams(), backend.sports.followedGet()])
      .then(([t, f]) => {
        setMlbTeams(t ?? []);
        setFollowedIds(f ?? []);
      })
      .catch(() => setError(GENERIC_ERROR_MESSAGE));
  }, [backend, section]);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  // Sync drafts from props only when that field group is clean (never clobber unsaved edits).
  useEffect(() => {
    if (!generalDirty) setPollDraft(String(settings.defaultPollIntervalSeconds));
  }, [settings.defaultPollIntervalSeconds, generalDirty]);

  useEffect(() => {
    if (!aiDirty) {
      setAiBaseUrlDraft(settings.aiBaseUrl);
      setAiModelDraft(settings.aiModel);
    }
  }, [settings.aiBaseUrl, settings.aiModel, aiDirty]);


  useEffect(() => {
    return backend.onEvent((ev) => {
      const name: BackendEventName = ev.event;
      switch (name) {
        case "ai.status":
          setAiStatus(ev.payload as AIStatus);
          break;
        case "ai.log":
          setAiLogs((prev) => [...prev, ev.payload as AILogEntry].slice(-200));
          break;
        case "feed.updated":
        case "feed.error":
          void reloadFeeds();
          break;
        case "articles.added":
        case "article.updated":
        case "article.removed":
        case "story.updated":
        case "sports.game.updated":
        case "sports.f1.race.updated":
        case "sports.refresh":
        case "sports.cache.updated":
          break;
        case "sync.status":
          void backend.sync?.status().then(setSyncStatus).catch(() => undefined);
          break;
        default: {
          const _exhaustive: never = name;
          void _exhaustive;
          break;
        }
      }
    });
  }, [backend, reloadFeeds]);

  useEffect(() => {
    const panel = logPanelRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [aiLogs]);

  const patch = async (partial: Partial<Settings>) => {
    const next = await backend.settings.update(partial);
    onSettings(next);
    if (partial.theme) applyTheme(next.theme);
    return next;
  };

  /** Prevent input blur from disabling the Save button before click fires. */
  const keepFocusForSave = (e: ReactMouseEvent) => {
    e.preventDefault();
  };

  const saveGeneral = async () => {
    const raw = pollDraftRef.current;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 60) {
      setError("Poll interval must be at least 60 seconds");
      return;
    }
    setError(null);
    setGeneralSaving(true);
    try {
      await patch({ defaultPollIntervalSeconds: n });
    } catch (e) {
      setError(GENERIC_ERROR_MESSAGE);
    } finally {
      setGeneralSaving(false);
    }
  };

  const saveAiConnection = async () => {
    setError(null);
    setAiSaving(true);
    try {
      await patch({
        aiBaseUrl: aiBaseUrlDraftRef.current.trim(),
        aiModel: aiModelDraftRef.current.trim(),
      });
    } catch (e) {
      setError(GENERIC_ERROR_MESSAGE);
    } finally {
      setAiSaving(false);
    }
  };

  const testAiConnection = async () => {
    setError(null);
    setAiTest(null);
    setAiTesting(true);
    try {
      const url = aiBaseUrlDraftRef.current.trim();
      const model = aiModelDraftRef.current.trim();
      const needsSave =
        !serverManagedAI &&
        (url !== (settings.aiBaseUrl ?? "").trim() || model !== (settings.aiModel ?? "").trim());
      if (needsSave) {
        await patch({ aiBaseUrl: url, aiModel: model });
      }
      const result = await backend.ai.test();
      setAiTest(result);
    } catch (e) {
      setAiTest({
        ok: false,
        message: GENERIC_ERROR_MESSAGE,
      });
    } finally {
      setAiTesting(false);
    }
  };

  const connectServer = async (register: boolean) => {
    if (!backend.sync) return;
    setServerError(null);
    setServerBusy(register ? "register" : "login");
    try {
      const status = await backend.sync.connect({
        serverUrl: serverUrl.trim(),
        username: serverUsername.trim(),
        password: serverPassword,
        register,
        ...(register ? { inviteKey: serverInviteKey } : {}),
      });
      setSyncStatus(status);
      setServerPassword("");
      setServerInviteKey("");
      await reloadFeeds();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message.replace(/^[A-Z_]+:\s*/, "") : "Unable to connect";
      setServerError(message || "Unable to connect");
    } finally {
      setServerBusy(null);
    }
  };

  const syncNow = async () => {
    if (!backend.sync) return;
    setServerError(null);
    setServerBusy("sync");
    try {
      setSyncStatus(await backend.sync.now());
      await reloadFeeds();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message.replace(/^[A-Z_]+:\s*/, "") : "Unable to sync";
      setServerError(message || "Unable to sync");
    } finally {
      setServerBusy(null);
    }
  };

  const disconnectServer = async () => {
    if (!backend.sync) return;
    setServerError(null);
    setServerBusy("disconnect");
    try {
      setSyncStatus(await backend.sync.disconnect());
      setServerPassword("");
    } catch {
      setServerError("Unable to disconnect");
    } finally {
      setServerBusy(null);
    }
  };


  const filtered = feeds.filter((f) => {
    if (f.isReadLater) return false;
    const q = feedFilter.trim().toLowerCase();
    if (!q) return true;
    return f.title.toLowerCase().includes(q) || f.url.toLowerCase().includes(q);
  });

  return (
    <div className="settings-page">
      <header className="toolbar">
        <button type="button" className="btn" onClick={onClose}>
          ← Back
        </button>
        <div className="brand">Settings</div>
        <div className="toolbar-spacer" />
      </header>

      <div className="settings-layout">
        <nav className="settings-nav">
          {(
            [
              ...(backend.sync ? [["server", "Server"]] : []),
              ["general", "General"],
              ["permissions", "Permissions"],
              ["feeds", "Feeds"],
              ["sports", "Sports"],
              ["ai", "AI"],
              ["errors", "Errors"],
            ] as Array<[SettingsSection, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`nav-item ${section === id ? "active" : ""}`}
              onClick={() => setSection(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="settings-body">
          {error && <p className="error">{error}</p>}

          {section === "server" && backend.sync && (
            <section className="settings-section">
              <h2>Server sync</h2>
              <p className="muted">
                Connect this desktop to your RSS server. Feeds, read-later items, preferences, and
                tracked sports teams synchronize after sign-in.
              </p>

              <div className={`server-connection-status ${syncStatus?.connected ? "connected" : ""}`}>
                <span className="status-dot" aria-hidden />
                <div>
                  <strong>{syncStatus?.connected ? "Connected" : "Not connected"}</strong>
                  {syncStatus?.connected ? (
                    <div className="muted">
                      {syncStatus.username} · {syncStatus.serverUrl}
                    </div>
                  ) : null}
                  {syncStatus?.lastSyncAt ? (
                    <div className="muted">Last synced {new Date(syncStatus.lastSyncAt).toLocaleString()}</div>
                  ) : null}
                </div>
              </div>

              {!syncStatus?.connected ? (
                <form
                  className="server-login-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void connectServer(false);
                  }}
                >
                  <label className="field field-wide">
                    Server URL
                    <input
                      type="url"
                      inputMode="url"
                      autoComplete="url"
                      spellCheck={false}
                      value={serverUrl}
                      onChange={(event) => setServerUrl(event.target.value)}
                      placeholder="https://reader.example.com"
                      required
                    />
                  </label>
                  <label className="field field-wide">
                    Username
                    <input
                      autoComplete="username"
                      value={serverUsername}
                      onChange={(event) => setServerUsername(event.target.value)}
                      minLength={3}
                      required
                    />
                  </label>
                  <label className="field field-wide">
                    Password
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={serverPassword}
                      onChange={(event) => setServerPassword(event.target.value)}
                      minLength={10}
                      required
                    />
                  </label>
                  <label className="field field-wide">
                    Invite key (for account creation only)
                    <input type="password" autoComplete="off" value={serverInviteKey} onChange={(event) => setServerInviteKey(event.target.value)} />
                  </label>
                  {serverError ? <p className="error" role="alert">{serverError}</p> : null}
                  <div className="settings-row">
                    <button type="submit" className="btn primary" disabled={serverBusy !== null}>
                      {serverBusy === "login" ? "Signing in…" : "Sign in"}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={serverBusy !== null}
                      onClick={() => void connectServer(true)}
                    >
                      {serverBusy === "register" ? "Creating account…" : "Create account"}
                    </button>
                  </div>
                  <p className="muted">The password stays in memory while the desktop app is running.</p>
                </form>
              ) : (
                <div>
                  {serverError ? <p className="error" role="alert">{serverError}</p> : null}
                  {syncStatus.lastError ? <p className="error">Last sync failed: {syncStatus.lastError}</p> : null}
                  <div className="settings-row">
                    <button type="button" className="btn primary" disabled={serverBusy !== null} onClick={() => void syncNow()}>
                      {serverBusy === "sync" ? "Syncing…" : "Sync now"}
                    </button>
                    <button type="button" className="btn" disabled={serverBusy !== null} onClick={() => void disconnectServer()}>
                      {serverBusy === "disconnect" ? "Disconnecting…" : "Disconnect"}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {section === "general" && (
            <section className="settings-section">
              <h2>General</h2>
              <p className="muted">
                Dropdowns and toggles save immediately. Number fields keep a local draft until you
                press Save.
              </p>
              <label className="field">
                Theme
                <select
                  value={settings.theme}
                  onChange={(e) => void patch({ theme: e.target.value as Settings["theme"] })}
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </label>
              <label className="field">
                Density
                <select
                  value={settings.articleDensity}
                  onChange={(e) =>
                    void patch({ articleDensity: e.target.value as Settings["articleDensity"] })
                  }
                >
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </select>
              </label>
              <label className="field">
                Default poll (seconds)
                <input
                  type="number"
                  min={60}
                  step={60}
                  value={pollDraft}
                  onChange={(e) => setPollDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveGeneral();
                    }
                  }}
                />
              </label>
              {!pollValid ? (
                <p className="error">Enter a number ≥ 60.</p>
              ) : (
                <div className="settings-row">
                  <button
                    type="button"
                    className="btn"
                    disabled={generalSaving || !generalDirty}
                    onMouseDown={keepFocusForSave}
                    onClick={() => void saveGeneral()}
                  >
                    {generalSaving ? "Saving…" : "Save poll interval"}
                  </button>
                  {generalDirty ? <span className="muted">Unsaved changes</span> : null}
                </div>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.markReadOnOpen}
                  onChange={(e) => void patch({ markReadOnOpen: e.target.checked })}
                />
                Mark read on open
              </label>
              <VersionDetails />
            </section>
          )}

          {section === "permissions" && (
            <section className="settings-section">
              <h2>Permissions</h2>
              {webApp ? <DeviceFeatures /> : <label className="check">
                <input
                  type="checkbox"
                  checked={settings.notificationsEnabled}
                  onChange={(e) => void patch({ notificationsEnabled: e.target.checked })}
                />
                Desktop notifications
              </label>}
            </section>
          )}

          {section === "feeds" && (
            <section className="settings-section">
              <h2>Feed management</h2>
              <div className="settings-row">
                <input
                  className="search"
                  placeholder="Filter feeds…"
                  value={feedFilter}
                  onChange={(e) => setFeedFilter(e.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void backend.feeds.exportUrls().then((r) => {
                      void navigator.clipboard.writeText(r.text);
                    })
                  }
                >
                  Export URLs
                </button>
              </div>

              <div className="feed-table">
                {filtered.map((f) => (
                  <div key={f.id} className="feed-table-row">
                    <div>
                      <strong>{f.title || f.url}</strong>
                      <div className="muted">{f.url}</div>
                      <div className="muted">Bad crawls: {f.badCrawlPercent.toFixed(0)}%</div>
                      {f.lastError ? <div className="error">Feed refresh failed.</div> : null}
                    </div>
                    <div className="feed-table-actions">
                      <span className="muted">{f.unreadCount} unread</span>
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          void backend.feeds.setEnabled(f.id, !f.enabled).then(() => reloadFeeds())
                        }
                      >
                        {f.enabled ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void backend.feeds.refresh(f.id).then(() => reloadFeeds())}
                      >
                        Refresh
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          if (!window.confirm(`Remove ${f.title || f.url}?`)) return;
                          void backend.feeds.remove(f.id).then(() => reloadFeeds());
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <h3>Import URLs</h3>
              <p className="muted">One feed URL per line. Lines starting with # are ignored.</p>
              <textarea
                className="import-area"
                rows={8}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={"https://example.com/feed.xml\n# comment\nhttps://other.example/atom.xml"}
              />
              <div className="settings-row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !importText.trim()}
                  onClick={() => {
                    setBusy(true);
                    setError(null);
                    void backend.feeds
                      .importUrls(importText)
                      .then((r) => {
                        setImportResult(r);
                        return reloadFeeds();
                      })
                      .catch(() => setError(GENERIC_ERROR_MESSAGE))
                      .finally(() => setBusy(false));
                  }}
                >
                  {busy ? "Importing…" : "Import"}
                </button>
                {importResult && (
                  <span className="muted">
                    Added {importResult.added}, failed {importResult.failed}
                  </span>
                )}
              </div>
              {importResult?.errors?.length ? (
                <ul className="error-list">
                  <li>Some feeds could not be imported.</li>
                </ul>
              ) : null}
            </section>
          )}

          {section === "sports" && (
            <section className="settings-section">
              <h2>Baseball (MLB)</h2>
              <p className="muted">
                Follow one or more MLB teams. Schedules and live games appear under Baseball in the Sports
                tab.
              </p>
              <input
                className="search"
                placeholder="Filter teams…"
                value={teamFilter}
                onChange={(e) => setTeamFilter(e.target.value)}
              />
              <div className="feed-table sports-team-table">
                {mlbTeams
                  .filter((t) => {
                    const q = teamFilter.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      t.name.toLowerCase().includes(q) ||
                      t.abbreviation.toLowerCase().includes(q) ||
                      (t.shortName ?? "").toLowerCase().includes(q)
                    );
                  })
                  .map((t) => {
                    const on = followedIds.includes(t.id);
                    return (
                      <label key={t.id} className="feed-table-row sports-team-check">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => {
                            void backend.sports.followedToggle(t.id).then((ids) => setFollowedIds(ids ?? []));
                          }}
                        />
                        <SportsLogo url={t.logoUrl} className="sports-logo" />
                        <div>
                          <strong>{t.name}</strong>
                          <div className="muted">{t.abbreviation}</div>
                        </div>
                      </label>
                    );
                  })}
              </div>
            </section>
          )}

          {section === "ai" && (
            <section className="settings-section">
              <h2>{serverManagedAI ? "Server AI" : "Local AI (LM Studio)"}</h2>
              <p className="muted">
                {serverManagedAI
                  ? "AI triage on this website is turned on only when the server has RSS_SERVER_AI_ENABLED and RSS_SERVER_AI_BASE_URL set. These fields cannot be changed from the browser."
                  : "Point the reader at a local OpenAI-compatible server. Nothing is written until you press Save (or Test, which saves first if needed)."}
              </p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.aiEnabled}
                  disabled={serverManagedAI}
                  onChange={(e) => void patch({ aiEnabled: e.target.checked })}
                />
                Enable AI triage
              </label>
              <label className="field field-wide">
                Base URL
                <input
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={aiBaseUrlDraft}
                  disabled={serverManagedAI}
                  onChange={(e) => {
                    setAiBaseUrlDraft(e.target.value);
                    setAiTest(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveAiConnection();
                    }
                  }}
                  placeholder="http://127.0.0.1:1234/v1"
                />
              </label>
              <label className="field field-wide">
                Model id (optional)
                <input
                  autoComplete="off"
                  spellCheck={false}
                  value={aiModelDraft}
                  disabled={serverManagedAI}
                  onChange={(e) => {
                    setAiModelDraft(e.target.value);
                    setAiTest(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveAiConnection();
                    }
                  }}
                  placeholder="Leave blank for LM Studio default"
                />
              </label>
              <div className="settings-row ai-connection-actions">
                {serverManagedAI ? null : (
                  <button
                    type="button"
                    className="btn"
                    disabled={aiSaving || !aiDirty}
                    onMouseDown={keepFocusForSave}
                    onClick={() => void saveAiConnection()}
                  >
                    {aiSaving ? "Saving…" : "Save connection"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn primary"
                  disabled={aiTesting || aiSaving || (serverManagedAI && !settings.aiEnabled)}
                  onMouseDown={keepFocusForSave}
                  onClick={() => void testAiConnection()}
                >
                  {aiTesting ? "Testing…" : "Test connection"}
                </button>
                {!serverManagedAI && aiDirty ? <span className="muted">Unsaved changes</span> : null}
              </div>
              <div
                className={`ai-test-status ${
                  aiTesting
                    ? "ai-test-status-pending"
                    : aiTest
                      ? aiTest.ok
                        ? "ai-test-status-ok"
                        : "ai-test-status-error"
                      : ""
                }`}
                role="status"
                aria-live="polite"
              >
                {aiTesting ? (
                  <>
                    <span className="sports-spinner-dot" aria-hidden />
                    <span>Testing connection to {aiBaseUrlDraft.trim() || "AI server"}…</span>
                  </>
                ) : aiTest ? (
                  <span>
                    {aiTest.ok ? `Connected — ${aiTest.message}` : `Failed — ${GENERIC_ERROR_MESSAGE}`}
                    {aiTest.models?.length
                      ? ` · models: ${aiTest.models.slice(0, 5).join(", ")}`
                      : ""}
                  </span>
                ) : (
                  <span className="muted">
                    Save your URL, then test to verify the server is reachable.
                  </span>
                )}
              </div>
              <div className="settings-row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || aiTesting || !settings.aiEnabled}
                  onClick={() => {
                    setBusy(true);
                    void backend.ai
                      .scan("24h")
                      .then((r) => setAiStatus(r.status))
                      .catch(() => setError(GENERIC_ERROR_MESSAGE))
                      .finally(() => setBusy(false));
                  }}
                >
                  Scan last 24 hours
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || aiTesting || !settings.aiEnabled}
                  onClick={() => {
                    setBusy(true);
                    void backend.ai
                      .scan("7d")
                      .then((r) => setAiStatus(r.status))
                      .catch(() => setError(GENERIC_ERROR_MESSAGE))
                      .finally(() => setBusy(false));
                  }}
                >
                  Scan last 7 days
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || aiTesting || !settings.aiEnabled}
                  onClick={() => {
                    setBusy(true);
                    void backend.ai
                      .scan("missed")
                      .then((r) => setAiStatus(r.status))
                      .catch(() => setError(GENERIC_ERROR_MESSAGE))
                      .finally(() => setBusy(false));
                  }}
                >
                  Scan missed / skipped
                </button>
              </div>
              {aiStatus && (
                <p className="muted">
                  AI queue: {aiStatus.processed}/{aiStatus.total}
                  {aiStatus.pending > 0 ? ` · pending: ${aiStatus.pending}` : ""}
                  {aiStatus.failed > 0 ? ` · failed: ${aiStatus.failed}` : ""}
                  {aiStatus.running ? " (running)" : ""}
                  {aiStatus.lastError ? " · last operation failed" : ""}
                </p>
              )}
              {aiStatus && aiStatus.failed > 0 && (
                <div className="settings-row">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || aiTesting}
                    onClick={() => {
                      setBusy(true);
                      void backend.ai
                        .retryFailed()
                        .then((r) => setAiStatus(r.status))
                        .catch(() => setError(GENERIC_ERROR_MESSAGE))
                        .finally(() => setBusy(false));
                    }}
                  >
                    Retry failed
                  </button>
                </div>
              )}
              <h2>Meta-stories</h2>
              <p className="muted">
                Rebuild every story from RSS text with the nearest-neighbour grouper. AI titles are
                replaced. Thumbs-learned word weights are kept. Does not require AI triage.
              </p>
              <div className="settings-row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || reindexing || aiTesting}
                  onClick={() => {
                    setReindexing(true);
                    setReindexCount(null);
                    setError(null);
                    void backend.stories
                      .reindex()
                      .then((r) => setReindexCount(r.storyCount))
                      .catch(() => setError(GENERIC_ERROR_MESSAGE))
                      .finally(() => setReindexing(false));
                  }}
                >
                  {reindexing ? "Re-indexing…" : "Re-index all stories"}
                </button>
                {reindexCount !== null ? (
                  <span className="muted">
                    {reindexCount} grouped stor{reindexCount === 1 ? "y" : "ies"}
                  </span>
                ) : null}
              </div>
              <div className="ai-log-panel" ref={logPanelRef}>
                {aiLogs.length === 0 ? (
                  <div className="muted">No log entries yet.</div>
                ) : (
                  aiLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className={`ai-log-line ${entry.level === "error" ? "ai-log-line-error" : ""}`}
                    >
                      <span className="ai-log-ts">{new Date(entry.ts).toLocaleTimeString()}</span>
                      <span className={`ai-log-level ai-log-level-${entry.level}`}>{entry.level}</span>
                      <span className="ai-log-message">
                        {entry.level === "error"
                          ? entry.articleId
                            ? "processing failed"
                            : "AI operation failed"
                          : entry.message}
                        {entry.level !== "error" && entry.detail && !entry.message.includes(entry.detail) ? (
                          <span className="ai-log-detail"> — {entry.detail}</span>
                        ) : null}
                        {entry.articleId ? (
                          <button
                            type="button"
                            className="ai-log-article"
                            title={`Open article ${entry.articleId}`}
                            onClick={() => {
                              void onOpenArticle(entry.articleId!).catch(() => {
                                setError(GENERIC_ERROR_MESSAGE);
                              });
                            }}
                          >
                            · {entry.articleId.slice(0, 8)}
                          </button>
                        ) : null}
                      </span>
                    </div>
                  ))
                )}
              </div>
              <p className="muted">
                When enabled, newly fetched articles are queued for priority scoring and story grouping via
                your local model. No cloud calls.
              </p>
            </section>
          )}

          {section === "errors" && (
            <section className="settings-section">
              <h2>Errors</h2>
              <p className="muted">
                Detailed failures are stored in the local database so the main interface can stay concise.
              </p>
              <div className="error-log-panel">
                {errorLogs.length === 0 ? (
                  <div className="muted">No errors recorded yet.</div>
                ) : (
                  errorLogs.map((entry) => (
                    <article key={entry.id} className="error-log-entry">
                      <div className="error-log-heading">
                        <strong>{entry.operation}</strong>
                        <time dateTime={entry.occurredAt}>{new Date(entry.occurredAt).toLocaleString()}</time>
                      </div>
                      <div className="muted">{entry.source || "app"}</div>
                      <div>{entry.message}</div>
                      {entry.detail ? <pre>{entry.detail}</pre> : null}
                    </article>
                  ))
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
