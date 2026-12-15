export const DATA_SCHEMA_VERSION = 1 as const;
export const BACKUP_FORMAT = "daily-record-backup" as const;

export type RecordMode = "subcategories" | "quantity" | "duration";
export type DurationInputUnit = "minutes" | "hours";

export interface Subcategory {
  id: string;
  name: string;
  color: string;
}

interface SectionBase {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubcategorySection extends SectionBase {
  mode: "subcategories";
  subcategories: Subcategory[];
}

export interface QuantitySection extends SectionBase {
  mode: "quantity";
  quantityUnit: string;
}

export interface DurationSection extends SectionBase {
  mode: "duration";
  durationUnit: DurationInputUnit;
}

export type Section = SubcategorySection | QuantitySection | DurationSection;

export interface SubcategoryValue {
  kind: "subcategories";
  subcategoryIds: string[];
}

export interface QuantityValue {
  kind: "quantity";
  value: number;
  unit: string;
}

export interface DurationValue {
  kind: "duration";
  totalMinutes: number;
}

export type RecordValue = SubcategoryValue | QuantityValue | DurationValue;

export interface DailyEntry {
  key: string;
  date: string;
  sectionId: string;
  value: RecordValue;
}

export interface AppData {
  schemaVersion: typeof DATA_SCHEMA_VERSION;
  sections: Section[];
  entries: DailyEntry[];
}

export interface BackupEnvelope {
  format: typeof BACKUP_FORMAT;
  version: typeof DATA_SCHEMA_VERSION;
  exportedAt: string;
  exportedOn: string;
  data: {
    sections: Section[];
    entries: DailyEntry[];
  };
}

export const emptyData = (): AppData => ({
  schemaVersion: DATA_SCHEMA_VERSION,
  sections: [],
  entries: [],
});

export const makeEntryKey = (date: string, sectionId: string): string =>
  `${date}|${sectionId}`;

export const cloneData = (data: AppData): AppData =>
  JSON.parse(JSON.stringify(data)) as AppData;

export const modeLabel = (mode: RecordMode): string => {
  switch (mode) {
    case "subcategories":
      return "亚类记录";
    case "quantity":
      return "数量记录";
    case "duration":
      return "时长记录";
  }
};
