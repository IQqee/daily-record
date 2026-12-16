import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PALETTE } from "./colors";
import {
  addSection,
  clearRecord,
  deleteSection,
  formatDurationValue,
  getEntry,
  reorderSections,
  setDurationRecord,
  setQuantityRecord,
  setSubcategoryRecord,
  updateSection,
} from "./domain";
import { emptyData } from "./model";

const ids = (...values: string[]) => {
  let index = 0;
  return () => values[index++] ?? `id-${index}`;
};

const fixedNow = new Date("2026-12-15T04:00:00.000Z");

const build = () => {
  const nextId = ids("skin", "basic-care", "mask", "water", "reading");
  let data = emptyData();
  data = addSection(
    data,
    {
      name: "护肤",
      color: PALETTE[0].value,
      mode: "subcategories",
      subcategories: [
        { name: "基础护肤", color: PALETTE[1].value },
        { name: "面膜", color: PALETTE[3].value },
      ],
    },
    nextId,
    fixedNow,
  );
  data = addSection(
    data,
    {
      name: "饮水",
      color: PALETTE[3].value,
      mode: "quantity",
      quantityUnit: "杯",
    },
    nextId,
    fixedNow,
  );
  data = addSection(
    data,
    {
      name: "阅读",
      color: PALETTE[5].value,
      mode: "duration",
      durationUnit: "minutes",
    },
    nextId,
    fixedNow,
  );
  return data;
};

describe("板块与亚类管理", () => {
  it("可以新增、改名、换色和删除板块，并在删除时清除相关记录", () => {
    let data = build();
    assert.deepEqual(
      data.sections.map((section) => section.name),
      ["护肤", "饮水", "阅读"],
    );
    const water = data.sections[1];
    data = setQuantityRecord(data, "2026-12-15", water.id, 8, "杯");
    data = updateSection(
      data,
      water.id,
      {
        name: "喝水",
        color: PALETTE[6].value,
        mode: "quantity",
        quantityUnit: "杯",
        updatedAt: "2026-12-16T00:00:00.000Z",
      },
      fixedNow,
    );
    assert.equal(data.sections[1].name, "喝水");
    assert.equal(data.sections[1].color, PALETTE[6].value);
    assert.equal(data.entries.length, 1);

    data = deleteSection(data, water.id);
    assert.equal(data.sections.some((section) => section.id === water.id), false);
    assert.equal(data.entries.length, 0);
  });

  it("可以新增、改名、换色和删除亚类，删除亚类只移除对应历史选择", () => {
    let data = build();
    data = setSubcategoryRecord(data, "2026-12-15", "skin", [
      "basic-care",
      "mask",
    ]);
    const skin = data.sections[0];
    if (skin.mode !== "subcategories") throw new Error("fixture mode");
    const updated = skin.subcategories.map((item) =>
      item.id === "basic-care"
        ? { ...item, name: "日常护理", color: PALETTE[0].value }
        : item,
    );
    data = updateSection(
      data,
      "skin",
      {
        name: skin.name,
        color: skin.color,
        mode: "subcategories",
        subcategories: [updated[0]],
        updatedAt: "2026-12-16T00:00:00.000Z",
      },
      fixedNow,
    );
    assert.deepEqual(data.sections[0], {
      ...skin,
      updatedAt: fixedNow.toISOString(),
      subcategories: [
        { id: "basic-care", name: "日常护理", color: PALETTE[0].value },
      ],
    });
    assert.deepEqual(data.entries[0].value, {
      kind: "subcategories",
      subcategoryIds: ["basic-care"],
    });
  });

  it("修改记录方式会清除该板块旧记录，但不影响其他板块", () => {
    let data = build();
    data = setQuantityRecord(data, "2026-12-15", "water", 8);
    data = setDurationRecord(data, "2026-12-15", "reading", 45);
    data = updateSection(
      data,
      "water",
      {
        name: "饮水",
        color: PALETTE[3].value,
        mode: "duration",
        durationUnit: "hours",
        updatedAt: "2026-12-16T00:00:00.000Z",
      },
      fixedNow,
    );
    assert.deepEqual(
      data.entries.map((entry) => entry.sectionId),
      ["reading"],
    );
  });

  it("拒绝空名称、空的亚类列表和重复板块名称", () => {
    const data = build();
    assert.throws(() => deleteSection(data, "missing"), /找不到/);
    assert.throws(
      () =>
        addSection(
          data,
          {
            name: "护肤",
            color: PALETTE[0].value,
            mode: "duration",
            durationUnit: "minutes",
          },
          ids("x"),
        ),
      /同名/,
    );
    assert.throws(
      () =>
        addSection(
          data,
          {
            name: "空",
            color: PALETTE[0].value,
            mode: "subcategories",
            subcategories: [],
          },
          ids("x"),
        ),
      /至少/,
    );
    assert.throws(
      () =>
        updateSection(data, "reading", {
          name: "   ",
          color: PALETTE[5].value,
          mode: "duration",
          durationUnit: "minutes",
          updatedAt: fixedNow.toISOString(),
        }),
      /不能为空/,
    );
  });

  it("新建板块与亚类时保存自定义 #RRGGBB 颜色", () => {
    let data = emptyData();
    data = addSection(
      data,
      {
        name: "自定义",
        color: "#12abef",
        mode: "subcategories",
        subcategories: [{ name: "子项", color: "#7b61ff" }],
      },
      ids("custom-section", "custom-sub"),
      fixedNow,
    );
    assert.equal(data.sections[0].color, "#12ABEF");
    if (data.sections[0].mode !== "subcategories") throw new Error("fixture mode");
    assert.equal(data.sections[0].subcategories[0].color, "#7B61FF");
  });

  it("修改自定义板块色或亚类色时互不影响且保留历史记录", () => {
    let data = build();
    data = setSubcategoryRecord(data, "2026-12-15", "skin", [
      "basic-care",
      "mask",
    ]);
    const waterColor = data.sections[1].color;
    const readingColor = data.sections[2].color;
    data = updateSection(
      data,
      "skin",
      {
        name: "护肤",
        color: "#12ABEF",
        mode: "subcategories",
        subcategories: [
          { id: "basic-care", name: "基础护肤", color: "#7B61FF" },
          { id: "mask", name: "面膜", color: "#1CADF5" },
        ],
        updatedAt: fixedNow.toISOString(),
      },
      fixedNow,
    );
    assert.equal(data.sections[0].color, "#12ABEF");
    if (data.sections[0].mode !== "subcategories") throw new Error("fixture mode");
    assert.deepEqual(
      data.sections[0].subcategories.map((item) => item.color),
      ["#7B61FF", "#1CADF5"],
    );
    assert.equal(data.sections[1].color, waterColor);
    assert.equal(data.sections[2].color, readingColor);
    assert.equal(data.entries.length, 1);

    data = updateSection(
      data,
      "water",
      {
        name: "饮水",
        color: "#00A6A6",
        mode: "quantity",
        quantityUnit: "杯",
        updatedAt: fixedNow.toISOString(),
      },
      fixedNow,
    );
    assert.equal(data.sections[0].color, "#12ABEF");
    assert.equal(data.sections[1].color, "#00A6A6");
    assert.equal(data.sections[2].color, readingColor);
  });
});

