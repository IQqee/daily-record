export interface CalendarColor {
  id: "red" | "orange" | "yellow" | "green" | "blue" | "purple" | "brown";
  name: string;
  value: string;
}

export interface ColorDisplay {
  value: string;
  soft: string;
  ink: string;
}

export const PRESET_COLORS: readonly CalendarColor[] = [
  { id: "red", name: "红色", value: "#FB2A68" },
  { id: "orange", name: "橙色", value: "#FB9503" },
  { id: "yellow", name: "黄色", value: "#FACD06" },
  { id: "green", name: "绿色", value: "#66D83B" },
  { id: "blue", name: "蓝色", value: "#1CADF5" },
  { id: "purple", name: "紫色", value: "#CD73E3" },
  { id: "brown", name: "褐色", value: "#A18762" },
] as const;

/** Kept as an alias for the editor while all persisted values use raw hex. */
export const PALETTE = PRESET_COLORS;

const LEGACY_COLOR_MAP: Readonly<Record<string, string>> = {
  sage: "#66D83B",
  clay: "#FB2A68",
  wheat: "#FACD06",
  mist: "#1CADF5",
  wisteria: "#CD73E3",
  celadon: "#66D83B",
  rose: "#FB2A68",
  olive: "#66D83B",
  cocoa: "#A18762",
  slate: "#1CADF5",
};

const PRESET_VALUES = new Set(PRESET_COLORS.map((color) => color.value));
const HEX_PATTERN = /^#[0-9A-F]{6}$/;

export const normalizeColor = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const legacy = LEGACY_COLOR_MAP[trimmed.toLocaleLowerCase()];
  if (legacy) return legacy;
  const upper = trimmed.toUpperCase();
  return HEX_PATTERN.test(upper) ? upper : null;
};

export const isPaletteColor = (value: unknown): value is string =>
  normalizeColor(value) !== null;

export const canonicalColor = (value: string): string =>
  normalizeColor(value) ?? PRESET_COLORS[0].value;

export const isPresetColor = (value: string): boolean =>
  PRESET_VALUES.has(canonicalColor(value));

export const presetColorFor = (value: string): CalendarColor | undefined =>
  PRESET_COLORS.find((color) => color.value === canonicalColor(value));

const parseHex = (value: string): [number, number, number] => {
  const normalized = canonicalColor(value);
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
  ];
};

const toHex = (channels: readonly number[]): string =>
  `#${channels
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))))
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;

export const getColorDisplay = (value: string): ColorDisplay => {
  const normalized = canonicalColor(value);
  const channels = parseHex(normalized);
  return {
    value: normalized,
    soft: toHex(channels.map((channel) => 255 * 0.76 + channel * 0.24)),
    ink: toHex(channels.map((channel) => 22 * 0.72 + channel * 0.28)),
  };
};

export const getPaletteColor = (value: string): ColorDisplay => {
  const display = getColorDisplay(value);
  const preset = presetColorFor(value);
  return {
    ...display,
    value: preset?.value ?? display.value,
  };
};

export const nextPaletteColor = (used: readonly string[]): string => {
  const usedSet = new Set(used.map(canonicalColor));
  return (
    PRESET_COLORS.find((color) => !usedSet.has(color.value)) ??
    PRESET_COLORS[0]
  ).value;
};
