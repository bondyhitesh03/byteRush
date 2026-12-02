import { useEffect, useState } from 'react';
import { getHealth } from '../services/api';

type Health = Awaited<ReturnType<typeof getHealth>>;
let cached: Promise<Health> | null = null;
// Public mode or the desktop app? Asked once per page load. Features that touch the computer (projects, terminal, Git,
// debugger) exist only on your own computer.
export function useHealth(): Health & { loaded: boolean } {
  const [h, setH] = useState<Health & { loaded: boolean }>({ publicMode: false, persistent: true, canQuit: false, loaded: false });
  useEffect(() => { if (!cached) cached = getHealth(); let live = true; void cached.then((x) => { if (live) setH({ ...x, loaded: true }); }); return () => { live = false; }; }, []);
  return h;
}