describe("三种记录方式", () => {
  it("亚类板块可在同一天选择多个亚类并修改选择", () => {
    let data = build();
    data = setSubcategoryRecord(data, "2026-12-15", "skin", ["mask"]);
    assert.deepEqual(getEntry(data, "2026-12-15", "skin")?.value, {
      kind: "subcategories",
      subcategoryIds: ["mask"],
    });
    data = setSubcategoryRecord(data, "2026-12-15", "skin", [
      "basic-care",
      "mask",
    ]);
    assert.deepEqual(getEntry(data, "2026-12-15", "skin")?.value, {
      kind: "subcategories",
      subcategoryIds: ["basic-care", "mask"],
    });
    data = setSubcategoryRecord(data, "2026-12-15", "skin", []);
    assert.equal(getEntry(data, "2026-12-15", "skin"), undefined);
  });

  it("数量记录可新增和修改，也可使用当天不同的单位", () => {
    let data = build();
    data = setQuantityRecord(data, "2026-12-15", "water", 8);
    assert.deepEqual(getEntry(data, "2026-12-15", "water")?.value, {
      kind: "quantity",
      value: 8,
      unit: "杯",
    });
    data = setQuantityRecord(data, "2026-12-15", "water", 1500, "ml");
    assert.deepEqual(getEntry(data, "2026-12-15", "water")?.value, {
      kind: "quantity",
      value: 1500,
      unit: "ml",
    });
  });

  it("时长记录可新增和修改，并按主要单位生成紧凑文字", () => {
    let data = build();
    data = setDurationRecord(data, "2026-12-15", "reading", 45);
    const section = data.sections[2];
    const first = getEntry(data, "2026-12-15", "reading");
    if (!first || first.value.kind !== "duration" || section.mode !== "duration") {
      throw new Error("duration fixture");
    }
    assert.equal(formatDurationValue(first.value, section), "45分");
    data = setDurationRecord(data, "2026-12-15", "reading", 80);
    const minutesEntry = getEntry(data, "2026-12-15", "reading");
    if (!minutesEntry || minutesEntry.value.kind !== "duration") {
      throw new Error("duration fixture");
    }
    assert.equal(formatDurationValue(minutesEntry.value, section), "80分");

    data = updateSection(
      data,
      "reading",
      {
        name: "阅读",
        color: section.color,
        mode: "duration",
        durationUnit: "hours",
        updatedAt: fixedNow.toISOString(),
      },
      fixedNow,
    );
    const updatedSection = data.sections[2];
    const hoursEntry = getEntry(data, "2026-12-15", "reading");
    if (
      !hoursEntry ||
      hoursEntry.value.kind !== "duration" ||
      updatedSection.mode !== "duration"
    ) {
      throw new Error("duration fixture");
    }
    assert.equal(
      formatDurationValue(hoursEntry.value, updatedSection),
      "1时20分",
    );
  });

  it("同一天可同时记录多个不同板块", () => {
    let data = build();
    data = setSubcategoryRecord(data, "2026-12-15", "skin", [
      "basic-care",
      "mask",
    ]);
    data = setQuantityRecord(data, "2026-12-15", "water", 8);
    data = setDurationRecord(data, "2026-12-15", "reading", 80);
    assert.equal(data.entries.length, 3);
    assert.deepEqual(
      data.entries.map((entry) => entry.date),
      ["2026-12-15", "2026-12-15", "2026-12-15"],
    );
    assert.equal(clearRecord(data, "2026-12-15", "water").entries.length, 2);
  });

  it("只调整一级板块顺序，保留记录和板块属性", () => {
    let data = build();
    data = setQuantityRecord(data, "2026-12-15", "water", 8);
    const before = structuredClone(data);
    const reordered = reorderSections(data, ["reading", "skin", "water"]);
    assert.deepEqual(reordered.sections.map((section) => section.id), [
      "reading",
      "skin",
      "water",
    ]);
    assert.deepEqual(reordered.entries, before.entries);
    assert.deepEqual(reordered.sections[0], before.sections[2]);
    assert.deepEqual(reordered.sections[1].subcategories, before.sections[0].subcategories);
    assert.throws(() => reorderSections(data, ["reading", "reading", "water"]), /顺序无效/);
  });
});
