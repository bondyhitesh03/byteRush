import { useSmartSuggest } from '../utils/smartSuggest';

// "💡 Suggestions on / off" — turns smart suggestions on or off in every code editor. Remembered in this browser.
export default function SuggestToggle() {
  const [on, setOn] = useSmartSuggest();
  return (
    <button className={`suggest-toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={() => setOn(!on)}
      title={on ? 'Smart suggestions are on: snippets (sout, fori, scanner…), library functions and members pop up as you type. Click to turn them off.' : 'Smart suggestions are off: nothing pops up while you type. Click to turn them on.'}>
      <span className="suggest-dot" aria-hidden="true" /><span className="tl">Suggestions</span>
    </button>
  );
}
