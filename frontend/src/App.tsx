import { useEffect, useRef, useState } from 'react';
import CodeEditor from './components/CodeEditor';
import OutputPanel from './components/OutputPanel';
import AnalysisPanel from './components/AnalysisPanel';
import TracePanel from './components/TracePanel';
import ErrorCoach from './components/ErrorCoach';
import QuestionSolver from './components/QuestionSolver';
import PracticeView from './components/PracticeView';
import PrintSheet from './components/PrintSheet';
import SettingsPage from './components/SettingsPage';
import NotebookPage from './components/NotebookPage';
import NotesPage from './components/NotesPage';
import WebPlayground from './components/WebPlayground';
import JsPlayground from './components/JsPlayground';
import CodePlayground from './components/CodePlayground';
import Logo from './components/Logo';
import LanguageMenu, { type Lang } from './components/LanguageMenu';
import ProgressPage from './components/ProgressPage';
import LearnPage from './components/LearnPage';
import ProgressChip from './components/ProgressChip';
import Toasts from './components/Toasts';
import InputPanel from './components/InputPanel';
import Watermark from './components/Watermark';
import SuggestToggle from './components/SuggestToggle';
import PlaygroundQuestion, { type PgQuestion } from './components/PlaygroundQuestion';
import TranslateButton from './components/TranslateButton';
import FocusTimer from './components/FocusTimer';
import ShortcutsPanel from './components/ShortcutsPanel';
import { UpdateBanner } from './components/Updates';
import { formatCode } from './utils/formatCode';
import { PREF, usePref } from './utils/prefs';
import type { Toast } from './hooks/useProgress';
import { useProgress } from './hooks/useProgress';
import { useTheme } from './hooks/useTheme';
import { analyzeCode, createMyNote, deleteEntry, findSimilar, getEntry, getHealth, getNote as getNotebookNote, listHistory, listLinkedNotes, readQuestionImage, setApiLanguage, solveQuestion, traceCode, updateNote } from './services/api';
import { useRun } from './hooks/useRun';
import RunButton from './components/RunButton';
import WorkspaceEditor from './components/WorkspaceEditor';
import ToolButton from './components/ToolButton';
import CodeHistory, { useAutoCheckpoint } from './components/CodeHistory';
import { useWorkspace } from './hooks/useWorkspace';
import { useHealth } from './hooks/useHealth';
import DebugPanel from './components/DebugPanel';
import AiPanel from './components/AiPanel';
import type { AiMarker } from './components/CodeEditor';
import { useEditorRef } from './hooks/useEditorRef';
import { runCases } from './services/api';
import { recordDaily, recordMock, recordTopicAttempt } from './utils/learning';
import { todayKey } from './utils/dates';
import MockFeedback, { type MockResult } from './components/MockFeedback';
import { useDebugger, useDebugEditor } from './hooks/useDebugger';
import { LangContext } from './utils/LangContext';
import { starterFor, type QLang } from './utils/languages';
import type { NoteLink } from './types/notes';
import { prepareImage } from './utils/image';
import { getKey } from './utils/clientStore';
import type { RunResult } from './types/run';
import type { Analysis } from './types/analysis';
import type { Trace } from './types/practice';
import { entryToPractice, relatedToPractice, type Entry, type HistoryItem, type PracticeProblem } from './types/question';

const STARTER = `public class Main {
    public static void main(String[] args) {
        // Write your code here

    }
}
`;
type View = 'playground' | 'solver' | 'notebook' | 'notes' | 'practice' | 'learn' | 'progress' | 'settings';
type Panel = 'input' | 'output' | 'analysis' | 'trace' | 'debug' | 'ai';

