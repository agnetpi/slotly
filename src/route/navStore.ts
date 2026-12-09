// Поездка по маршруту («Начать маршрут»): какой маршрут ведём, где вы, сколько осталось, приехали ли.
import { create } from 'zustand';
import type { Route } from './route';
import { lineOf, progress, type Line, type LL, type Progress } from './nav';

interface NavState {
  active: boolean;
  /** Демо-поездка: геопозиции нет, движение по маршруту симулируется (и подписано на экране). */
  sim: boolean;
  lotId: string | null;
  lotName: string;
  route: Route | null;
  line: Line | null;
  pos: LL | null;
  prog: Progress | null;
  /** Карта следует за машиной, пока пользователь не сдвинул её рукой. */
  follow: boolean;
  rerouting: boolean;
  reroutes: number;
  arrived: boolean;
  offCount: number;
  start: (a: { route: Route; lotId: string; lotName: string; sim: boolean }) => void;
  stop: () => void;
  setPos: (pos: LL, accuracy?: number) => void;
  replaceRoute: (r: Route) => void;
  setFollow: (v: boolean) => void;
  setRerouting: (v: boolean) => void;
}

export const useNav = create<NavState>()((set, get) => ({
  active: false, sim: false, lotId: null, lotName: '', route: null, line: null, pos: null, prog: null,
  follow: true, rerouting: false, reroutes: 0, arrived: false, offCount: 0,
  start: ({ route, lotId, lotName, sim }) => {
    const line = lineOf(route);
    const pos = line.pts[0] ?? null;
    set({ active: true, sim, lotId, lotName, route, line, pos, prog: pos ? progress(route, line, pos) : null,
      follow: true, rerouting: false, reroutes: 0, arrived: false, offCount: 0 });
  },
  stop: () => set({ active: false, sim: false, route: null, line: null, pos: null, prog: null, arrived: false, rerouting: false }),
  setPos: (pos, accuracy = 0) => {
    const { route, line, arrived, offCount } = get();
    if (!route || !line) return;
    const prog = progress(route, line, pos, accuracy);
    set({ pos, prog, arrived: arrived || prog.arrived, offCount: prog.offRoute ? offCount + 1 : 0 });
  },
  replaceRoute: (r) => {
    const line = lineOf(r);
    const { pos, reroutes } = get();
    set({ route: r, line, prog: pos ? progress(r, line, pos) : null, offCount: 0, rerouting: false, reroutes: reroutes + 1 });
  },
  setFollow: (follow) => set({ follow }),
  setRerouting: (rerouting) => set({ rerouting }),
}));
