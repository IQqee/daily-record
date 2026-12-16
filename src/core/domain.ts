import { nextPaletteColor, normalizeColor } from "./colors";
import { isValidDateKey } from "./date";
import {
  type AppData,
  type DailyEntry,
  type DurationInputUnit,
  type DurationSection,
  type DurationValue,
  type QuantitySection,
  type QuantityValue,
  type RecordMode,
  type RecordValue,
  type Section,
  type Subcategory,
  type SubcategorySection,
  type SubcategoryValue,
  cloneData,
  makeEntryKey,
} from "./model";

export interface IdFactory {
  (): string;
}

export interface NewSectionInput {
  name: string;
  color: string;
  mode: "subcategories";
  subcategories: Array<Pick<Subcategory, "name" | "color">>;
}

export interface NewQuantitySectionInput {
  name: string;
  color: string;
  mode: "quantity";
  quantityUnit: string;
}

export interface NewDurationSectionInput {
  name: string;
  color: string;
  mode: "duration";
  durationUnit: DurationInputUnit;
}

export type CreateSectionInput =
  | NewSectionInput
  | NewQuantitySectionInput
  | NewDurationSectionInput;

export type UpdateSectionInput =
  | Omit<SubcategorySection, "id" | "createdAt">
  | Omit<QuantitySection, "id" | "createdAt">
  | Omit<DurationSection, "id" | "createdAt">;

const nowIso = (now: Date): string => now.toISOString();