export default function App() {
  const { theme, setTheme, resolved } = useTheme();
  const { progress, today, level, streak, streakState, dayXp, quests, toasts, record, reset } = useProgress();

  const [view, setView] = useState<View>('playground');
  const [lang, setLang] = useState<Lang>(() => { try { const v = localStorage.getItem('algocoach-lang'); return v === 'web' || v === 'js' || v === 'python' || v === 'c' || v === 'cpp' ? v : 'java'; } catch { return 'java'; } });
  useEffect(() => { try { localStorage.setItem('algocoach-lang', lang); } catch { /* storage unavailable */ } }, [lang]);
  // The language that questions, notebook and practice use (HTML pages have none, so they fall back to Java). Sent with every request.
  const qlang: QLang = lang === 'web' ? 'java' : lang;
  setApiLanguage(qlang);
  const [notesTarget, setNotesTarget] = useState<{ id: string; n: number } | undefined>(); // the note to open when Notes opens
  const [nbTarget, setNbTarget] = useState<{ id: string; n: number } | undefined>(); // the notebook page to open
  const targetSeq = useRef(0);
  const [pgNonce, setPgNonce] = useState(0); // bumps to reload a playground with code opened from a solution
  const [pgQ, setPgQ] = useState<PgQuestion | null>(null); // a notebook question being practised in the Playground
  const live = useRef({ code: '', stdin: '' }); // what the Python / C / C++ / JS playground currently holds
  const [focusOn] = usePref(PREF.focusOn, false);
  const [showKeys, setShowKeys] = useState(false);
  const [myToasts, setMyToasts] = useState<Toast[]>([]); // focus-timer messages
  const toast = (text: string) => { const id = Date.now() + Math.random(); setMyToasts((t) => [...t, { id, text, tone: 'goal' }]); setTimeout(() => setMyToasts((t) => t.filter((x) => x.id !== id)), 6000); };
  const resolvedRef = useRef(resolved); resolvedRef.current = resolved;
  // Shortcuts that work anywhere: ? (this list), Alt+1..6 (tabs), Alt+L (light / dark).
  useEffect(() => {
    const order: View[] = ['playground', 'solver', 'notebook', 'notes', 'progress', 'settings', 'learn'];
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || Boolean(t.closest('.monaco-editor')));
    const k = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^Digit[1-7]$/.test(e.code)) { e.preventDefault(); const v = order[Number(e.code.slice(5)) - 1]; if (v === 'notes') setNotesTarget(undefined); setView(v); return; }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyL') { e.preventDefault(); setTheme(resolvedRef.current === 'dark' ? 'light' : 'dark'); return; }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)) { e.preventDefault(); setShowKeys(true); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The Java playground keeps its code and input across restarts, like the other playgrounds (it used to start empty every time).
  const [code, setCode] = useState(() => { try { return localStorage.getItem('algocoach-code-java') ?? STARTER; } catch { return STARTER; } });
  const [stdin, setStdin] = useState(() => { try { return localStorage.getItem('algocoach-stdin-java') ?? ''; } catch { return ''; } });
  useEffect(() => { const id = setTimeout(() => { try { localStorage.setItem('algocoach-code-java', code); } catch { /* storage unavailable */ } }, 300); return () => clearTimeout(id); }, [code]);
  useEffect(() => { try { localStorage.setItem('algocoach-stdin-java', stdin); } catch { /* storage unavailable */ } }, [stdin]);
  const [result, setResult] = useState<RunResult | null>(null);
  const { running, run: exec, stop: stopRunning } = useRun();
  const health = useHealth();
  // The Java editor can also hold a project with several files (📁 Files). jcode is the file on screen.
  const ws = useWorkspace({ lang: 'java', code, setCode, enabled: health.loaded && !health.publicMode && lang === 'java' });
  const jcode = ws.code;
  const checkpoint = useAutoCheckpoint(lang === 'java' ? ws.editorKey : null, jcode);
  const [showHistory, setShowHistory] = useState(false);
  const jdbg = useDebugger('java');
  const jdbgEd = useDebugEditor(jdbg, ws);
  const canDebug = health.loaded && !health.publicMode;
  const jEd = useEditorRef();
  const [jAiMarks, setJAiMarks] = useState<AiMarker[]>([]);
  useEffect(() => { setJAiMarks([]); }, [ws.editorKey]);
  const [panel, setPanel] = useState<Panel>('output');

  // Playground analysis (cached per exact code so re-analyzing the same code costs nothing)
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisFor, setAnalysisFor] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [aErr, setAErr] = useState('');
  const [aErrCode, setAErrCode] = useState('');
  const analysisCache = useRef(new Map<string, Analysis>());

  // Step-by-step trace (cached per code + input)
  const [trace, setTrace] = useState<Trace | null>(null);
  const [traceFor, setTraceFor] = useState('');
  const [tracing, setTracing] = useState(false);
  const [tErr, setTErr] = useState('');
  const [tErrCode, setTErrCode] = useState('');
  const [tStep, setTStep] = useState(0);
  const traceCache = useRef(new Map<string, Trace>());
  const traceKey = `${ws.editorKey}\u0000${ws.code}\u0000${stdin}`;

  // Question solver
  const [qText, setQText] = useState('');
  const [entry, setEntry] = useState<Entry | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [busy, setBusy] = useState<'solve' | 'related' | null>(null);
  const [err, setErr] = useState('');
  const [errCode, setErrCode] = useState('');
  const [practice, setPractice] = useState<PracticeProblem | null>(null);
  const [printJob, setPrintJob] = useState<{ p: PracticeProblem; withSolution: boolean } | null>(null);
  const [mockResult, setMockResult] = useState<MockResult | null>(null);
  // Built-in problems report every graded submit: daily challenge log, mock interview log, and topic results for weak topics.
  const onPracticeFinish = (p: PracticeProblem, r: { passed: number; total: number; seconds: number; hints: number; peeked: boolean; code: string; timedOut: boolean }) => {
    const id = (p.key ?? '').replace(/^builtin:/, '');
    if (!id) return;
    const at = new Date().toISOString();
    recordTopicAttempt({ at, topics: p.concepts, passed: r.passed, total: r.total, source: p.source ?? 'topic', lang: qlang, id });
    if (p.source === 'daily') recordDaily(todayKey(), { id, lang: qlang, solved: r.passed === r.total, seconds: r.seconds, at });
    if (p.source === 'mock') {
      recordMock({ at, id, title: p.title, difficulty: p.difficulty, lang: qlang, minutes: p.timeLimitMin ?? 0, passed: r.passed, total: r.total, seconds: r.seconds, hints: r.hints, peeked: r.peeked, timedOut: r.timedOut });
      setMockResult({ ...r, problem: p });
    }
  };
  const startPractice = (p: PracticeProblem) => { setMockResult(null); setPractice(p); setView('practice'); };

  const [publicMode, setPublicMode] = useState(false);
  const [persistent, setPersistent] = useState(true);
  const [, setKeyTick] = useState(0); // re-render after the key changes in Settings
  const [reading, setReading] = useState(false);
  const [photo, setPhoto] = useState('');
  const [autoSolve, setAutoSolve] = useState(true);
  const refreshHistory = async () => setHistory(await listHistory());
  useEffect(() => { void refreshHistory(); void getHealth().then((h) => { setPublicMode(h.publicMode); setPersistent(h.persistent); }); }, [qlang]);
  // Each language has its own questions and notebook: start fresh when the language changes.
  const firstLang = useRef(true);
  useEffect(() => {
    if (firstLang.current) { firstLang.current = false; return; }
    setEntry(null); setQText(''); setErr(''); setErrCode(''); setPractice(null); setPhoto(''); setPgQ(null);
    setView((v) => (v === 'practice' ? 'solver' : v));
  }, [qlang]);

  // Called after every run in every editor. The code lets progress ignore the empty template and see which skills the program uses.
  const runStatus = (status: string, runCode?: string) => {
    if (status === 'ok') record({ type: 'run_ok', lang: qlang, code: runCode });
    else if (['compile_error', 'runtime_error', 'timeout'].includes(status)) record({ type: 'run_fail', lang: qlang });
  };

  const run = async () => {
    if (running) return;
    setPanel('output');
    const files = ws.runFiles();
    if (!files && !code.trim()) return setResult({ status: 'error', message: 'The editor is empty - write some Java first.' });
    checkpoint('run');
    if (files && ws.dirty.length) void ws.saveAll();
    const r = files ? await exec('java', '', stdin, files) : await exec('java', code, stdin);
    setResult(r); runStatus(r.status, files ? files.files.map((f) => f.content).join('\n') : code);
  };

  const analyze = async () => {
    if (analyzing) return;
    setPanel('analysis'); setAErr(''); setAErrCode('');
    if (!jcode.trim()) { setAErr('The editor is empty - write some Java first.'); return; }
    const cached = analysisCache.current.get(jcode);
    if (cached) { setAnalysis(cached); setAnalysisFor(jcode); return; }
    setAnalyzing(true);
    const r = await analyzeCode(jcode);
    setAnalyzing(false);
    if (!r.ok) { setAErr(r.message); setAErrCode(r.code ?? ''); return; }
    analysisCache.current.set(jcode, r.analysis);
    setAnalysis(r.analysis); setAnalysisFor(jcode);
    record({ type: 'analyze', concepts: r.analysis.concepts, lang: qlang });
  };

  const visualize = async () => {
    if (tracing) return;
    setPanel('trace'); setTErr(''); setTErrCode('');
    if (!jcode.trim()) { setTErr('The editor is empty - write some Java first.'); return; }
    const cached = traceCache.current.get(traceKey);
    if (cached) { setTrace(cached); setTraceFor(traceKey); setTStep(0); return; }
    setTracing(true);
    const r = await traceCode(jcode, stdin);
    setTracing(false);
    if (!r.ok) { setTErr(r.message); setTErrCode(r.code ?? ''); return; }
    traceCache.current.set(traceKey, r.trace);
    setTrace(r.trace); setTraceFor(traceKey); setTStep(0);
  };

  // kind 'solve' = solution only, 'related' = similar questions only. One AI request each (or free from history).
  const ask = async (kind: 'solve' | 'related', text: string, force = false, thenPractice = false) => {
    if (busy) return;
    setQText(text); setView('solver'); setBusy(kind); setErr(''); setErrCode('');
    const r = kind === 'solve' ? await solveQuestion(text, force) : await findSimilar(text, force);
    setBusy(null);
    if (!r.ok) { setErr(r.message); setErrCode(r.code ?? ''); return; }
    setEntry(r.entry); void refreshHistory();
    if (!r.cached) record({ type: 'question', lang: qlang });
    if (thenPractice && r.entry.solution) { setPractice(entryToPractice(r.entry, qlang)); setView('practice'); }
  };

  // Photo of a question: read it into text (one AI request), then optionally get the solution straight away.
  const readImage = async (file: File) => {
    if (reading || busy) return;
    setView('solver'); setErr(''); setErrCode(''); setReading(true);
    let dataUrl = '';
    try { dataUrl = await prepareImage(file); } catch (e) { setReading(false); setErr(e instanceof Error ? e.message : 'Could not open that image.'); return; }
    setPhoto(dataUrl);
    const r = await readQuestionImage(dataUrl);
    setReading(false);
    if (!r.ok) { setErr(r.message); setErrCode(r.code ?? ''); return; }
    setEntry(null); setQText(r.question);
    if (autoSolve) void ask('solve', r.question);
  };

  const openEntry = async (id: string) => {
    const e = await getEntry(id);
    if (!e) { void refreshHistory(); return; }
    setEntry(e); setQText(e.question); setErr(''); setErrCode(''); setView('solver');
  };
  const removeEntry = async (id: string) => {
    if (!window.confirm('Delete this question from your history?')) return;
    await deleteEntry(id);
    if (entry?.id === id) setEntry(null);
    void refreshHistory();
  };
  const newQuestion = () => { setEntry(null); setQText(''); setErr(''); setErrCode(''); setPhoto(''); };
  const practiceSkill = (prompt: string) => { setEntry(null); setQText(prompt); setErr(''); setErrCode(''); setView('solver'); };

  const print = (p: PracticeProblem, withSolution: boolean) => {
    setPrintJob({ p, withSolution });
    setTimeout(() => window.print(), 150);
  };

  // Notes <-> questions. From a question or notebook page: open its note, or start one that is linked to it. Returns an error message on failure.
  const openNotesFor = async (link: NoteLink, seedBody: string): Promise<string | null> => {
    const existing = await listLinkedNotes(link.kind, link.id);
    let noteId = existing[0]?.id; // the list is newest first
    if (!noteId) {
      const r = await createMyNote({ title: link.title.slice(0, 120) || 'Untitled note', body: seedBody, code: starterFor(qlang), stdin: '', tags: [], pinned: false, link });
      if (!r.ok) return r.message;
      noteId = r.note.id;
    }
    setNotesTarget({ id: noteId, n: ++targetSeq.current }); setView('notes');
    return null;
  };
  // From a note: go to the question or notebook page it is linked to. Returns an error message if that entry is gone.
  const openLinked = async (link: NoteLink): Promise<string | null> => {
    if (link.kind === 'question') {
      const e = await getEntry(link.id);
      if (!e) return 'That question is no longer in your history.';
      setEntry(e); setQText(e.question); setErr(''); setErrCode(''); setView('solver');
      return null;
    }
    if (!(await getNotebookNote(link.id))) return 'That page is no longer in your notebook.';
    setNbTarget({ id: link.id, n: ++targetSeq.current }); setView('notebook');
    return null;
  };

  // Put code (and input) into the Playground of the current language and show it.
  const loadPlayground = (c: string, i = '') => {
    if (qlang === 'java') { setCode(c); setStdin(i); setResult(null); setPanel('output'); }
    else { // the other playgrounds read their code and input from storage when they open
      try { localStorage.setItem(qlang === 'js' ? 'algocoach-js-code' : `algocoach-code-${qlang}`, c); localStorage.setItem(`algocoach-stdin-${qlang}`, i); } catch { /* storage unavailable */ }
      live.current = { code: c, stdin: i };
      setPgNonce((n) => n + 1);
    }
    if (lang === 'web') setLang('java');
    setView('playground');
  };
  // Notebook question -> Playground, with the question shown above the editor.
  const openInPlayground = (q: PgQuestion, c: string, i: string) => { setPgQ(q); loadPlayground(c, i); };
  const savePgToNotebook = async (): Promise<string | null> => {
    if (!pgQ) return null;
    const cur = qlang === 'java' ? { code, stdin } : live.current;
    if (!cur.code.trim()) return 'The editor is empty.';
    const r = await updateNote(pgQ.noteId, pgQ.question, cur.code, cur.stdin);
    if (!r.ok) return r.message.includes('ot found') ? 'That page is no longer in your notebook.' : r.message;
    setNbTarget({ id: pgQ.noteId, n: ++targetSeq.current }); // the notebook shows the saved code
    return null;
  };
  // A translation opens in the Playground of its language.
  const openTranslated = (to: QLang, c: string, i: string) => {
    setPgQ(null);
    if (to === 'java') { setCode(c); setStdin(i); setResult(null); setPanel('output'); }
    else {
      try { localStorage.setItem(to === 'js' ? 'algocoach-js-code' : `algocoach-code-${to}`, c); localStorage.setItem(`algocoach-stdin-${to}`, i); } catch { /* storage unavailable */ }
      live.current = { code: c, stdin: i };
      setPgNonce((n) => n + 1);
    }
    setLang(to); setView('playground');
  };
  const openNote = (id: string) => { setNotesTarget({ id, n: ++targetSeq.current }); setView('notes'); };
  const onLive = (c: string, i: string) => { live.current = { code: c, stdin: i }; };

  const tab = (v: View, label: string) => <button className={`tab ${view === v ? 'on' : ''}`} onClick={() => { if (v === 'notes') setNotesTarget(undefined); setView(v); }}>{label}</button>;
  const ptab = (v: Panel, label: string) => <button className={`tab ${panel === v ? 'on' : ''}`} onClick={() => setPanel(v)}>{label}</button>;
  const highlightLine = view === 'playground' && panel === 'trace' && trace && traceFor === traceKey ? trace.steps[Math.min(tStep, trace.steps.length - 1)]?.line ?? null : null;

  return (<LangContext.Provider value={qlang}>
    <div className="app">
      <header>
        <div className="brand"><span className="logo-wrap"><Logo /><span className="logo">ByteRush</span></span><span className="tag">Learn. Code. Debug. Level Up.</span></div>
        <nav>{tab('playground', 'Playground')}{tab('solver', 'Questions')}{tab('notebook', 'Notebook')}{tab('notes', 'Notes')}{practice && tab('practice', 'Practice')}{tab('learn', 'Learn')}{tab('progress', 'Progress')}{tab('settings', 'Settings')}</nav>
        <div className="right">
          {focusOn && <FocusTimer onToast={toast} />}
          <ProgressChip streak={streak} streakState={streakState} level={level} dayXp={dayXp} quests={quests} onClick={() => setView('progress')} />
          <button className="iconbtn" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setShowKeys(true)}>⌨️</button>
          <button className="iconbtn" aria-label="Toggle light and dark mode" title="Toggle theme" onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}>{resolved === 'dark' ? '☀️' : '🌙'}</button>
          <LanguageMenu value={lang} onChange={(l) => { setLang(l); setView('playground'); }} />
        </div>
      </header>
      <UpdateBanner />
      {publicMode && !getKey() && view !== 'settings' && (
        <div className="keybar">👋 Add your own free Gemini key to unlock the AI features. Running Java works without it.
          <button className="primary" onClick={() => setView('settings')}>Add my key</button></div>
      )}

      {publicMode && !persistent && ['solver', 'notebook', 'practice'].includes(view) && (
        <div className="keybar">ℹ️ Heads up: questions saved on this site live on a temporary server disk and may be cleared when the site restarts. Download anything you want to keep.</div>
      )}
      {lang === 'web' && ['solver', 'notebook', 'practice'].includes(view) && (
        <div className="keybar">ℹ️ Questions, Notebook and Practice need a programming language. Choose Java, Python, C, C++ or JavaScript from the menu.
          <button onClick={() => setLang('java')}>Switch to Java</button></div>
      )}
      {view === 'playground' && pgQ && lang !== 'web' && <PlaygroundQuestion key={pgQ.noteId} q={pgQ} onSave={savePgToNotebook}
        onBack={() => { setNbTarget({ id: pgQ.noteId, n: ++targetSeq.current }); setView('notebook'); }} onClose={() => setPgQ(null)} />}
      {view === 'playground' && lang === 'web' && <WebPlayground theme={resolved} />}
      {view === 'playground' && lang === 'js' && <JsPlayground key={`js-${pgNonce}`} theme={resolved} onRunStatus={runStatus} onLive={onLive} onOpenTranslated={openTranslated} onOpenSettings={() => setView('settings')} />}
      {view === 'playground' && (lang === 'python' || lang === 'c' || lang === 'cpp') && <CodePlayground key={`${lang}-${pgNonce}`} lang={lang} theme={resolved} onRunStatus={runStatus} onLive={onLive} onOpenTranslated={openTranslated} onOpenSettings={() => setView('settings')} />}
      {view === 'playground' && lang === 'java' && (
        <main>
          <WorkspaceEditor ws={ws} lang="java" theme={resolved} playgroundCode={code}
            editorProps={{ highlightLine, onRun: run, errors: result?.status === 'compile_error' ? ws.errorsFor(result.errors) : [], aiMarkers: jAiMarks, onEditor: jEd.onEditor, ...(canDebug ? jdbgEd.editorProps : {}) }} />
          <section className="side">
            <div className="actions split">
              <div className="act-main">
                <RunButton running={running} onRun={run} onStop={stopRunning} label={ws.project ? '▶ Run project' : '▶ Run'} />
                <button onClick={analyze} disabled={analyzing} title="One AI request">{analyzing ? 'Analyzing…' : '✨ Analyze'}</button>
                <button onClick={visualize} disabled={tracing} title="One AI request">{tracing ? 'Tracing…' : '👣 Visualize'}</button>
              </div>
              <div className="act-tools">
                <ToolButton icon="{ }" label="Format" onClick={() => { checkpoint('format'); ws.setCode(formatCode(jcode, 'java')); }} title="Tidy indentation and spacing (Shift+Alt+F)" />
                <TranslateButton lang="java" code={jcode} stdin={stdin} onOpen={openTranslated} onOpenSettings={() => setView('settings')} />
                <ToolButton icon="🕘" label="History" onClick={() => setShowHistory(true)} title="Checkpoints of this file: compare and restore" />
                <span className="act-sep" aria-hidden="true" />
                <ToolButton icon="⌫" label="Clear output" onClick={() => setResult(null)} disabled={!result} />
                {!ws.project && <ToolButton icon="↺" label="Clear" onClick={() => { checkpoint('restore'); setCode(STARTER); setResult(null); }} title="Go back to the starting template (Undo or 🕘 History brings your code back)" />}
                <SuggestToggle />
              </div>
            </div>
            <div className="ptabs">{ptab('input', stdin.trim() ? 'Input •' : 'Input')}{ptab('output', 'Output')}{ptab('analysis', 'Analysis')}{ptab('trace', 'Trace')}{canDebug && ptab('debug', jdbg.active ? 'Debug •' : 'Debug')}{ptab('ai', '✨ AI')}</div>
            {panel === 'ai' && <AiPanel lang="java" code={jcode} file={ws.project ? ws.active : 'Main.java'} files={ws.runFiles()?.files} stdin={stdin} theme={resolved} monacoLang={ws.monacoLang}
              getSelection={jEd.getSelection} onApply={(c) => { checkpoint('ai'); ws.setCode(c); }} onNewFile={ws.project ? (n, c) => ws.createFile(n, c) : undefined}
              onReveal={jEd.reveal} onMarkers={setJAiMarks} onOpenSettings={() => setView('settings')}
              runInputs={(inputs) => { const f = ws.runFiles(); return runCases('java', f ? '' : jcode, inputs, f ?? {}); }} />}
            {panel === 'debug' && <DebugPanel dbg={jdbg} lang="java" program={jdbgEd.program} stdin={stdin} onOpenLocation={jdbgEd.openLocation} onReveal={jEd.reveal} />}
            {panel === 'input' && <InputPanel value={stdin} onChange={setStdin} onRun={run} />}
            {panel === 'output' && <OutputPanel result={result} running={running} dayXp={dayXp}
              extra={result ? <ErrorCoach key={`${result.status}|${result.stderr}|${jcode.length}`} code={jcode} result={result} theme={resolved} onReveal={jEd.reveal} onApply={(c) => { checkpoint('ai'); ws.setCode(c); }} /> : null} />}
            {panel === 'analysis' && <AnalysisPanel analysis={analysis} loading={analyzing} error={aErr} errorCode={aErrCode} stale={Boolean(analysis) && analysisFor !== jcode}
              onAnalyze={analyze} onOpenSettings={() => setView('settings')} />}
            {panel === 'trace' && <TracePanel trace={trace} code={jcode} loading={tracing} error={tErr} errorCode={tErrCode} stale={Boolean(trace) && traceFor !== traceKey}
              step={tStep} onStep={setTStep} onGenerate={visualize} onOpenSettings={() => setView('settings')} />}
          </section>
          {showHistory && <CodeHistory storeKey={ws.editorKey} code={jcode} language={ws.monacoLang} theme={resolved} title={ws.project ? `${ws.project.name}/${ws.active}` : 'Java playground'}
            onRestore={(c) => ws.setCode(c)} onClose={() => setShowHistory(false)} />}
        </main>
      )}
      {view === 'solver' && (
        <QuestionSolver text={qText} onText={setQText} entry={entry} history={history} busy={busy} error={err} errorCode={errCode}
          onOpenSettings={() => setView('settings')}
          onSolve={(force, t) => void ask('solve', t ?? qText, force)}
          onSimilar={(force, t) => void ask('related', t ?? qText, force)}
          onSolveRelated={(st) => void ask('solve', st)}
          onPractice={() => { if (entry) { setPractice(entryToPractice(entry, qlang)); setView('practice'); } }}
          onPracticeRelated={(r) => { setPractice(relatedToPractice(r, qlang)); setView('practice'); }}
          onPrint={(w) => { if (entry) print(entryToPractice(entry, qlang), w); }}
          onOpenPlayground={(c, i) => { setPgQ(null); loadPlayground(c, i ?? ''); }}
          onOpenEntry={(id) => void openEntry(id)} onDeleteEntry={(id) => void removeEntry(id)} onNew={newQuestion}
          onOpenNotes={openNotesFor}
          onImage={(f) => void readImage(f)} reading={reading} photo={photo} onClearPhoto={() => setPhoto('')} autoSolve={autoSolve} onAutoSolve={setAutoSolve} />
      )}
      {/* Kept mounted (just hidden) so an unsaved notebook page survives switching tabs */}
      <div style={{ display: view === 'notebook' ? 'contents' : 'none' }}>
        <NotebookPage key={qlang} lang={qlang} theme={resolved} onOpenSettings={() => setView('settings')} onRunStatus={runStatus} active={view === 'notebook'} target={nbTarget} onOpenNotes={openNotesFor} onOpenNote={openNote} onOpenInPlayground={openInPlayground}
          onAnalyzed={(concepts) => record({ type: 'analyze', concepts, lang: qlang })} onPractice={(p) => { setPractice(p); setView('practice'); }} />
      </div>
      {view === 'notes' && <NotesPage key={qlang} lang={qlang} theme={resolved} onRunStatus={runStatus} target={notesTarget} onOpenLink={openLinked} />}
      {view === 'practice' && practice && (
        <PracticeView key={qlang + practice.title + (practice.solution ? '1' : '0') + (practice.testCount ?? 0)} lang={qlang} theme={resolved} problem={practice}
          onRunStatus={runStatus} onSolved={(key, concepts) => record({ type: 'solve', key, concepts, lang: qlang })} onScore={(score) => record({ type: 'score', score })}
          onOpenProgress={() => setView('progress')}
          onPrint={(w) => print(practice, w)} onGetSolution={(st) => void ask('solve', st, false, true)} onBack={() => setView(practice.source ? 'progress' : 'solver')}
          onFinish={practice.localTests ? (r) => onPracticeFinish(practice, r) : undefined}
          extraPanel={practice.source === 'mock' && mockResult ? <MockFeedback result={mockResult} lang={qlang} onOpenSettings={() => setView('settings')} /> : null} />
      )}
      {view === 'learn' && <LearnPage lang={qlang} onPractice={startPractice} onLearn={(algo) => record({ type: 'learn', key: algo, lang: qlang })} />}
      {view === 'progress' && <ProgressPage progress={progress} today={today} level={level} streak={streak} streakState={streakState} dayXp={dayXp} quests={quests} onPracticeSkill={practiceSkill} onStart={() => setView('solver')} onReset={reset}
        onPractice={startPractice} onOpenNotebook={(id) => { setNbTarget({ id, n: ++targetSeq.current }); setView('notebook'); }} />}
      {view === 'settings' && <SettingsPage theme={theme} onTheme={setTheme} onChanged={() => setKeyTick((t) => t + 1)} onShowShortcuts={() => setShowKeys(true)} />}
    </div>
    <Toasts toasts={[...toasts, ...myToasts]} />
    {showKeys && <ShortcutsPanel onClose={() => setShowKeys(false)} />}
    <Watermark />
    <PrintSheet problem={printJob?.p ?? null} withSolution={printJob?.withSolution ?? false} />
  </LangContext.Provider>);
}
