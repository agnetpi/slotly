// Языки SLOTLY: русский и казахский. Переведены навигация, главный экран, бронь мест, «Мои брони»,
// конфликт, уведомления и профиль. Остальные экраны пока на русском — словарь расширяется ключами ниже.
// Казахские строки стоит вычитать носителю языка перед релизом.
import { useStore } from './store';

export type Lang = 'ru' | 'kk';
export const LANGS: { id: Lang; label: string; short: string }[] = [
  { id: 'ru', label: 'Русский', short: 'RU' },
  { id: 'kk', label: 'Қазақша', short: 'KZ' },
];

const ru = {
  'app.tagline': 'Твоё место. Твоё время.',
  'app.full': 'SLOTLY — Smart Parking Almaty',
  'tab.map': 'Карта', 'tab.saved': 'Избранное', 'tab.trips': 'Мои брони', 'tab.profile': 'Профиль',
  'home.hello': 'Куда едем?',
  'home.orAsk': 'Выберите место ниже или', 'home.askPin': 'напишите Пину своими словами',
  'home.lead': 'Выберите место, забронируйте конкретный слот и приезжайте ко времени.',
  'home.try': 'Попробовать за 1 нажатие',
  'home.tryHint': 'Пин подберёт парковку у Dostyk Plaza → схема мест → бронь',
  'home.smart': 'Smart Booking',
  'home.smartHint': 'Конкретное место, дата и время, защита от двойной брони',

  'state.free': 'Свободно', 'state.booked': 'Забронировано', 'state.occupied': 'Занято', 'state.conflict': 'Конфликт', 'state.mine': 'Ваше',

  'book.title': 'Бронирование места',
  'book.step.space': 'Место', 'book.step.time': 'Время', 'book.step.confirm': 'Оплата',
  'book.pickForMe': 'Выбрать за меня',
  'book.zone': 'Зона',
  'book.entrance': 'Въезд',
  'book.lane': 'проезд',
  'book.next': 'Дальше', 'book.back': 'Назад',
  'book.date': 'Дата', 'book.arrival': 'Время прибытия', 'book.duration': 'Продолжительность',
  'book.today': 'Сегодня', 'book.tomorrow': 'Завтра',
  'book.cost': 'Стоимость',
  'book.space': 'Место',
  'book.unavailable': 'Это место занято на выбранное время — выберите другое.',
  'book.chooseOther': 'Выбрать другое место',
  'book.confirm': 'Подтвердить бронь',
  'book.checking': 'Проверяем, что место свободно…',
  'book.done': 'Место за вами',
  'book.number': 'Номер брони',
  'book.toMine': 'Мои брони', 'book.ok': 'Готово',
  'book.payKaspi': 'Kaspi', 'book.payKaspiHint': 'сразу · демо', 'book.payOnsite': 'На месте', 'book.payOnsiteHint': 'при въезде',
  'book.taken': 'Это место только что забронировали. Деньги не списаны — выберите другое место.',

  'trips.title': 'Мои брони',
  'trips.active': 'Активные', 'trips.history': 'История',
  'trips.empty': 'Активных броней нет. Откройте парковку на карте и выберите место — бронь появится здесь.',
  'trips.address': 'Адрес', 'trips.arrival': 'Прибытие', 'trips.duration': 'Продолжительность', 'trips.cost': 'Стоимость', 'trips.status': 'Статус',
  'trips.cancel': 'Отменить', 'trips.occupied': 'Место занято', 'trips.arrived': 'Я на месте', 'trips.finish': 'Завершить', 'trips.resolve': 'Решить конфликт',
  'status.upcoming': 'Подтверждена', 'status.parking': 'Идёт стоянка', 'status.conflict': 'Конфликт', 'status.cancelled': 'Отменена',
  'status.completed': 'Завершена', 'status.moved': 'Перенесена',

  'conflict.title': 'Место занято другим автомобилем',
  'conflict.lead': 'Мы зафиксировали конфликт по вашей брони. Выберите, что сделать:',
  'conflict.alts': 'Свободные места рядом',
  'conflict.move': 'Перенести сюда',
  'conflict.operator': 'Связаться с оператором',
  'conflict.refund': 'Запросить возврат',
  'conflict.none': 'Свободных мест рядом на это время нет.',

  'profile.title': 'Профиль',
  'profile.lang': 'Язык',
  'profile.notifs': 'Уведомления',
  'profile.readAll': 'Прочитать все',
  'profile.noNotifs': 'Уведомлений пока нет.',
  'profile.data': 'Источники данных',
  'profile.next': 'Скоро в SLOTLY',
};

type Key = keyof typeof ru;

