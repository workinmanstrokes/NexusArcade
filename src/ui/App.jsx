import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  Gamepad2,
  AppWindow,
  Search,
  RefreshCw,
  Play,
  RotateCcw,
  Square,
  Maximize2,
  Minimize2,
  Smartphone,
  Monitor,
  FolderOpen,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  Minus,
  X,
  Loader2,
  Zap,
  Hammer,
  CalendarClock,
  CheckCircle2,
  GitPullRequest
} from 'lucide-react';

function formatRelativeTime(ms) {
  if (!ms) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function ItemIcon({ item, size = 'md' }) {
  const [failed, setFailed] = useState(false);
  const dim = size === 'lg' ? 'w-12 h-12 rounded-xl text-lg' : 'w-10 h-10 rounded-xl text-sm';

  if (item.iconFile && !failed) {
    return (
      <img
        src={`/icon/${item.id}?v=${item.lastUpdatedMs}`}
        alt={item.title}
        onError={() => setFailed(true)}
        className={`${dim} object-cover bg-slate-900 border border-white/10 shrink-0`}
      />
    );
  }

  const initials = item.title
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className={`${dim} shrink-0 flex items-center justify-center font-black border border-white/15 shadow-inner ${
        item.kind === 'game'
          ? 'bg-gradient-to-br from-fuchsia-600/40 via-indigo-600/40 to-cyan-500/40 text-fuchsia-200'
          : 'bg-gradient-to-br from-cyan-600/40 to-emerald-600/40 text-cyan-200'
      }`}
    >
      {initials || '▶'}
    </div>
  );
}

