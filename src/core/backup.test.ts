import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BackupValidationError,
  backupFilename,
  buildBackup,
  parseBackup,
  serializeBackup,
} from "./backup";
import { PALETTE } from "./colors";
import {
  addSection,
  setDurationRecord,
  setQuantityRecord,
  setSubcategoryRecord,
} from "./domain";
import { type AppData, emptyData } from "./model";

const ids = (...values: string[]) => {
  let index = 0;
  return () => values[index++] ?? `fallback-${index}`;
};

const fixedNow = new Date("2026-12-15T04:00:00.000Z");

const makeCompleteData = (): AppData => {
  const nextId = ids("skin", "basic", "mask", "water", "reading");
  let data = emptyData();
  data = addSection(
    data,
    {
      name: "护肤",
      color: PALETTE[3].value,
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
    { name: "饮水", color: PALETTE[4].value, mode: "quantity", quantityUnit: "杯" },
    nextId,
    fixedNow,
  );
  data = addSection(
    data,
    {
      name: "阅读",
      color: PALETTE[3].value,
      mode: "duration",
      durationUnit: "minutes",
    },
    nextId,
    fixedNow,
  );
  data = setSubcategoryRecord(data, "2026-12-14", "skin", ["basic", "mask"]);
  data = setQuantityRecord(data, "2026-12-14", "water", 8);
  data = setQuantityRecord(data, "2026-12-15", "water", 1500, "ml");
  data = setDurationRecord(data, "2026-12-14", "reading", 45);
  data = setDurationRecord(data, "2026-12-15", "reading", 80);
  return data;
};

describe("JSON 备份格式", () => {
  it("包含版本、本地导出日期和完整数据，并能无损还原", () => {
    const data = makeCompleteData();
    const envelope = buildBackup(data, fixedNow);
    assert.equal(envelope.format, "daily-record-backup");
    assert.equal(envelope.version, 1);
    assert.equal(envelope.exportedOn, "2026-12-15");
    assert.equal(envelope.exportedAt, "2026-12-15T04:00:00.000Z");
    assert.equal(backupFilename(fixedNow), "日常记录备份-2026-12-15.json");
    assert.deepEqual(parseBackup(serializeBackup(data, fixedNow)), data);
  });

  it("对错误 JSON、错误格式、未来版本和不兼容内容给出明确中文错误", () => {
    const envelope = buildBackup(makeCompleteData(), fixedNow);
    const wrongRecord = structuredClone(envelope);
    const durationEntry = wrongRecord.data.entries.find(
      (entry) => entry.sectionId === "reading",
    );
    if (durationEntry) {
      durationEntry.value = {
        kind: "subcategories",
        subcategoryIds: ["basic"],
      };
    }
    const cases = [
      ["{broken", /有效的 JSON/],
      [JSON.stringify({ hello: "world" }), /不是“日常记录”/],
      [JSON.stringify({ ...envelope, version: 99 }), /更新版本/],
      [JSON.stringify({ ...envelope, version: 0 }), /不兼容/],
      [JSON.stringify(wrongRecord), /不兼容/],
    ];
    for (const [text, expected] of cases) {
      assert.throws(
        () => parseBackup(text),
        (error) => error instanceof BackupValidationError && expected.test(error.message),
      );
    }
  });

  it("拒绝重复记录、无效闰年日期和不存在的颜色", () => {
    const envelope = buildBackup(makeCompleteData(), fixedNow);
    const duplicate = structuredClone(envelope);
    duplicate.data.entries.push(structuredClone(duplicate.data.entries[0]));
    assert.throws(() => parseBackup(JSON.stringify(duplicate)), /重复记录/);

    const badDate = structuredClone(envelope);
    badDate.data.entries[0].date = "2023-02-29";
    badDate.data.entries[0].key = `2023-02-29|${badDate.data.entries[0].sectionId}`;
    assert.throws(() => parseBackup(JSON.stringify(badDate)), /无效日期/);

    const badColor = structuredClone(envelope);
    badColor.data.sections[0].color = "neon-red";
    assert.throws(() => parseBackup(JSON.stringify(badColor)), /颜色/);
  });

  it("空数据也可以导出并恢复为空数据", () => {
    const empty = emptyData();
    assert.deepEqual(parseBackup(serializeBackup(empty, fixedNow)), empty);
  });

  it("旧颜色 ID 备份会映射到新标准色，记录数量不变", () => {
    const envelope = buildBackup(makeCompleteData(), fixedNow);
    envelope.data.sections[0].color = "sage";
    if (envelope.data.sections[0].mode === "subcategories") {
      envelope.data.sections[0].subcategories[0].color = "clay";
      envelope.data.sections[0].subcategories[1].color = "wisteria";
    }
    envelope.data.sections[1].color = "mist";
    envelope.data.sections[2].color = "celadon";
    const imported = parseBackup(JSON.stringify(envelope));
    assert.equal(imported.sections[0].color, "#66D83B");
    assert.equal(imported.sections[1].color, "#1CADF5");
    assert.equal(imported.sections[2].color, "#66D83B");
    if (imported.sections[0].mode === "subcategories") {
      assert.equal(imported.sections[0].subcategories[0].color, "#FB2A68");
      assert.equal(imported.sections[0].subcategories[1].color, "#CD73E3");
    }
    assert.equal(imported.entries.length, envelope.data.entries.length);
  });

  it("自定义颜色可以随备份完整往返", () => {
    const data = makeCompleteData();
    data.sections[0].color = "#12ABEF";
    if (data.sections[0].mode === "subcategories") {
      data.sections[0].subcategories[0].color = "#12ABEF";
      data.sections[0].subcategories[1].color = "#7B61FF";
    }
    const restored = parseBackup(serializeBackup(data, fixedNow));
    assert.equal(restored.sections[0].color, "#12ABEF");
    if (restored.sections[0].mode === "subcategories") {
      assert.deepEqual(
        restored.sections[0].subcategories.map((item) => item.color),
        ["#12ABEF", "#7B61FF"],
      );
    }
    assert.deepEqual(restored.entries, data.entries);
  });
});