const kk: Record<Key, string> = {
  'app.tagline': 'Сенің орның. Сенің уақытың.',
  'app.full': 'SLOTLY — Smart Parking Almaty',
  'tab.map': 'Карта', 'tab.saved': 'Таңдаулы', 'tab.trips': 'Броньдарым', 'tab.profile': 'Профиль',
  'home.hello': 'Қайда барамыз?',
  'home.orAsk': 'Төменнен орын таңдаңыз немесе', 'home.askPin': 'Пинге өз сөзіңізбен жазыңыз',
  'home.lead': 'Орынды таңдап, нақты слотты броньдаңыз да, уақытында келіңіз.',
  'home.try': 'Бір басумен көру',
  'home.tryHint': 'Пин Dostyk Plaza маңынан тұрақ табады → орындар сызбасы → бронь',
  'home.smart': 'Smart Booking',
  'home.smartHint': 'Нақты орын, күні мен уақыты, қос броньнан қорғау',

  'state.free': 'Бос', 'state.booked': 'Броньдалған', 'state.occupied': 'Бос емес', 'state.conflict': 'Қайшылық', 'state.mine': 'Сіздікі',

  'book.title': 'Орынды броньдау',
  'book.step.space': 'Орын', 'book.step.time': 'Уақыт', 'book.step.confirm': 'Төлем',
  'book.pickForMe': 'Мен үшін таңдау',
  'book.zone': 'Аймақ',
  'book.entrance': 'Кіреберіс',
  'book.lane': 'өтетін жол',
  'book.next': 'Әрі қарай', 'book.back': 'Артқа',
  'book.date': 'Күні', 'book.arrival': 'Келу уақыты', 'book.duration': 'Ұзақтығы',
  'book.today': 'Бүгін', 'book.tomorrow': 'Ертең',
  'book.cost': 'Құны',
  'book.space': 'Орын',
  'book.unavailable': 'Бұл орын таңдалған уақытқа бос емес — басқасын таңдаңыз.',
  'book.chooseOther': 'Басқа орын таңдау',
  'book.confirm': 'Броньды растау',
  'book.checking': 'Орынның бос екенін тексерудеміз…',
  'book.done': 'Орын сіздікі',
  'book.number': 'Бронь нөмірі',
  'book.toMine': 'Броньдарым', 'book.ok': 'Дайын',
  'book.payKaspi': 'Kaspi', 'book.payKaspiHint': 'бірден · демо', 'book.payOnsite': 'Орнында', 'book.payOnsiteHint': 'кірген кезде',
  'book.taken': 'Бұл орынды жаңа ғана броньдап қойды. Ақша алынған жоқ — басқа орын таңдаңыз.',

  'trips.title': 'Броньдарым',
  'trips.active': 'Белсенді', 'trips.history': 'Тарих',
  'trips.empty': 'Белсенді бронь жоқ. Картадан тұрақты ашып, орын таңдаңыз — бронь осында шығады.',
  'trips.address': 'Мекенжай', 'trips.arrival': 'Келу', 'trips.duration': 'Ұзақтығы', 'trips.cost': 'Құны', 'trips.status': 'Мәртебесі',
  'trips.cancel': 'Бас тарту', 'trips.occupied': 'Орын бос емес', 'trips.arrived': 'Мен келдім', 'trips.finish': 'Аяқтау', 'trips.resolve': 'Қайшылықты шешу',
  'status.upcoming': 'Расталды', 'status.parking': 'Тұрақта', 'status.conflict': 'Қайшылық', 'status.cancelled': 'Бас тартылды',
  'status.completed': 'Аяқталды', 'status.moved': 'Ауыстырылды',

  'conflict.title': 'Орынды басқа көлік алып қойды',
  'conflict.lead': 'Броньыңыз бойынша қайшылық тіркелді. Не істейміз:',
  'conflict.alts': 'Жақын маңдағы бос орындар',
  'conflict.move': 'Осында ауыстыру',
  'conflict.operator': 'Операторға хабарласу',
  'conflict.refund': 'Ақшаны қайтаруды сұрау',
  'conflict.none': 'Бұл уақытқа жақын маңда бос орын жоқ.',

  'profile.title': 'Профиль',
  'profile.lang': 'Тіл',
  'profile.notifs': 'Хабарламалар',
  'profile.readAll': 'Барлығын оқу',
  'profile.noNotifs': 'Әзірге хабарлама жоқ.',
  'profile.data': 'Дерек көздері',
  'profile.next': 'SLOTLY-де жақында',
};

const DICT: Record<Lang, Record<Key, string>> = { ru, kk };

export function translate(lang: Lang, key: Key): string {
  return DICT[lang]?.[key] ?? ru[key] ?? key;
}

export function useT() {
  const lang = useStore((s) => s.lang) ?? 'ru';
  return (key: Key) => translate(lang, key);
}