export function App() {
  const [items, setItems] = useState([]);
  const [spotlightIds, setSpotlightIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [wsOnline, setWsOnline] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'game' | 'app' | 'wms' | 'updated' | 'web' | 'native'
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Daily Auto-Update State
  const [dailyStatus, setDailyStatus] = useState({
    running: false,
    progressMessage: '',
    todayDateKey: '',
    upToDateToday: false,
    state: { history: [], nextScheduledIso: null, lastDailyRunIso: null, taskScheduled: false }
  });
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [configInfo, setConfigInfo] = useState(null);
  const [configDraft, setConfigDraft] = useState({ workspaceRoot: '', githubUsername: '' });
  const [showHidden, setShowHidden] = useState(false);

  // Active Right-Pane Stage State
  const [activeItemId, setActiveItemId] = useState(null);
  const [stageMode, setStageMode] = useState('idle'); // 'idle' | 'loading' | 'iframe' | 'native-docked' | 'unity-needs-build' | 'error'
  const [iframeUrl, setIframeUrl] = useState('');
  const [iframeNonce, setIframeNonce] = useState(0);
  const [stageError, setStageError] = useState('');
  const [aspectMode, setAspectMode] = useState('fill'); // 'fill' | '16:9' | '9:16'
  const [autoHotReload, setAutoHotReload] = useState(true);
  const [pendingStageUpdate, setPendingStageUpdate] = useState(false);
  const [buildingUnity, setBuildingUnity] = useState(false);
  const [toast, setToast] = useState(null);
  const [stageFullscreen, setStageFullscreen] = useState(false);

  const stageBoxRef = useRef(null);
  const iframeRef = useRef(null);
  const activeItemIdRef = useRef(null);
  const autoHotReloadRef = useRef(true);
  const stageModeRef = useRef('idle');

  activeItemIdRef.current = activeItemId;
  autoHotReloadRef.current = autoHotReload;
  stageModeRef.current = stageMode;

  const isElectron = Boolean(window.arcadeDesktop?.isElectron);

  function notify(msg) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4200);
  }

  const getStageCssRect = useCallback(() => {
    const el = stageBoxRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height
    };
  }, []);

  async function loadCatalogAndDaily() {
    try {
      const [catRes, dailyRes, cfgRes] = await Promise.all([
        fetch('/api/catalog'),
        fetch('/api/daily-update/status'),
        fetch('/api/config')
      ]);
      if (cfgRes.ok) {
        const cfgData = await cfgRes.json();
        setConfigInfo(cfgData);
        setConfigDraft({
          workspaceRoot: cfgData.config?.workspaceRoot || '',
          githubUsername: cfgData.config?.githubUsername || ''
        });
      }
      const catData = await catRes.json();
      setItems(catData.items || []);
      if (catData.spotlightIds) setSpotlightIds(catData.spotlightIds);

      if (dailyRes.ok) {
        const dData = await dailyRes.json();
        setDailyStatus({
          running: Boolean(dData.running),
          progressMessage: dData.progressMessage || '',
          todayDateKey: dData.todayDateKey || '',
          upToDateToday: Boolean(dData.upToDateToday),
          state: dData.state || { history: [] }
        });
      }
    } finally {
      setLoading(false);
    }
  }

  const playInRightPane = useCallback(
    async (item, options = {}) => {
      if (!item) return;
      const { forceGodot = false, forceNativeExe = false, silentReload = false } = options;

      if (window.arcadeDesktop?.stopDockedNative) {
        await window.arcadeDesktop.stopDockedNative();
      }

      setActiveItemId(item.id);
      setPendingStageUpdate(false);
      setStageError('');

      if (!silentReload) {
        setStageMode('loading');
        setAspectMode(item.preferMobileAspect ? '9:16' : 'fill');
      }

      try {
        if ((forceGodot || forceNativeExe) && window.arcadeDesktop?.launchDockedNative) {
          setStageMode('native-docked');
          setTimeout(async () => {
            const rect = getStageCssRect();
            await window.arcadeDesktop.launchDockedNative(item, rect, forceGodot);
          }, 80);
          return;
        }

        const res = await fetch(`/api/items/${item.id}/prepare`, { method: 'POST' });
        const data = await res.json();

        if (!data.ok) {
          setStageMode('error');
          setStageError(data.error || 'Failed starting title');
          return;
        }

        if (data.mode === 'iframe') {
          const sep = data.playUrl.includes('?') ? '&' : '?';
          setIframeUrl(`${data.playUrl}${sep}t=${Date.now()}`);
          setIframeNonce((n) => n + 1);
          setStageMode('iframe');
          setTimeout(() => iframeRef.current?.focus(), 180);
          return;
        }

        if (data.mode === 'native-docked') {
          setStageMode('native-docked');
          if (window.arcadeDesktop?.launchDockedNative) {
            setTimeout(async () => {
              const rect = getStageCssRect();
              const dockOut = await window.arcadeDesktop.launchDockedNative(data.item || item, rect, false);
              if (!dockOut?.ok) {
                setStageMode('error');
                setStageError(dockOut?.error || 'Failed docking native game window.');
              }
            }, 90);
          } else {
            setStageMode('error');
            setStageError(
              'Open NexusArcade desktop app to dock native Windows / Godot / Unity games inside the right pane.'
            );
          }
          return;
        }

        if (data.mode === 'unity-needs-build') {
          setStageMode('unity-needs-build');
        }
      } catch (err) {
        setStageMode('error');
        setStageError(err.message);
      }
    },
    [getStageCssRect]
  );

  useEffect(() => {
    loadCatalogAndDaily();

    let ws = null;
    let closed = false;
    const connectWs = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      ws.onopen = () => setWsOnline(true);
      ws.onclose = () => {
        setWsOnline(false);
        if (!closed) setTimeout(connectWs, 2000);
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'catalog:added') {
            setItems((prev) => [msg.payload, ...prev.filter((x) => x.id !== msg.payload.id)]);
            notify(`New playable added to Arcade: ${msg.payload.title}!`);
          } else if (msg.type === 'catalog:rescan') {
            setItems(msg.payload || []);
          } else if (msg.type === 'item:updating') {
            setItems((prev) =>
              prev.map((x) => (x.id === msg.payload.id ? { ...x, rebuilding: true } : x))
            );
          } else if (msg.type === 'item:updated') {
            const updated = msg.payload;
            setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
            notify(`${updated.title} updated automatically!`);

            if (activeItemIdRef.current === updated.id) {
              if (autoHotReloadRef.current && stageModeRef.current === 'iframe') {
                playInRightPane(updated, { silentReload: true });
              } else {
                setPendingStageUpdate(true);
              }
            }
          } else if (msg.type === 'daily:started') {
            setDailyStatus((prev) => ({
              ...prev,
              running: true,
              progressMessage: 'Checking daily updates from GitHub...'
            }));
          } else if (msg.type === 'daily:progress') {
            setDailyStatus((prev) => ({
              ...prev,
              running: true,
              progressMessage: msg.payload?.message || 'Syncing daily updates...'
            }));
          } else if (msg.type === 'daily:completed') {
            const p = msg.payload || {};
            setDailyStatus({
              running: false,
              progressMessage: '',
              todayDateKey: p.todayDateKey || '',
              upToDateToday: true,
              state: p.state || { history: [] }
            });
            if (p.spotlightIds) setSpotlightIds(p.spotlightIds);
            notify(`Daily Update Complete: ${p.entry?.summary || 'All titles synced!'}`);
          } else if (msg.type === 'daily:error') {
            setDailyStatus((prev) => ({
              ...prev,
              running: false,
              progressMessage: '',
              state: { ...(prev.state || {}), status: 'error', error: msg.payload?.error || 'Sync failed' }
            }));
            notify(`Sync failed: ${msg.payload?.error || 'unknown error'}`);
          }
        } catch {
          // ignore
        }
      };
    };
    connectWs();

    const unsubExit = window.arcadeDesktop?.onDockedExited?.(({ itemId }) => {
      if (activeItemIdRef.current === itemId) {
        setStageMode('idle');
      }
    });

    return () => {
      closed = true;
      ws?.close();
      unsubExit?.();
    };
  }, [playInRightPane]);

  useEffect(() => {
    if (stageMode !== 'native-docked' || !window.arcadeDesktop?.syncStageBounds) return;
    const el = stageBoxRef.current;
    if (!el) return;

    const sync = () => {
      const rect = getStageCssRect();
      if (rect) window.arcadeDesktop.syncStageBounds(rect);
    };

    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    sync();

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [stageMode, sidebarCollapsed, getStageCssRect]);

  async function handleStopStage() {
    if (window.arcadeDesktop?.stopDockedNative) {
      await window.arcadeDesktop.stopDockedNative();
    }
    setStageMode('idle');
    setIframeUrl('');
    setPendingStageUpdate(false);
  }

  async function handleRescan() {
    const res = await fetch('/api/rescan', { method: 'POST' });
    const data = await res.json();
    if (data.items) setItems(data.items);
    if (data.spotlightIds) setSpotlightIds(data.spotlightIds);
    notify(`Synced ${data.items?.length || 0} playable games & apps.`);
  }

  async function handleRunDailyUpdateNow() {
    if (dailyStatus.running) return;
    setDailyStatus((prev) => ({ ...prev, running: true, progressMessage: 'Starting daily update...' }));
    await fetch('/api/daily-update/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trigger: 'manual-ui' })
    });
  }

  async function handleBuildAndPlayUnity(item) {
    setBuildingUnity(true);
    setStageError('');
    try {
      const res = await fetch(`/api/items/${item.id}/build-unity`, { method: 'POST' });
      const data = await res.json();
      if (data.ok && data.item) {
        setItems((prev) => prev.map((x) => (x.id === data.item.id ? data.item : x)));
        await playInRightPane(data.item);
      } else {
        setStageError(data.error || 'Unity export failed');
      }
    } finally {
      setBuildingUnity(false);
    }
  }

  async function handleSaveConfig() {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(configDraft)
    });
    const data = await res.json();
    if (data.ok) {
      setConfigInfo({ configured: true, config: data.config, problems: data.problems });
      if (data.items) setItems(data.items);
      notify('Configuration saved. Catalog rescanned with the new workspace.');
    } else {
      notify(`Could not save configuration: ${data.error || 'unknown error'}`);
    }
  }

  async function handleOverride(item, kind) {
    const enabled = kind === 'pinned' ? !item.pinned : !item.hidden;
    const res = await fetch(`/api/items/${item.id}/override`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, enabled })
    });
    const data = await res.json();
    if (data.items) setItems(data.items);
    notify(`${item.title} ${enabled ? (kind === 'pinned' ? 'pinned' : 'hidden') : kind === 'pinned' ? 'unpinned' : 'unhidden'}.`);
  }

  async function handleOpenExternal(item) {
    if (!item) return;
    if (item.playType?.startsWith('web')) {
      window.open(`/play/${item.id}/`, '_blank', 'noopener');
      return;
    }
    const res = await fetch(`/api/items/${item.id}/open-external`, { method: 'POST' });
    const data = await res.json();
    notify(data.ok ? `Opened externally: ${data.target}` : `Could not open externally: ${data.error}`);
  }

  const activeItem = items.find((i) => i.id === activeItemId) || null;
  const gamesCount = items.filter((i) => i.kind === 'game').length;
  const appsCount = items.filter((i) => i.kind === 'app').length;
  const wmsCount = items.filter((i) => i.sourceOrg && i.sourceOrg !== 'local').length;
  const githubUsername = configInfo?.config?.githubUsername || 'GitHub';

  const spotlightItems = spotlightIds
    .map((id) => items.find((i) => i.id === id))
    .filter(Boolean);
  const featuredItems = spotlightItems.length >= 4 ? spotlightItems : items.slice(0, 6);

  const filteredItems = items
    .filter((i) => showHidden || !i.hidden)
    .filter((i) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        if (
          !i.title.toLowerCase().includes(q) &&
          !i.folderName.toLowerCase().includes(q) &&
          !i.engineLabel.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      if (filter === 'game') return i.kind === 'game';
      if (filter === 'app') return i.kind === 'app';
      if (filter === 'wms') return i.sourceOrg && i.sourceOrg !== 'local';
      if (filter === 'updated')
        return Boolean(i.justUpdatedAt) || Date.now() - i.lastUpdatedMs < 48 * 3600 * 1000;
      if (filter === 'web') return i.playType.startsWith('web');
      if (filter === 'native') return !i.playType.startsWith('web');
      return true;
    })
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      if (a.folderName === 'hockey-arcade-repo') return -1;
      if (b.folderName === 'hockey-arcade-repo') return 1;
      if (filter === 'updated') return b.lastUpdatedMs - a.lastUpdatedMs;
      if (Boolean(a.justUpdatedAt) !== Boolean(b.justUpdatedAt)) return a.justUpdatedAt ? -1 : 1;
      return 0;
    });

  const latestSync = dailyStatus.state?.history?.[0] || null;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#07080d] text-slate-100 overflow-hidden">
      {/* Top Custom Arcade Bar */}
      {!stageFullscreen && (
        <header className="h-12 bg-[#0b0d16] border-b border-indigo-500/20 px-4 flex items-center justify-between gap-4 shrink-0 app-drag">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-fuchsia-500 via-indigo-500 to-cyan-400 flex items-center justify-center text-slate-950 font-black text-xs shadow-lg shadow-fuchsia-500/25">
              ▶
            </div>
            <div className="flex items-center gap-2">
              <span className="font-black text-sm tracking-tight bg-gradient-to-r from-fuchsia-300 via-white to-cyan-300 bg-clip-text text-transparent">
                NEXUS ARCADE
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
                {gamesCount} Games • {appsCount} Apps
              </span>
              <span className="hidden md:inline-block text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                {wmsCount} {githubUsername}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 app-no-drag">
            {/* Daily Auto-Update Status & Feed Trigger */}
            <button
              onClick={() => setDailyModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                dailyStatus.running
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                  : dailyStatus.upToDateToday
                    ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/25 hover:bg-emerald-500/20'
                    : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/25'
              }`}
            >
              {dailyStatus.running ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <CalendarClock className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {dailyStatus.running
                  ? 'Daily Update Syncing...'
                  : dailyStatus.upToDateToday
                    ? `Daily Updates Active (${dailyStatus.todayDateKey})`
                    : 'Daily Auto-Updater'}
              </span>
            </button>

            <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] bg-slate-900 text-slate-300 border border-slate-800">
              <span
                className={`w-2 h-2 rounded-full ${
                  wsOnline ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              Live Watcher
            </span>

            <button
              onClick={handleRescan}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-cyan-400" /> Sync Shelf
            </button>

            {isElectron && (
              <div className="flex items-center ml-2 border-l border-slate-800 pl-2 gap-1">
                <button
                  onClick={() => window.arcadeDesktop.minimize()}
                  className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => window.arcadeDesktop.toggleMaximize()}
                  className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
                >
                  <Square className="w-3 h-3" />
                </button>
                <button
                  onClick={() => window.arcadeDesktop.closeApp()}
                  className="p-1.5 rounded hover:bg-rose-500/25 text-slate-400 hover:text-rose-300"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </header>
      )}

      {/* Main Split-Screen Body: Left Library Shelf + Right Live Playable Stage */}
      <div className="flex-1 flex min-h-0">
        {/* FIRST-RUN CONFIGURATION */}
        {configInfo && !configInfo.configured && !stageFullscreen && (
          <div className="absolute z-40 top-14 left-1/2 -translate-x-1/2 w-[min(560px,92vw)] rounded-2xl bg-[#0b0f1d] border border-amber-500/40 shadow-2xl p-4 space-y-3">
            <div className="text-sm font-black text-white">First-run setup</div>
            <p className="text-xs text-slate-400">
              NexusArcade has no saved configuration yet, so it is using defaults. Set your workspace
              root and GitHub username; they are stored in config.local.json on this machine only.
            </p>
            <label className="block text-[11px] font-bold text-slate-300">
              Workspace root
              <input
                value={configDraft.workspaceRoot}
                onChange={(e) => setConfigDraft((d) => ({ ...d, workspaceRoot: e.target.value }))}
                className="mt-1 w-full bg-[#06070c] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <label className="block text-[11px] font-bold text-slate-300">
              GitHub username
              <input
                value={configDraft.githubUsername}
                onChange={(e) => setConfigDraft((d) => ({ ...d, githubUsername: e.target.value }))}
                className="mt-1 w-full bg-[#06070c] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <button
              onClick={handleSaveConfig}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 cursor-pointer"
            >
              Save configuration
            </button>
          </div>
        )}

        {/* LEFT PANE: Playable Games & Apps Shelf */}
        {!stageFullscreen && (
          <aside
            className={`${
              sidebarCollapsed ? 'w-16' : 'w-88'
            } bg-[#0b0d16] border-r border-slate-800/90 flex flex-col shrink-0 transition-all duration-200`}
          >
            {/* Shelf Controls */}
            <div className="p-3 border-b border-slate-800/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                {!sidebarCollapsed && (
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search games & apps..."
                      className="w-full bg-[#06070c] border border-slate-800 focus:border-fuchsia-500/60 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none"
                    />
                  </div>
                )}
                <button
                  onClick={() => setSidebarCollapsed((v) => !v)}
                  title={sidebarCollapsed ? 'Expand Arcade Shelf' : 'Collapse Shelf for Wider Play Stage'}
                  className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer mx-auto"
                >
                  {sidebarCollapsed ? (
                    <PanelLeftOpen className="w-4 h-4" />
                  ) : (
                    <PanelLeftClose className="w-4 h-4" />
                  )}
                </button>
              </div>

              {!sidebarCollapsed && (
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'game', label: 'Games' },
                    { id: 'app', label: 'Apps' },
                    { id: 'wms', label: 'GitHub' },
                    { id: 'updated', label: 'Updated' },
                    { id: 'web', label: 'Web' },
                    { id: 'native', label: 'Engine' }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setFilter(tab.id)}
                      className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold transition cursor-pointer ${
                        filter === tab.id
                          ? 'bg-gradient-to-r from-fuchsia-500 to-cyan-500 text-slate-950 font-bold'
                          : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!sidebarCollapsed && (
              <div className="px-3 pb-2">
                <button
                  onClick={() => setShowHidden((v) => !v)}
                  className="text-[10.5px] font-semibold text-slate-400 hover:text-white cursor-pointer"
                >
                  {showHidden ? 'Hide hidden entries' : 'Show hidden entries'}
                </button>
              </div>
            )}

            {/* Cartridge List */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {loading ? (
                <div className="py-12 text-center text-xs text-slate-500">Scanning games & apps...</div>
              ) : (
                filteredItems.map((item) => {
                  const isPlaying = activeItemId === item.id && stageMode !== 'idle';
                  const isHockey2026 = item.folderName === 'hockey-arcade-repo';
                  return (
                    <button
                      key={item.id}
                      onClick={() => playInRightPane(item)}
                      title={`${item.title} (${item.engineLabel})`}
                      className={`w-full text-left rounded-xl p-2.5 border transition flex items-center gap-3 cursor-pointer ${
                        isPlaying
                          ? 'bg-gradient-to-r from-fuchsia-500/20 via-indigo-500/15 to-cyan-500/15 border-fuchsia-400/50 arcade-pulse'
                          : isHockey2026
                            ? 'bg-gradient-to-r from-cyan-500/12 via-indigo-500/10 to-amber-500/10 border-cyan-500/40 hover:border-cyan-400'
                            : 'bg-[#0f1320]/80 hover:bg-[#151b2d] border-slate-800/80 hover:border-slate-700'
                      }`}
                    >
                      <ItemIcon item={item} />

                      {!sidebarCollapsed && (
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-bold text-white truncate">{item.title}</span>
                            {item.rebuilding ? (
                              <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300">
                                <Loader2 className="w-2.5 h-2.5 animate-spin" /> Sync
                              </span>
                            ) : isHockey2026 ? (
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[9.5px] font-black bg-cyan-400 text-slate-950">
                                2026 3D
                              </span>
                            ) : item.justUpdatedAt ? (
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                UPDATED
                              </span>
                            ) : isPlaying ? (
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold bg-fuchsia-500 text-slate-950">
                                LIVE
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center justify-between gap-2 mt-1">
                            <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 truncate">
                              {item.kind === 'game' ? (
                                <Gamepad2 className="w-3 h-3 text-fuchsia-400 shrink-0" />
                              ) : (
                                <AppWindow className="w-3 h-3 text-cyan-400 shrink-0" />
                              )}
                              {item.engineLabel}
                            </span>
                            <span
                              className="text-[10px] font-mono text-slate-500 shrink-0"
                              title={item.lastUpdatedIso ? `Last updated ${item.lastUpdatedIso}` : ''}
                            >
                              {formatRelativeTime(item.lastUpdatedMs)}
                            </span>
                          </div>
                          {(item.pinned || item.hidden || item.broken || item.sourceOnly) && (
                            <div className="flex gap-1 mt-1 flex-wrap">
                              {item.pinned && (
                                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-500/20 text-amber-300">PINNED</span>
                              )}
                              {item.hidden && (
                                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-slate-700 text-slate-300">HIDDEN</span>
                              )}
                              {item.broken && (
                                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-rose-500/20 text-rose-300" title={item.brokenReason || ''}>BROKEN</span>
                              )}
                              {item.sourceOnly && (
                                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-indigo-500/20 text-indigo-300">SOURCE ONLY</span>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* RIGHT PANE: THE EMBEDDED PLAYABLE ARCADE STAGE */}
        <section className="flex-1 flex flex-col min-w-0 bg-[#05060a]">
          {/* Stage Bezel Control Header */}
          <div className="h-12 px-4 bg-[#0d101b] border-b border-slate-800/90 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              {activeItem ? (
                <>
                  <span className="text-sm font-extrabold text-white truncate">{activeItem.title}</span>
                  <span className="hidden md:inline-block px-2 py-0.5 rounded text-[11px] font-mono bg-slate-800 text-cyan-300 border border-slate-700">
                    {activeItem.engineLabel}
                  </span>
                  {activeItem.sourceOrg && activeItem.sourceOrg !== 'local' && (
                    <span className="hidden lg:inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                      {activeItem.sourceOrg}
                    </span>
                  )}
                  {pendingStageUpdate && (
                    <button
                      onClick={() => playInRightPane(activeItem)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 animate-pulse cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5" /> New Update Ready — Reload Stage
                    </button>
                  )}
                </>
              ) : (
                <span className="text-xs text-slate-400 font-medium">
                  Select any Game or App on the left to play directly inside this pane
                </span>
              )}
            </div>

            {/* Stage Controls */}
            {activeItem && stageMode !== 'idle' && (
              <div className="flex items-center gap-1.5">
                {activeItem.altGodotAvailable && isElectron && (
                  <button
                    onClick={() =>
                      playInRightPane(activeItem, { forceGodot: stageMode !== 'native-docked' })
                    }
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 cursor-pointer"
                  >
                    {stageMode === 'native-docked' ? 'Switch to HTML5' : 'Switch to Godot Engine'}
                  </button>
                )}

                {activeItem.altNativeExeAvailable && isElectron && (
                  <button
                    onClick={() =>
                      playInRightPane(activeItem, { forceNativeExe: stageMode !== 'native-docked' })
                    }
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 cursor-pointer"
                  >
                    {stageMode === 'native-docked' ? 'Switch to 2026 3D WebGL2' : 'Classic Pygame .EXE'}
                  </button>
                )}

                {stageMode === 'iframe' && (
                  <div className="hidden sm:flex items-center bg-slate-900 rounded-lg p-0.5 border border-slate-800">
                    {[
                      { id: 'fill', label: 'Fill', Icon: Maximize2 },
                      { id: '16:9', label: '16:9', Icon: Monitor },
                      { id: '9:16', label: 'Mobile', Icon: Smartphone }
                    ].map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        onClick={() => setAspectMode(id)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                          aspectMode === id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <Icon className="w-3 h-3" /> {label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  onClick={() => setAutoHotReload((v) => !v)}
                  title="Automatically hot-reload the game in this pane whenever its code or assets update"
                  className={`hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    autoHotReload
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  <Sparkles className="w-3 h-3" /> Auto-Reload {autoHotReload ? 'ON' : 'OFF'}
                </button>

                <button
                  onClick={() => playInRightPane(activeItem)}
                  title="Restart / Reload in Right Pane"
                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>

                {isElectron && (
                  <button
                    onClick={() => window.arcadeDesktop.openFolder(activeItem.path)}
                    title="Open Game/App Folder"
                    className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                )}

                {stageMode === 'iframe' && (
                  <button
                    onClick={() => setStageFullscreen((v) => !v)}
                    title={stageFullscreen ? 'Exit Full Window Stage' : 'Expand Stage Full Window'}
                    className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                  >
                    {stageFullscreen ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}

                <button
                  onClick={() => handleOpenExternal(activeItem)}
                  title="Open externally (fallback if the stage cannot embed this title)"
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  Open externally
                </button>
                <button
                  onClick={() => handleOverride(activeItem, 'pinned')}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  {activeItem.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button
                  onClick={() => handleOverride(activeItem, 'hidden')}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  {activeItem.hidden ? 'Unhide' : 'Hide'}
                </button>
                <button
                  onClick={handleStopStage}
                  title="Stop / Close Active Game"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" /> Stop
                </button>
              </div>
            )}
          </div>

          {/* LIVE VIEWPORT CANVAS */}
          <div
            ref={stageBoxRef}
            id="arcade-stage-viewport"
            className="flex-1 relative flex items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_center,#131728_0%,#05060a_75%)]"
          >
            {/* IDLE ATTRACT MODE + DAILY SPOTLIGHT */}
            {stageMode === 'idle' && (
              <div className="max-w-4xl w-full p-6 md:p-8 text-center space-y-5 overflow-y-auto max-h-full">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30">
                  <Gamepad2 className="w-4 h-4" /> Right-Pane Live Arcade Deck • Daily Auto-Updating
                </div>
                <h1 className="text-3xl font-black text-white tracking-tight">
                  Click Any Game or App to Play Right Here
                </h1>
                <p className="text-sm text-slate-400 max-w-2xl mx-auto">
                  Featuring <b className="text-cyan-300">Hockey Arcade 2026 (3D WebGL2)</b> plus all{' '}
                  <b className="text-fuchsia-300">{wmsCount} {githubUsername}</b> games &amp; apps — with
                  automatic daily GitHub updates, bundle rebuilds, and live hot-reload.
                </p>

                {/* Daily Update Digest Strip */}
                <div className="max-w-2xl mx-auto rounded-2xl bg-[#0c1120]/90 border border-emerald-500/30 px-4 py-3 flex items-center justify-between gap-3 text-left">
                  <div className="min-w-0">
                    <div className="text-[10px] font-black uppercase tracking-wider text-emerald-400">
                      📅 Daily Auto-Update Engine ({dailyStatus.todayDateKey || 'Active'})
                    </div>
                    <div className="text-xs text-slate-300 truncate mt-0.5">
                      {dailyStatus.running
                        ? dailyStatus.progressMessage || 'Syncing GitHub repositories...'
                        : latestSync?.summary ||
                          'Scheduled daily at 09:00 AM + automatic startup sync for new updates.'}
                    </div>
                  </div>
                  <button
                    onClick={handleRunDailyUpdateNow}
                    disabled={dailyStatus.running}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${dailyStatus.running ? 'animate-spin' : ''}`} />
                    {dailyStatus.running ? 'Updating...' : 'Check Updates'}
                  </button>
                </div>

                {/* Today's Daily Spotlight Grid */}
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] font-bold uppercase tracking-widest text-slate-400">
                    ★ Today&apos;s Featured Arcade Rotation ★
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-left">
                    {featuredItems.slice(0, 4).map((feat) => (
                      <button
                        key={feat.id}
                        onClick={() => playInRightPane(feat)}
                        className="rounded-2xl bg-[#0e1220]/90 hover:bg-[#161c32] border border-slate-800 hover:border-cyan-400/60 p-3.5 flex items-center gap-3 transition group cursor-pointer"
                      >
                        <ItemIcon item={feat} size="lg" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white group-hover:text-cyan-300 truncate">
                            {feat.title}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate mt-0.5">
                            {feat.engineLabel}
                          </div>
                          <div className="inline-flex items-center gap-1 text-[10px] font-semibold text-fuchsia-300 mt-1">
                            <Play className="w-2.5 h-2.5 fill-current" /> Play Now
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* LOADING STAGE */}
            {stageMode === 'loading' && (
              <div className="flex flex-col items-center gap-3">
                <Loader2 className="w-9 h-9 text-fuchsia-400 animate-spin" />
                <div className="text-sm font-bold text-white">
                  Booting {activeItem?.title} in Right Pane...
                </div>
                <div className="text-xs text-slate-400">{activeItem?.engineLabel}</div>
              </div>
            )}

            {/* WEB / HTML5 / 3D WEBGL2 / SERVER EMBEDDED IFRAME PLAYER */}
            {stageMode === 'iframe' && iframeUrl && (
              <div
                className={
                  aspectMode === '9:16'
                    ? 'h-[94%] aspect-[9/16] rounded-[28px] border-4 border-slate-700/90 shadow-2xl overflow-hidden bg-black'
                    : aspectMode === '16:9'
                      ? 'w-[96%] max-h-[96%] aspect-video rounded-xl border border-slate-800 shadow-2xl overflow-hidden bg-black'
                      : 'w-full h-full bg-black'
                }
              >
                <iframe
                  key={iframeNonce}
                  ref={iframeRef}
                  src={iframeUrl}
                  title={activeItem?.title || 'Arcade Stage'}
                  allow="autoplay; fullscreen; gamepad; clipboard-read; clipboard-write"
                  className="w-full h-full border-0"
                />
              </div>
            )}

            {/* DOCKED NATIVE ENGINE VIEWPORT */}
            {stageMode === 'native-docked' && (
              <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 pointer-events-none">
                <div className="rounded-2xl bg-slate-900/70 border border-slate-800 px-6 py-4 space-y-1">
                  <div className="text-xs font-bold text-fuchsia-300 uppercase tracking-wider">
                    Hardware-Accelerated Native Viewport Active
                  </div>
                  <div className="text-sm font-semibold text-white">{activeItem?.title}</div>
                  <div className="text-xs text-slate-400">
                    Docked directly inside the Right-Pane Stage ({activeItem?.engineLabel})
                  </div>
                </div>
              </div>
            )}

            {/* UNITY SOURCE 1-CLICK BUILD & DOCK */}
            {stageMode === 'unity-needs-build' && activeItem && (
              <div className="max-w-md rounded-2xl bg-[#0e1322] border border-indigo-500/35 p-6 text-center space-y-4">
                <Hammer className="w-10 h-10 text-indigo-400 mx-auto" />
                <h3 className="text-base font-bold text-white">
                  Build Playable Binary for {activeItem.title}
                </h3>
                <p className="text-xs text-slate-400">
                  This Unity 6 project hasn&apos;t exported a standalone executable yet. Click below to
                  compile it headlessly once — then it will play directly inside this right pane!
                </p>
                {stageError && <p className="text-xs text-rose-300">{stageError}</p>}
                <button
                  onClick={() => handleBuildAndPlayUnity(activeItem)}
                  disabled={buildingUnity}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white cursor-pointer"
                >
                  {buildingUnity ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                  {buildingUnity ? 'Compiling with Unity 6 Headless...' : '1-Click Build & Play in Right Pane'}
                </button>
              </div>
            )}

            {/* ERROR STATE */}
            {stageMode === 'error' && (
              <div className="max-w-md rounded-2xl bg-rose-950/30 border border-rose-500/35 p-6 text-center space-y-3">
                <div className="text-sm font-bold text-rose-200">Could Not Launch Title</div>
                <p className="text-xs text-slate-300">{stageError}</p>
                {activeItem && (
                  <div className="flex gap-2 justify-center">
                    <button
                      onClick={() => playInRightPane(activeItem)}
                      className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                    >
                      Retry
                    </button>
                    <button
                      onClick={() => handleOpenExternal(activeItem)}
                      className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/40 cursor-pointer"
                    >
                      Open externally
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* DAILY AUTO-UPDATE DRAWER / MODAL */}
      {dailyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-xl w-full rounded-2xl bg-[#0b0f1d] border border-indigo-500/35 shadow-2xl overflow-hidden flex flex-col max-h-[84vh]">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CalendarClock className="w-5 h-5 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-black text-white">
                    NexusArcade Daily Auto-Update Center
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Syncs new repos &amp; commits from github.com/{githubUsername} every day
                  </p>
                </div>
              </div>
              <button
                onClick={() => setDailyModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Today&apos;s Status</div>
                  <div className="text-xs font-bold text-emerald-300 mt-1 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    {dailyStatus.upToDateToday ? 'Synced Today' : 'Ready to Sync'}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Daily Schedule</div>
                  <div className="text-xs font-bold text-cyan-300 mt-1">
                    Daily @ 09:00 AM + Startup Sync
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 text-[11px] text-slate-300 space-y-1">
                <div>
                  Last sync:{' '}
                  {dailyStatus.state?.lastSyncAt
                    ? `${new Date(dailyStatus.state.lastSyncAt).toLocaleString()} via ${dailyStatus.state.lastTrigger || 'unknown'}`
                    : 'never run'}
                </div>
                <div>
                  Status: {dailyStatus.state?.status || 'never-run'}
                  {dailyStatus.state?.lastSuccessAt
                    ? ` · last success ${new Date(dailyStatus.state.lastSuccessAt).toLocaleString()}`
                    : ''}
                </div>
                {dailyStatus.state?.error && (
                  <div className="text-rose-300">Error: {dailyStatus.state.error}</div>
                )}
                {dailyStatus.state?.lock && (
                  <div className="text-amber-300">
                    Sync lock held by {dailyStatus.state.lock.trigger} since{' '}
                    {new Date(dailyStatus.state.lock.acquiredAt).toLocaleString()}
                  </div>
                )}
              </div>

              {dailyStatus.running && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-center gap-2.5 text-xs text-amber-200">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{dailyStatus.progressMessage || 'Checking repositories for updates...'}</span>
                </div>
              )}

              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-300">Recent Daily Sync Feed</span>
                <button
                  onClick={handleRunDailyUpdateNow}
                  disabled={dailyStatus.running}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${dailyStatus.running ? 'animate-spin' : ''}`} />
                  {dailyStatus.running ? 'Syncing Now...' : 'Run Daily Update Now'}
                </button>
              </div>

              <div className="space-y-2.5">
                {(dailyStatus.state?.history || []).length === 0 ? (
                  <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-800 rounded-xl">
                    No sync logs recorded yet — click &quot;Run Daily Update Now&quot; to run your first check!
                  </div>
                ) : (
                  dailyStatus.state.history.slice(0, 8).map((h) => (
                    <div
                      key={h.id}
                      className="rounded-xl bg-slate-900/70 border border-slate-800 p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-white flex items-center gap-1.5">
                          <GitPullRequest className="w-3.5 h-3.5 text-fuchsia-400" />
                          {h.dateKey} ({h.trigger})
                        </span>
                        <span className="text-slate-400 font-mono">
                          {h.status === 'error' ? 'ERROR · ' : ''}
                          {new Date(h.timestampIso).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-xs text-slate-300">{h.summary}</div>
                      {h.updatedRepos?.length > 0 && (
                        <div className="pt-1 space-y-1">
                          {h.updatedRepos.map((u) => (
                            <div key={u.name} className="text-[11px] text-emerald-300 font-mono">
                              • {u.name}: {u.commits?.[0] || 'Updated'}
                            </div>
                          ))}
                        </div>
                      )}
                      {h.newReposCloned?.length > 0 && (
                        <div className="pt-1 space-y-1">
                          {h.newReposCloned.map((n) => (
                            <div key={n.name} className="text-[11px] text-cyan-300 font-mono">
                              + New Title Added: {n.name}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live Auto-Update Toast */}
      {toast && (
        <div className="fixed bottom-5 left-5 z-50 px-4 py-2.5 rounded-xl bg-slate-900/95 border border-fuchsia-500/45 text-xs font-semibold text-fuchsia-100 shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}
