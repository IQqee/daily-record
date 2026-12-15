import { normalizeColor } from "./colors";
import { isValidDateKey, localDateKey } from "./date";
import {
  BACKUP_FORMAT,
  DATA_SCHEMA_VERSION,
  type AppData,
  type BackupEnvelope,
  type DailyEntry,
  type DurationInputUnit,
  type RecordValue,
  type Section,
  type Subcategory,
  makeEntryKey,
} from "./model";

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export const MAX_BACKUP_ENTRIES = 500_000;

export class BackupValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupValidationError";
  }
}

const fail = (message: string): never => {
  throw new BackupValidationError(message);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readText = (
  value: unknown,
  label: string,
  maxLength: number,
): string => {
  if (typeof value !== "string" || !value.trim()) {
    return fail(`${label}缺失或为空`);
  }
  if (value.length > maxLength) return fail(`${label}过长`);
  return value;
};

const readId = (value: unknown, label: string): string => {
  const id = readText(value, label, 100);
  if (id.includes("|")) return fail(`${label}包含不支持的字符`);
  return id;
};

const parseSubcategories = (raw: unknown): Subcategory[] => {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    return fail("亚类列表不完整");
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  return raw.map((item, index) => {
    if (!isObject(item)) return fail(`第 ${index + 1} 个亚类格式不正确`);
    const id = readId(item.id, "亚类编号");
    const name = readText(item.name, "亚类名称", 30).trim();
    if (ids.has(id)) return fail("备份中存在重复的亚类编号");
    if (names.has(name.toLocaleLowerCase("zh-CN"))) {
      return fail("同一板块中存在重复的亚类名称");
    }
    const color = normalizeColor(item.color);
    if (!color) return fail("备份中包含无法识别的亚类颜色");
    ids.add(id);
    names.add(name.toLocaleLowerCase("zh-CN"));
    return { id, name, color };
  });
};

const parseSections = (raw: unknown): Section[] => {
  if (!Array.isArray(raw) || raw.length > 200) {
    return fail("板块列表格式不正确");
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  return raw.map((item, index) => {
    if (!isObject(item)) return fail(`第 ${index + 1} 个板块格式不正确`);
    const id = readId(item.id, "板块编号");
    const name = readText(item.name, "板块名称", 40).trim();
    const createdAt = readText(item.createdAt, "板块创建时间", 50);
    const updatedAt = readText(item.updatedAt, "板块更新时间", 50);
    if (ids.has(id)) return fail("备份中存在重复的板块编号");
    if (names.has(name.toLocaleLowerCase("zh-CN"))) {
      return fail("备份中存在同名板块");
    }
    const color = normalizeColor(item.color);
    if (!color) return fail("备份中包含无法识别的板块颜色");
    if (!Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(updatedAt))) {
      return fail("板块时间信息不完整");
    }
    ids.add(id);
    names.add(name.toLocaleLowerCase("zh-CN"));

    if (item.mode === "subcategories") {
      return {
        id,
        name,
        color,
        createdAt,
        updatedAt,
        mode: "subcategories",
        subcategories: parseSubcategories(item.subcategories),
      };
    }
    if (item.mode === "quantity") {
      return {
        id,
        name,
        color,
        createdAt,
        updatedAt,
        mode: "quantity",
        quantityUnit: readText(item.quantityUnit, "数量单位", 20).trim(),
      };
    }
    if (item.mode === "duration") {
      if (item.durationUnit !== "minutes" && item.durationUnit !== "hours") {
        return fail("时长板块的主要单位不正确");
      }
      return {
        id,
        name,
        color,
        createdAt,
        updatedAt,
        mode: "duration",
        durationUnit: item.durationUnit as DurationInputUnit,
      };
    }
    return fail(`第 ${index + 1} 个板块的记录方式不受支持`);
  });
};

const parseRecordValue = (
  raw: unknown,
  section: Section,
): RecordValue => {
  if (!isObject(raw)) return fail("每日记录内容不完整");
  if (raw.kind !== section.mode) {
    return fail("记录内容与板块的记录方式不兼容");
  }
  if (raw.kind === "subcategories" && section.mode === "subcategories") {
    if (
      !Array.isArray(raw.subcategoryIds) ||
      raw.subcategoryIds.length === 0 ||
      raw.subcategoryIds.length > section.subcategories.length
    ) {
      return fail("亚类记录内容不完整");
    }
    const validIds = new Set(section.subcategories.map((item) => item.id));
    const ids = raw.subcategoryIds.map((value) => readId(value, "亚类编号"));
    if (new Set(ids).size !== ids.length) return fail("亚类记录中存在重复选项");
    if (ids.some((id) => !validIds.has(id))) return fail("记录引用了不存在的亚类");
    return { kind: "subcategories", subcategoryIds: ids };
  }
  if (raw.kind === "quantity" && section.mode === "quantity") {
    if (
      typeof raw.value !== "number" ||
      !Number.isFinite(raw.value) ||
      raw.value < 0 ||
      raw.value > 1_000_000_000_000
    ) {
      return fail("数量记录超出有效范围");
    }
    return {
      kind: "quantity",
      value: raw.value,
      unit: readText(raw.unit, "记录单位", 20).trim(),
    };
  }
  if (raw.kind === "duration" && section.mode === "duration") {
    if (
      typeof raw.totalMinutes !== "number" ||
      !Number.isInteger(raw.totalMinutes) ||
      raw.totalMinutes < 1 ||
      raw.totalMinutes > 100_000_000
    ) {
      return fail("时长记录超出有效范围");
    }
    return { kind: "duration", totalMinutes: raw.totalMinutes };
  }
  return fail("记录内容与板块不兼容");
};

const parseEntries = (
  raw: unknown,
  sections: readonly Section[],
): DailyEntry[] => {
  if (!Array.isArray(raw) || raw.length > MAX_BACKUP_ENTRIES) {
    return fail("每日记录列表格式不正确");
  }
  const sectionMap = new Map(sections.map((section) => [section.id, section]));
  const keys = new Set<string>();
  return raw.map((item) => {
    if (!isObject(item)) return fail("每日记录格式不正确");
    const date = readText(item.date, "记录日期", 10);
    if (!isValidDateKey(date)) return fail("备份中包含无效日期");
    const sectionId = readId(item.sectionId, "记录所属板块");
    const section = sectionMap.get(sectionId);
    if (!section) return fail("记录引用了不存在的板块");
    const key = makeEntryKey(date, sectionId);
    if (item.key !== key) return fail("每日记录索引不一致");
    if (keys.has(key)) return fail("同一天同一板块存在重复记录");
    keys.add(key);
    return {
      key,
      date,
      sectionId,
      value: parseRecordValue(item.value, section),
    };
  });
};

export const parseBackup = (text: string): AppData => {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    return fail("无法读取这个文件：它不是有效的 JSON 备份。");
  }
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT) {
    return fail("这不是“日常记录”导出的备份文件。");
  }
  if (typeof raw.version !== "number" || !Number.isInteger(raw.version)) {
    return fail("备份缺少有效的格式版本。");
  }
  if (raw.version > DATA_SCHEMA_VERSION) {
    return fail("这个备份来自更新版本的应用，当前版本无法导入。");
  }
  if (raw.version !== DATA_SCHEMA_VERSION) {
    return fail("这个备份版本与当前应用不兼容。");
  }
  const exportedOn = readText(raw.exportedOn, "导出日期", 10);
  if (!isValidDateKey(exportedOn)) return fail("备份的导出日期不正确。");
  const exportedAt = readText(raw.exportedAt, "导出时间", 50);
  if (!Number.isFinite(Date.parse(exportedAt))) {
    return fail("备份的导出时间不正确。");
  }
  if (!isObject(raw.data)) return fail("备份中没有可恢复的数据。");
  const sections = parseSections(raw.data.sections);
  const entries = parseEntries(raw.data.entries, sections);
  return {
    schemaVersion: DATA_SCHEMA_VERSION,
    sections,
    entries,
  };
};

export const buildBackup = (
  data: AppData,
  now = new Date(),
): BackupEnvelope => ({
  format: BACKUP_FORMAT,
  version: DATA_SCHEMA_VERSION,
  exportedAt: now.toISOString(),
  exportedOn: localDateKey(now),
  data: {
    sections: JSON.parse(JSON.stringify(data.sections)) as Section[],
    entries: JSON.parse(JSON.stringify(data.entries)) as DailyEntry[],
  },
});

export const serializeBackup = (data: AppData, now = new Date()): string =>
  `${JSON.stringify(buildBackup(data, now), null, 2)}\n`;

export const backupFilename = (now = new Date()): string =>
  `日常记录备份-${localDateKey(now)}.json`;

export interface BackupSummary {
  sectionCount: number;
  entryCount: number;
}

export const backupSummary = (data: AppData): BackupSummary => ({
  sectionCount: data.sections.length,
  entryCount: data.entries.length,
});