const requireText = (value: string, label: string, max = 40): string => {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label}不能为空`);
  if (trimmed.length > max) throw new Error(`${label}不能超过 ${max} 个字`);
  return trimmed;
};

const requireColor = (value: string): string => {
  const normalized = normalizeColor(value);
  if (!normalized) throw new Error("颜色无效");
  return normalized;
};

const requireUniqueSectionName = (
  data: AppData,
  name: string,
  exceptId?: string,
): void => {
  const normalized = name.trim().toLocaleLowerCase("zh-CN");
  if (
    data.sections.some(
      (section) =>
        section.id !== exceptId &&
        section.name.toLocaleLowerCase("zh-CN") === normalized,
    )
  ) {
    throw new Error("已经有同名板块");
  }
};

const validateSubcategories = (
  subcategories: Array<Pick<Subcategory, "name" | "color"> & { id?: string }>,
): Array<Pick<Subcategory, "name" | "color"> & { id?: string }> => {
  if (subcategories.length === 0) throw new Error("至少需要一个亚类");
  const names = new Set<string>();
  return subcategories.map((subcategory) => {
    const name = requireText(subcategory.name, "亚类名称", 30);
    const normalized = name.toLocaleLowerCase("zh-CN");
    if (names.has(normalized)) throw new Error(`亚类“${name}”重复了`);
    names.add(normalized);
    return { ...subcategory, name, color: requireColor(subcategory.color) };
  });
};

export const addSection = (
  source: AppData,
  input: CreateSectionInput,
  idFactory: IdFactory,
  now = new Date(),
): AppData => {
  const data = cloneData(source);
  const name = requireText(input.name, "板块名称");
  requireUniqueSectionName(data, name);
  const base = {
    id: idFactory(),
    name,
    color: requireColor(input.color),
    createdAt: nowIso(now),
    updatedAt: nowIso(now),
  };

  if (input.mode === "subcategories") {
    const subcategories = validateSubcategories(input.subcategories).map(
      (subcategory) => ({
        id: subcategory.id ?? idFactory(),
        name: subcategory.name,
        color: subcategory.color,
      }),
    );
    data.sections.push({ ...base, mode: "subcategories", subcategories });
  } else if (input.mode === "quantity") {
    data.sections.push({
      ...base,
      mode: "quantity",
      quantityUnit: requireText(input.quantityUnit, "单位", 20),
    });
  } else {
    data.sections.push({
      ...base,
      mode: "duration",
      durationUnit: input.durationUnit,
    });
  }
  return data;
};

const cleanEntries = (data: AppData, section: Section): void => {
  if (section.mode === "subcategories") {
    const validIds = new Set(section.subcategories.map((item) => item.id));
    data.entries = data.entries.flatMap((entry) => {
      if (entry.sectionId !== section.id) return [entry];
      if (entry.value.kind !== "subcategories") return [];
      const subcategoryIds = entry.value.subcategoryIds.filter((id) =>
        validIds.has(id),
      );
      if (subcategoryIds.length === 0) return [];
      return [{ ...entry, value: { ...entry.value, subcategoryIds } }];
    });
    return;
  }
  data.entries = data.entries.filter((entry) => entry.sectionId !== section.id);
};

export const updateSection = (
  source: AppData,
  sectionId: string,
  input: UpdateSectionInput,
  now = new Date(),
): AppData => {
  const data = cloneData(source);
  const index = data.sections.findIndex((section) => section.id === sectionId);
  if (index < 0) throw new Error("找不到这个板块");
  const existing = data.sections[index];
  const name = requireText(input.name, "板块名称");
  requireUniqueSectionName(data, name, sectionId);
  const base = {
    id: existing.id,
    name,
    color: requireColor(input.color),
    createdAt: existing.createdAt,
    updatedAt: nowIso(now),
  };

  let updated: Section;
  if (input.mode === "subcategories") {
    const subcategories = validateSubcategories(input.subcategories).map(
      (subcategory) => ({
        id: subcategory.id!,
        name: subcategory.name,
        color: subcategory.color,
      }),
    );
    updated = { ...base, mode: "subcategories", subcategories };
  } else if (input.mode === "quantity") {
    updated = {
      ...base,
      mode: "quantity",
      quantityUnit: requireText(input.quantityUnit, "单位", 20),
    };
  } else {
    updated = {
      ...base,
      mode: "duration",
      durationUnit: input.durationUnit,
    };
  }
  data.sections[index] = updated;
  if (updated.mode === "subcategories") {
    cleanEntries(data, updated);
  } else if (existing.mode !== updated.mode) {
    data.entries = data.entries.filter(
      (entry) => entry.sectionId !== updated.id,
    );
  }
  return data;
};

export const deleteSection = (source: AppData, sectionId: string): AppData => {
  const data = cloneData(source);
  if (!data.sections.some((section) => section.id === sectionId)) {
    throw new Error("找不到这个板块");
  }
  data.sections = data.sections.filter((section) => section.id !== sectionId);
  data.entries = data.entries.filter((entry) => entry.sectionId !== sectionId);
  return data;
};

export const reorderSections = (
  source: AppData,
  orderedIds: readonly string[],
): AppData => {
  if (
    orderedIds.length !== source.sections.length ||
    new Set(orderedIds).size !== orderedIds.length ||
    orderedIds.some((id) => !source.sections.some((section) => section.id === id))
  ) {
    throw new Error("板块顺序无效");
  }
  const data = cloneData(source);
  const byId = new Map(data.sections.map((section) => [section.id, section]));
  data.sections = orderedIds.map((id) => byId.get(id)!);
  return data;
};

export const getRecordCount = (data: AppData, sectionId?: string): number =>
  sectionId
    ? data.entries.filter((entry) => entry.sectionId === sectionId).length
    : data.entries.length;

export const setSubcategoryRecord = (
  source: AppData,
  date: string,
  sectionId: string,
  subcategoryIds: string[],
): AppData => {
  if (!isValidDateKey(date)) throw new Error("日期无效");
  const data = cloneData(source);
  const section = data.sections.find((item) => item.id === sectionId);
  if (!section || section.mode !== "subcategories") {
    throw new Error("这个板块不是亚类记录");
  }
  const validIds = new Set(section.subcategories.map((item) => item.id));
  const selected = [...new Set(subcategoryIds)];
  if (selected.some((id) => !validIds.has(id))) throw new Error("亚类不存在");
  if (selected.length === 0) return clearRecord(data, date, sectionId);

  upsertEntry(data, date, sectionId, {
    kind: "subcategories",
    subcategoryIds: selected,
  });
  return data;
};

export const setQuantityRecord = (
  source: AppData,
  date: string,
  sectionId: string,
  value: number,
  unit?: string,
): AppData => {
  if (!isValidDateKey(date)) throw new Error("日期无效");
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000_000_000) {
    throw new Error("请输入有效的非负数字");
  }
  const data = cloneData(source);
  const section = data.sections.find((item) => item.id === sectionId);
  if (!section || section.mode !== "quantity") {
    throw new Error("这个板块不是数量记录");
  }
  const recordUnit = requireText(unit ?? section.quantityUnit, "单位", 20);
  upsertEntry(data, date, sectionId, {
    kind: "quantity",
    value: normalizeNumber(value),
    unit: recordUnit,
  });
  return data;
};

export const setDurationRecord = (
  source: AppData,
  date: string,
  sectionId: string,
  totalMinutes: number,
): AppData => {
  if (!isValidDateKey(date)) throw new Error("日期无效");
  if (
    !Number.isInteger(totalMinutes) ||
    totalMinutes < 1 ||
    totalMinutes > 100_000_000
  ) {
    throw new Error("请输入大于 0 的整分钟数");
  }
  const data = cloneData(source);
  const section = data.sections.find((item) => item.id === sectionId);
  if (!section || section.mode !== "duration") {
    throw new Error("这个板块不是时长记录");
  }
  upsertEntry(data, date, sectionId, {
    kind: "duration",
    totalMinutes,
  });
  return data;
};

export const clearRecord = (
  source: AppData,
  date: string,
  sectionId: string,
): AppData => {
  const data = cloneData(source);
  data.entries = data.entries.filter(
    (entry) => !(entry.date === date && entry.sectionId === sectionId),
  );
  return data;
};

const upsertEntry = (
  data: AppData,
  date: string,
  sectionId: string,
  value: RecordValue,
): void => {
  const key = makeEntryKey(date, sectionId);
  const entry: DailyEntry = { key, date, sectionId, value };
  const index = data.entries.findIndex((item) => item.key === key);
  if (index >= 0) data.entries[index] = entry;
  else data.entries.push(entry);
};

const normalizeNumber = (value: number): number =>
  Math.round((value + Number.EPSILON) * 1000) / 1000;

export const getEntry = (
  data: AppData,
  date: string,
  sectionId: string,
): DailyEntry | undefined =>
  data.entries.find(
    (entry) => entry.date === date && entry.sectionId === sectionId,
  );

export const sortEntriesForDisplay = (
  entries: readonly DailyEntry[],
  sections: readonly Section[],
): DailyEntry[] => {
  const order = new Map(sections.map((section, index) => [section.id, index]));
  return [...entries].sort(
    (left, right) =>
      (order.get(left.sectionId) ?? 9999) - (order.get(right.sectionId) ?? 9999),
  );
};

export const formatQuantityValue = (value: QuantityValue): string =>
  `${String(value.value)}${value.unit}`;

export const formatDurationMinutes = (totalMinutes: number): string => {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}分`;
  if (minutes === 0) return `${hours}时`;
  return `${hours}时${minutes}分`;
};

