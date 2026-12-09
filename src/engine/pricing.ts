import type { Lot, Tariff } from '../data/places';
import { priceBlocks } from '../slotly/core';

export interface Price { total: number; lines: string[]; freeAll: boolean }

export const tenge = (n: number) => (n === 0 ? 'бесплатно' : `${n.toLocaleString('ru-RU').replace(/,/g, ' ')} ₸`);

export function tariffLabel(t: Tariff): string {
  if (t.perHour === 0) return 'Бесплатно';
  let s = `${t.perHour} ₸/ч`;
  if (t.freeMin) s += `, первые ${t.freeMin} мин бесплатно`;
  if (t.paidFrom != null) s += `, платно ${t.paidFrom}:00–${t.paidTo}:00`;
  if (t.dailyMax) s += `, не больше ${t.dailyMax} ₸/сутки`;
  return s;
}

/** Стоимость стоянки с startMs длительностью durationMin. Сам расчёт — в общем ядре SLOTLY (тот же код на сервере). */
export function priceFor(lot: Lot, startMs: number, durationMin: number): Price {
  const t = lot.tariff;
  if (t.perHour === 0) return { total: 0, lines: ['Парковка бесплатная'], freeAll: true };
  const { total, paidBlocks, freeBlocks, freeMin, capped } = priceBlocks(t, startMs, durationMin);
  const lines: string[] = [];
  if (freeMin) lines.push(`Первые ${Math.min(freeMin, durationMin)} мин — бесплатно`);
  if (paidBlocks) lines.push(`${paidBlocks} × 30 мин по ${t.perHour / 2} ₸`);
  if (freeBlocks) lines.push(`${freeBlocks * 30} мин вне платных часов — бесплатно`);
  if (capped) lines.push(`Ограничено суточным максимумом ${t.dailyMax} ₸`);
  return { total, lines, freeAll: total === 0 };
}
