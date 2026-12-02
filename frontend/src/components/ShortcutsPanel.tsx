import Modal from './Modal';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC ? '⌘' : 'Ctrl';
const ALT = MAC ? '⌥' : 'Alt';
const keys = (k: string) => k.split(' + ').map((p, i) => <span key={i}>{i > 0 && <small> + </small>}<kbd>{p.replace('Mod', MOD).replace('Alt', ALT)}</kbd></span>);

const GROUPS: { title: string; items: [string, string][] }[] = [
  { title: 'Anywhere', items: [
    ['?', 'Show this list'],
    ['Alt + 1 … 6', 'Go to Playground, Questions, Notebook, Notes, Progress, Settings'],
    ['Alt + 7', 'Go to Learn (visualiser and roadmaps)'],
    ['Alt + L', 'Switch between light and dark'],
    ['Alt + T', 'Start or pause the focus timer (when it is on)'],
    ['Esc', 'Close a dialog'],
  ] },
  { title: 'Running code', items: [
    ['Mod + Enter', 'Run the code (in the editor or the Input box)'],
    ['Shift + Alt + F', 'Format the code'],
    ['Mod + S', 'Save the notebook page, note or project file'],
  ] },
  { title: 'Debugger (Debug tab)', items: [
    ['F9', 'Add or remove a breakpoint on this line'],
    ['F5', 'Start debugging / continue'],
    ['F10', 'Step over'],
    ['F11', 'Step into'],
    ['Shift + F11', 'Step out'],
    ['Shift + F5', 'Stop debugging'],
  ] },
  { title: 'In the code editor', items: [
    ['Mod + Space', 'Show suggestions'],
    ['Mod + /', 'Comment or uncomment the line'],
    ['Mod + F', 'Find'],
    [MAC ? '⌘ + ⌥ + F' : 'Ctrl + H', 'Find and replace'],
    ['Mod + D', 'Select the next match (multi-cursor)'],
    ['Alt + click', 'Add another cursor'],
    ['Tab / Esc', 'Accept / dismiss an inline AI suggestion (when on)'],
    ['Alt + ↑ / ↓', 'Move the line up or down'],
    ['Shift + Alt + ↓', 'Copy the line down'],
    ['Mod + Z', 'Undo'],
    [MAC ? '⌘ + Shift + Z' : 'Ctrl + Y', 'Redo'],
    ['F1', 'All editor commands'],
  ] },
];

export default function ShortcutsPanel({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="⌨️ Keyboard shortcuts" onClose={onClose} wide>
      <div className="kb-grid">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h4>{g.title}</h4>
            {g.items.map(([k, what]) => <div key={k} className="kb-row"><span className="kb-keys">{keys(k)}</span><span>{what}</span></div>)}
          </section>
        ))}
      </div>
    </Modal>
  );
}
