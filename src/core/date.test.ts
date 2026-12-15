import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calendarWeeks,
  daysInMonth,
  isValidDateKey,
  localDateKey,
  moveMonth,
  parseDateKey,
} from "./date";

describe("本地日期与月历", () => {
  it("使用本地年月日保存日期，不经过 UTC 转换", () => {
    const newYear = new Date(2026, 11, 31, 23, 59, 59);
    assert.equal(localDateKey(newYear), "2026-12-31");
    const newMonth = new Date(2026, 11, 31, 23, 59, 59);
    newMonth.setDate(newMonth.getDate() + 1);
    assert.equal(localDateKey(newMonth), "2027-01-01");
  });

  it("严格识别月末、闰年和无效日期", () => {
    assert.equal(isValidDateKey("2024-02-29"), true);
    assert.equal(isValidDateKey("2023-02-29"), false);
    assert.equal(isValidDateKey("2026-04-31"), false);
    assert.equal(isValidDateKey("2026-13-01"), false);
    assert.equal(parseDateKey("2026-12-15")?.getDate(), 15);
  });

  it("2024 年闰年二月有 29 天", () => {
    assert.equal(daysInMonth(2024, 1), 29);
    assert.equal(daysInMonth(2023, 1), 28);
  });

  it("跨年的月份可以前后移动", () => {
    assert.deepEqual(moveMonth(2026, 11, 1), { year: 2027, month: 0 });
    assert.deepEqual(moveMonth(2026, 0, -1), { year: 2025, month: 11 });
  });

  it("2026 年 12 月月历以周一开始，并正确归属月末和年末日期", () => {
    const weeks = calendarWeeks(2026, 11, new Date(2026, 11, 15, 12));
    assert.equal(weeks.length, 5);
    assert.equal(weeks.every((week) => week.length === 7), true);
    assert.partialDeepStrictEqual(weeks[0][0], {
      date: "2026-11-30",
      inCurrentMonth: false,
      weekday: 0,
    });
    assert.partialDeepStrictEqual(weeks.flat().find((day) => day.date === "2026-12-31"), {
      inCurrentMonth: true,
      weekday: 3,
    });
    assert.partialDeepStrictEqual(weeks[4][4], {
      date: "2027-01-01",
      inCurrentMonth: false,
    });
    assert.equal(weeks[4][6].date, "2027-01-03");
    assert.equal(
      weeks.flat().find((day) => day.date === "2026-12-15")?.isToday,
      true,
    );
  });

  it("闰年二月和月末跨月单元格归属正确", () => {
    const february = calendarWeeks(2024, 1, new Date(2024, 1, 1, 12));
    assert.equal(february.flat().filter((day) => day.inCurrentMonth).length, 29);
    assert.equal(february[0][0].date, "2024-01-29");
    assert.equal(february.flat().some((day) => day.date === "2024-02-29"), true);

    const march = calendarWeeks(2024, 2, new Date(2024, 2, 1, 12));
    assert.partialDeepStrictEqual(march[0][3], {
      date: "2024-02-29",
      inCurrentMonth: false,
    });
    assert.partialDeepStrictEqual(march[0][4], {
      date: "2024-03-01",
      inCurrentMonth: true,
    });
  });

  it("普通年份二月末进入三月的归属正确", () => {
    const march = calendarWeeks(2023, 2, new Date(2023, 2, 1, 12));
    assert.equal(march[0][0].date, "2023-02-27");
    assert.equal(march[0][1].date, "2023-02-28");
    assert.equal(march[0][2].date, "2023-03-01");
  });
});
