import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import type { Lot } from '../data/places';
import { MIN } from '../engine/time';
import type { Interval, OccSource } from './core';
import { lotSpaceStates, spacesOf, type SpaceView } from './spaces';
import { backendMode, serverSpaces } from './backend';

/** Состояние мест на интервал: в демо — считается на устройстве, с сервером — запрашивается у него. */
export function useSpaceStates(lot: Lot, at: Interval): { states: Map<string, SpaceView>; loading: boolean; error: string | null } {
  const now = useStore((s) => s.sim.now);
  const occ = useStore((s) => s.sim.occ[lot.id] ?? 0);
  const histMin = useStore((s) => s.sim.histMin);
  const bookings = useStore((s) => s.bookings);
  const occEvents = useStore((s) => s.occEvents);
  const minuteNow = Math.floor(now / MIN);
  const demo = useMemo(
    () => lotSpaceStates({ lot, at, now: minuteNow * MIN, occCount: occ, simUpdatedAt: histMin * MIN, bookings, occEvents }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lot, at.start, at.end, minuteNow, occ, histMin, bookings, occEvents],
  );
  const [remote, setRemote] = useState<{ states: Map<string, SpaceView> | null; loading: boolean; error: string | null }>({ states: null, loading: backendMode === 'server', error: null });
  useEffect(() => {
    if (backendMode !== 'server') return;
    let live = true;
    setRemote((r) => ({ ...r, loading: true, error: null }));
    const byId = new Map(spacesOf(lot).map((s) => [s.id, s]));
    serverSpaces(lot.id, at.start, at.end).then((list) => {
      if (!live) return;
      const m = new Map<string, SpaceView>();
      for (const x of list) {
        const space = byId.get(x.id);
        if (!space) continue;
        m.set(x.id, { space, state: x.state, source: (x.source ?? 'operator') as OccSource, updatedAt: x.updatedAt ?? 0, mine: x.mine, foreign: false, claimId: undefined });
      }
      setRemote({ states: m, loading: false, error: null });
    }, (e: Error) => { if (live) setRemote({ states: null, loading: false, error: e.message }); });
    return () => { live = false; };
  }, [lot, at.start, at.end, bookings]);
  if (backendMode === 'server') return { states: remote.states ?? new Map(), loading: remote.loading, error: remote.error };
  return { states: demo, loading: false, error: null };
}
