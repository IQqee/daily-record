export interface CalendarDay {
  date: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  weekday: number;
}

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export const pad2 = (value: number): string => String(value).padStart(2, "0");

export const localDateKey = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

export const parseDateKey = (key: string): Date | null => {
  const match = DATE_KEY_PATTERN.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
};

export const isValidDateKey = (key: unknown): key is string =>
  typeof key === "string" && parseDateKey(key) !== null;

export const daysInMonth = (year: number, month: number): number =>
  new Date(year, month + 1, 0, 12).getDate();

export const moveMonth = (
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } => {
  const date = new Date(year, month + delta, 1, 12);
  return { year: date.getFullYear(), month: date.getMonth() };
};

export const calendarWeeks = (
  year: number,
  month: number,
  today = new Date(),
): CalendarDay[][] => {
  const first = new Date(year, month, 1, 12);
  const mondayOffset = (first.getDay() + 6) % 7;
  const totalCells = Math.ceil((mondayOffset + daysInMonth(year, month)) / 7) * 7;
  const todayKey = localDateKey(today);
  const days: CalendarDay[] = [];

  for (let index = 0; index < totalCells; index += 1) {
    const date = new Date(year, month, 1 - mondayOffset + index, 12);
    const dateKey = localDateKey(date);
    days.push({
      date: dateKey,
      day: date.getDate(),
      inCurrentMonth: date.getMonth() === month && date.getFullYear() === year,
      isToday: dateKey === todayKey,
      weekday: (date.getDay() + 6) % 7,
    });
  }

  const weeks: CalendarDay[][] = [];
  for (let index = 0; index < days.length; index += 7) {
    weeks.push(days.slice(index, index + 7));
  }
  return weeks;
};

export const formatDateHeading = (dateKey: string): string => {
  const date = parseDateKey(dateKey);
  if (!date) return dateKey;
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return `${date.getMonth() + 1}月${date.getDate()}日 · ${weekdays[date.getDay()]}`;
};

export const formatLongDate = (dateKey: string): string => {
  const date = parseDateKey(dateKey);
  if (!date) return dateKey;
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
};