export const formatDurationValue = (
  value: DurationValue,
  section: DurationSection,
): string => {
  if (
    section.durationUnit === "minutes" &&
    value.totalMinutes >= 60 &&
    value.totalMinutes % 60 !== 0
  ) {
    return `${value.totalMinutes}分`;
  }
  return formatDurationMinutes(value.totalMinutes);
};

export const formatEntryValue = (
  entry: DailyEntry,
  section: Section,
): string => {
  if (entry.value.kind === "quantity") return formatQuantityValue(entry.value);
  if (entry.value.kind === "duration" && section.mode === "duration") {
    return formatDurationValue(entry.value, section);
  }
  return "";
};

export const modeSummary = (section: Section): string => {
  switch (section.mode) {
    case "subcategories":
      return `${section.subcategories.length} 个亚类`;
    case "quantity":
      return `单位：${section.quantityUnit}`;
    case "duration":
      return section.durationUnit === "minutes" ? "主要单位：分钟" : "主要单位：小时";
  }
};

export const sectionSubcategories = (
  section: Section,
): Subcategory[] => {
  if (section.mode === "subcategories") return section.subcategories;
  return [];
};

export const nextSubcategoryColor = (section: SubcategorySection): string => {
  const used = section.subcategories.map((item) => item.color);
  return nextPaletteColor(used);
};

export const isDurationSection = (
  section: Section,
): section is DurationSection => section.mode === "duration";

export const isQuantitySection = (
  section: Section,
): section is QuantitySection => section.mode === "quantity";

export const isSubcategorySection = (
  section: Section,
): section is SubcategorySection => section.mode === "subcategories";

export const recordKindMatchesMode = (
  value: RecordValue,
  mode: RecordMode,
): boolean => value.kind === mode;
