// Развитие SLOTLY для Алматы. Типы ниже — точки расширения данных: когда появятся реальные источники
// (акимат, метрополитен, организаторы мероприятий), парковки получают теги, а интерфейс — фильтры.

/** Теги парковки для будущих сценариев. 'ev' уже работает (фильтр «Зарядка EV»). */
export type LotTag = 'ev' | 'park_and_ride' | 'metro' | 'event_zone';

export interface MetroLink { station: string; walkMin: number }
export interface EventMode { venueId: string; startsAt: number; expectedCars: number }

export const ROADMAP: { id: string; emoji: string; title: string; text: string; status: 'ready' | 'soon' }[] = [
  { id: 'ev', emoji: '⚡', title: 'Фильтр зарядных станций', text: 'Парковки с зарядкой для электромобилей и EV-места на схеме.', status: 'ready' },
  { id: 'lang', emoji: '🗣', title: 'Русский и казахский', text: 'Переключатель языка в профиле.', status: 'ready' },
  { id: 'events', emoji: '🎟', title: 'Режим крупных мероприятий', text: 'Распределение потока машин после концертов и матчей — сейчас симуляция на главном экране.', status: 'ready' },
  { id: 'pr', emoji: '🚇', title: 'Park & Ride', text: 'Перехватывающие парковки на въездах в город с пересадкой на метро и BRT.', status: 'soon' },
  { id: 'metro', emoji: 'Ⓜ', title: 'Парковки у станций метро', text: 'Сколько идти до станции и когда там есть места.', status: 'soon' },
  { id: 'districts', emoji: '🗺', title: 'Прогноз загруженности районов', text: 'Карта района на час вперёд по данным всех парковок.', status: 'soon' },
  { id: 'analytics', emoji: '📊', title: 'Аналитика парковочного пространства', text: 'Отчёты для операторов и города: заполненность, оборот, конфликты.', status: 'soon' },
];
