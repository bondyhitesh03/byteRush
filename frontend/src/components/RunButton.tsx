// ▶ Run, which turns into ■ Stop while the program runs. Same button, same place: Stop ends a stuck program at once.
export default function RunButton({ running, onRun, onStop, primary = true, label = '▶ Run' }: { running: boolean; onRun: () => void; onStop: () => void; primary?: boolean; label?: string }) {
  return running
    ? <button className={`${primary ? 'primary ' : ''}stopbtn`} onClick={onStop} title="Stop the program now">■ Stop</button>
    : <button className={primary ? 'primary' : ''} onClick={onRun} title="Run (Ctrl/⌘ + Enter)">{label}</button>;
}
