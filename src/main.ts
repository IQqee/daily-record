import "./styles.css";
import {
  backupFilename,
  backupSummary,
  parseBackup,
  serializeBackup,
  MAX_BACKUP_BYTES,
} from "./core/backup";
import {
  PRESET_COLORS,
  getColorDisplay,
  isPresetColor,
  nextPaletteColor,
  normalizeColor,
} from "./core/colors";
import {
  calendarWeeks,
  formatDateHeading,
  formatLongDate,
  localDateKey,
  moveMonth,
} from "./core/date";
import {
  addSection,
  clearRecord,
  deleteSection,
  formatEntryValue,
  getEntry,
  getRecordCount,
  modeSummary,
  reorderSections,
  setDurationRecord,
  setQuantityRecord,
  setSubcategoryRecord,
  sortEntriesForDisplay,
  updateSection,
  type CreateSectionInput,
  type UpdateSectionInput,
} from "./core/domain";
import {
  type AppData,
  type DurationInputUnit,
  type RecordMode,
  type Section,
  modeLabel,
} from "./core/model";
import { IndexedDbRepository } from "./core/storage";
import { RecordStore } from "./core/store";

type Page = "calendar" | "settings";

interface DraftSubcategory {
  id: string;
  name: string;
  color: string;
  isNew: boolean;
}

interface SectionDraft {
  name: string;
  color: string;
  mode: RecordMode;
  quantityUnit: string;
  durationUnit: DurationInputUnit;
  subcategories: DraftSubcategory[];
}

interface EditorState {
  sectionId: string | null;
  draft: SectionDraft;
  editingSubcategoryId: string | null;
}

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface CustomPickerState {
  action: "pick-section-color" | "pick-draft-sub-color";
  subcategoryId?: string;
  draftColor: string;
}

const appRoot = document.querySelector<HTMLDivElement>("#app");
const toastRoot = document.querySelector<HTMLDivElement>("#toast-root");
const confirmRoot = document.querySelector<HTMLDivElement>("#confirm-root");

if (!appRoot || !toastRoot || !confirmRoot) {
  throw new Error("应用容器缺失");
}

let store: RecordStore;
let page: Page = "calendar";
let selectedDate: string | null = null;
let editor: EditorState | null = null;
let customPicker: CustomPickerState | null = null;
let activeSectionId: string | null = null;
const initialDate = new Date();
const defaultMonth = {
  year: initialDate.getFullYear(),
  month: initialDate.getMonth(),
};
const visibleMonths = new Map<string, { year: number; month: number }>();
let toastTimer: number | undefined;
let focusAfterRenderKey: string | null = null;
let lastPointerRecordKey: string | null = null;

interface ReorderGesture {
  source: "settings" | "calendar";
  touchId: number;
  sectionId: string;
  item: HTMLElement;
  container: HTMLElement;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  startScroll: number;
  active: boolean;
  timer: number;
  frame: number;
}

let reorderGesture: ReorderGesture | null = null;
let suppressClickUntil = 0;

const monthForSection = (sectionId: string): { year: number; month: number } => {
  const existing = visibleMonths.get(sectionId);
  if (existing) return existing;
  const initial = { ...defaultMonth };
  visibleMonths.set(sectionId, initial);
  return initial;
};

const setMonthForSection = (
  sectionId: string,
  nextMonth: { year: number; month: number },
): void => {
  visibleMonths.set(sectionId, nextMonth);
};

const activeSection = (data: AppData): Section | null => {
  let section = data.sections.find((item) => item.id === activeSectionId) ?? null;
  if (!section) {
    section = data.sections[0] ?? null;
    activeSectionId = section?.id ?? null;
  }
  return section;
};

const escapeHtml = (value: unknown): string =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const makeId = (): string => {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
};

const colorVariables = (colorValue: string): string => {
  const color = getColorDisplay(colorValue);
  return `--accent:${color.value};--soft:${color.soft};--ink:${color.ink}`;
};

const icon = (name: "settings" | "back" | "chevron" | "close" | "edit" | "trash" | "plus"): string => {
  if (name === "settings") {
    return '<img class="icon settings-icon" src="./icons/settings-icon-transparent.png" alt="" width="21" height="21">';
  }
  const paths: Record<Exclude<typeof name, "settings">, string> = {
    back: '<path d="m15 18-6-6 6-6"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/>',
    trash:
      '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
  };
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
};

const showToast = (message: string, kind: "normal" | "error" = "normal"): void => {
  window.clearTimeout(toastTimer);
  toastRoot.innerHTML = `<div class="toast toast-${kind}" role="${
    kind === "error" ? "alert" : "status"
  }">${escapeHtml(message)}</div>`;
  toastTimer = window.setTimeout(() => {
    toastRoot.replaceChildren();
  }, kind === "error" ? 4200 : 2600);
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "操作没有完成，请再试一次";

const confirmAction = (options: ConfirmOptions): Promise<boolean> =>
  new Promise((resolve) => {
    confirmRoot.innerHTML = `
      <div class="confirm-layer">
        <div class="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message">
          <h2 id="confirm-title">${escapeHtml(options.title)}</h2>
          <p id="confirm-message">${escapeHtml(options.message)}</p>
          <div class="confirm-actions">
            <button type="button" class="button button-quiet" data-confirm-result="cancel">${escapeHtml(
              options.cancelLabel ?? "取消",
            )}</button>
            <button type="button" class="button ${
              options.danger ? "button-danger" : "button-primary"
            }" data-confirm-result="confirm">${escapeHtml(options.confirmLabel)}</button>
          </div>
        </div>
      </div>`;
    const cancel = confirmRoot.querySelector<HTMLButtonElement>(
      '[data-confirm-result="cancel"]',
    );
    cancel?.focus();
    const finish = (result: boolean) => {
      confirmRoot.replaceChildren();
      document.removeEventListener("keydown", onKeydown);
      resolve(result);
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(false);
    };
    document.addEventListener("keydown", onKeydown);
    confirmRoot
      .querySelectorAll<HTMLButtonElement>("[data-confirm-result]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          finish(button.dataset.confirmResult === "confirm");
        });
      });
  });

const renderRecordChip = (
  label: string,
  colorId: string,
  extraClass = "",
): string =>
  `<span class="record-chip ${extraClass}" style="${colorVariables(
    colorId,
  )}"><span class="chip-text">${escapeHtml(label)}</span></span>`;

const renderDayEntries = (
  data: AppData,
  date: string,
  section: Section | null,
): string => {
  if (!section) return "";
  const entries = sortEntriesForDisplay(
    data.entries.filter(
      (entry) => entry.date === date && entry.sectionId === section.id,
    ),
    [section],
  );
  if (entries.length === 0) return "";
  return entries
    .map((entry) => {
      if (
        entry.value.kind === "subcategories" &&
        section.mode === "subcategories"
      ) {
        return entry.value.subcategoryIds
          .map((subcategoryId) => {
            const subcategory = section.subcategories.find(
              (item) => item.id === subcategoryId,
            );
            return subcategory
              ? renderRecordChip(subcategory.name, subcategory.color)
              : "";
          })
          .join("");
      }
      if (entry.value.kind === "quantity") {
        return renderRecordChip(
          formatEntryValue(entry, section),
          section.color,
        );
      }
      if (entry.value.kind === "duration" && section.mode === "duration") {
        return renderRecordChip(
          formatEntryValue(entry, section),
          section.color,
        );
      }
      return "";
    })
    .join("");
};

const dateDescription = (
  data: AppData,
  date: string,
  active: Section | null,
): string => {
  if (!active) return "";
  const descriptions: string[] = [];
  for (const entry of data.entries) {
    if (entry.date !== date || entry.sectionId !== active.id) continue;
    const section = active;
    if (
      entry.value.kind === "subcategories" &&
      section.mode === "subcategories"
    ) {
      const names = entry.value.subcategoryIds
        .map((id) => section.subcategories.find((item) => item.id === id)?.name)
        .filter(Boolean);
      if (names.length) descriptions.push(`${section.name}：${names.join("、")}`);
    } else {
      descriptions.push(`${section.name} ${formatEntryValue(entry, section)}`);
    }
  }
  return descriptions.length ? `，${descriptions.join("；")}` : "";
};

const renderCalendarPage = (data: AppData, today: Date): string => {
  const section = activeSection(data);
  const cursor = monthForSection(section?.id ?? "__empty__");
  const nowCursor = { year: today.getFullYear(), month: today.getMonth() };
  const isCurrentMonth =
    cursor.year === nowCursor.year && cursor.month === nowCursor.month;
  const previous = moveMonth(cursor.year, cursor.month, -1);
  const next = moveMonth(cursor.year, cursor.month, 1);
  const weeks = calendarWeeks(cursor.year, cursor.month, today);
  const weekdayNames = ["一", "二", "三", "四", "五", "六", "日"];

  const emptyCallout =
    data.sections.length === 0
      ? `<section class="empty-callout" aria-label="开始使用">
          <p>从一个小板块开始，记下每天实际发生过的事。</p>
          <button class="text-button" type="button" data-action="first-section">${icon(
            "plus",
          )}创建第一个板块</button>
        </section>`
      : "";

  const switcher =
    data.sections.length > 0
      ? `<nav class="section-switcher" data-scroll-key="calendar-sections" aria-label="切换记录界面">
          <div class="section-tabs">
            ${data.sections
              .map(
                (item) =>
                  `<button type="button" class="section-tab ${
                    item.id === section?.id ? "is-active" : ""
                  }" data-section-id="${escapeHtml(
                    item.id,
                  )}" data-action="select-section" data-section="${escapeHtml(
                    item.id,
                  )}" aria-current="${
                    item.id === section?.id ? "page" : "false"
                  }"><span class="tab-dot" style="${colorVariables(
                    item.color,
                  )}"></span><span>${escapeHtml(item.name)}</span></button>`,
              )
              .join("")}
          </div>
        </nav>`
      : "";

  const calendar = weeks
    .map(
      (week) =>
        `<div class="calendar-week">${week
          .map((day) => {
            const label = `${formatLongDate(day.date)}${
              day.isToday ? "，今天" : ""
            }${dateDescription(data, day.date, section)}`;
            return `<button type="button" class="day-cell ${
              day.inCurrentMonth ? "" : "day-outside"
            } ${day.weekday >= 5 ? "day-weekend" : ""} ${
              day.isToday ? "day-today" : ""
            } ${
              day.date === selectedDate ? "day-selected" : ""
            }" data-action="open-day" data-date="${day.date}" aria-label="${escapeHtml(
              label,
            )}">
              <span class="day-number" ${day.isToday ? 'aria-current="date"' : ""}>${
                day.day
              }</span>
              <span class="day-records">${renderDayEntries(
                data,
                day.date,
                section,
              )}</span>
            </button>`;
          })
          .join("")}</div>`,
    )
    .join("");

  return `
    <div class="app-shell calendar-page">
      <header class="calendar-header">
        <div class="year-row"><p class="year-title">${cursor.year}年</p></div>
        <div class="calendar-toolbar">
          <button type="button" class="icon-button" data-action="open-settings" aria-label="设置">${
            icon("settings")
          }</button>
          <div class="month-navigation" aria-label="月份切换">
            <button type="button" class="month-step" data-action="previous-month" aria-label="上一月，${
              previous.month + 1
            }月"><span class="nav-arrow previous">${icon("chevron")}</span></button>
            <h1 class="month-title" aria-live="polite">${cursor.month + 1}月</h1>
            <button type="button" class="month-step" data-action="next-month" aria-label="下一月，${
              next.month + 1
            }月"><span class="nav-arrow">${icon("chevron")}</span></button>
          </div>
          <button type="button" class="today-return ${
            isCurrentMonth ? "is-current" : ""
          }" data-action="go-today" ${
            isCurrentMonth ? "disabled" : ""
          } aria-label="返回当前月份">今天</button>
        </div>
      </header>
      ${switcher}
      <main class="calendar-scroll" data-scroll-key="calendar-main">
        <div class="calendar-content">
          ${emptyCallout}
          <div class="weekdays" aria-hidden="true">${weekdayNames
            .map((name) => `<span>${name}</span>`)
            .join("")}</div>
          <div class="calendar-grid" aria-label="${escapeHtml(
            section?.name ?? "暂无板块",
          )}，${cursor.year}年${
            cursor.month + 1
          }月月历">${calendar}</div>
          <p class="calendar-footnote">轻点日期补记或修改</p>
        </div>
      </main>
    </div>`;
};

const latestUnits = (data: AppData, sectionId: string, fallback: string): string[] => {
  const units = new Set<string>([fallback]);
  data.entries.forEach((entry) => {
    if (
      entry.sectionId === sectionId &&
      entry.value.kind === "quantity" &&
      entry.value.unit
    ) {
      units.add(entry.value.unit);
    }
  });
  return [...units].slice(0, 12);
};

const renderDateControls = (
  data: AppData,
  date: string,
  section: Section | null,
): string => {
  if (!section) {
    return `<div class="sheet-empty">
      <p>还没有可以记录的板块。</p>
      <button type="button" class="button button-primary" data-action="create-from-sheet">创建板块</button>
    </div>`;
  }
  return [section]
    .map((section) => {
      const entry = getEntry(data, date, section.id);
      if (section.mode === "subcategories") {
        const selected = new Set(
          entry?.value.kind === "subcategories"
            ? entry.value.subcategoryIds
            : [],
        );
        return `<section class="record-group" aria-labelledby="label-${section.id}">
          <div class="record-group-title" id="label-${section.id}">
            <span class="color-dot" style="${colorVariables(section.color)}"></span>
            <h3>${escapeHtml(section.name)}</h3>
          </div>
          <div class="subcategory-choices">
            ${section.subcategories
              .map((subcategory) => {
                const isSelected = selected.has(subcategory.id);
                const vars = isSelected
                  ? colorVariables(subcategory.color)
                  : "";
                return `<button type="button" class="subcategory-choice ${
                  isSelected ? "is-selected" : ""
                }" ${vars ? `style="${vars}"` : ""} aria-pressed="${isSelected}" data-action="toggle-subcategory" data-date="${date}" data-section="${escapeHtml(
                  section.id,
                )}" data-subcategory="${escapeHtml(subcategory.id)}">
                  ${escapeHtml(subcategory.name)}
                </button>`;
              })
              .join("")}
          </div>
        </section>`;
      }

      if (section.mode === "quantity") {
        const quantity = entry?.value.kind === "quantity" ? entry.value : null;
        const fieldKey = `quantity-number|${date}|${section.id}`;
        const unitKey = `quantity-unit|${date}|${section.id}`;
        const listId = `units-${section.id}`;
        return `<section class="record-group" aria-labelledby="label-${section.id}">
          <div class="record-group-title" id="label-${section.id}">
            <span class="color-dot" style="${colorVariables(section.color)}"></span>
            <h3>${escapeHtml(section.name)}</h3>
            ${entry ? `<button type="button" class="clear-record" data-action="clear-entry" data-date="${date}" data-section="${escapeHtml(section.id)}">清除</button>` : ""}
          </div>
          <div class="quantity-fields">
            <label class="input-wrap input-number"><span class="sr-only">${escapeHtml(
              section.name,
            )}数量</span><input type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="${
              quantity ? escapeHtml(quantity.value) : ""
            }" data-record-quantity data-record-key="${escapeHtml(
              fieldKey,
            )}" data-date="${date}" data-section="${escapeHtml(section.id)}"></label>
            <label class="input-wrap input-unit"><span class="sr-only">单位</span><input type="text" maxlength="20" autocomplete="off" placeholder="单位" value="${escapeHtml(
              quantity?.unit ?? section.quantityUnit,
            )}" list="${escapeHtml(listId)}" data-record-unit data-record-key="${escapeHtml(
              unitKey,
            )}" data-date="${date}" data-section="${escapeHtml(section.id)}"></label>
            <datalist id="${escapeHtml(listId)}">${latestUnits(
              data,
              section.id,
              section.quantityUnit,
            )
              .map((unit) => `<option value="${escapeHtml(unit)}"></option>`)
              .join("")}</datalist>
          </div>
        </section>`;
      }

      const totalMinutes =
        entry?.value.kind === "duration" ? entry.value.totalMinutes : null;
      const hoursValue =
        totalMinutes === null ? 0 : Math.floor(totalMinutes / 60);
      const minutesValue = totalMinutes === null ? 0 : totalMinutes % 60;
      const hours = hoursValue > 0 ? String(hoursValue) : "";
      const minutes = minutesValue > 0 ? String(minutesValue) : "";
      const hoursKey = `duration-hours|${date}|${section.id}`;
      const minutesKey = `duration-minutes|${date}|${section.id}`;
      return `<section class="record-group" aria-labelledby="label-${section.id}">
        <div class="record-group-title" id="label-${section.id}">
          <span class="color-dot" style="${colorVariables(section.color)}"></span>
          <h3>${escapeHtml(section.name)}</h3>
          ${entry ? `<button type="button" class="clear-record" data-action="clear-entry" data-date="${date}" data-section="${escapeHtml(section.id)}">清除</button>` : ""}
        </div>
        <div class="duration-fields">
          <label class="input-wrap"><span class="sr-only">小时</span><input type="number" inputmode="numeric" min="0" max="999999" step="1" placeholder="0" value="${hours}" data-record-hours data-record-key="${escapeHtml(
            hoursKey,
          )}" data-date="${date}" data-section="${escapeHtml(section.id)}"><span>小时</span></label>
          <label class="input-wrap"><span class="sr-only">分钟</span><input type="number" inputmode="numeric" min="0" max="59" step="1" placeholder="0" value="${minutes}" data-record-minutes data-record-key="${escapeHtml(
            minutesKey,
          )}" data-date="${date}" data-section="${escapeHtml(section.id)}"><span>分钟</span></label>
        </div>
      </section>`;
    })
    .join("");
};

const renderDateSheet = (
  data: AppData,
  date: string,
  section: Section | null,
): string => `
    <div class="modal-layer sheet-layer">
      <button type="button" class="modal-backdrop" data-action="close-sheet" aria-label="关闭日期编辑"></button>
      <section class="bottom-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div class="sheet-handle" aria-hidden="true"></div>
        <header class="sheet-header">
          <div>
            <p class="eyebrow">${escapeHtml(date.slice(0, 4))}年</p>
            <h2 id="sheet-title">${escapeHtml(formatDateHeading(date))}</h2>
          </div>
          <button type="button" class="icon-button" data-action="close-sheet" aria-label="关闭">${icon(
            "close",
          )}</button>
        </header>
        <div class="sheet-body" data-scroll-key="sheet-body">${renderDateControls(
          data,
          date,
          section,
        )}</div>
        ${
          section
            ? '<p class="sheet-note">更改会自动保存在这台设备上</p>'
            : ""
        }
      </section>
    </div>`;

const renderSettingsPage = (data: AppData): string => {
  const sections =
    data.sections.length === 0
      ? `<section class="settings-empty">
          <div class="empty-mark" aria-hidden="true"><span></span><span></span><span></span></div>
          <h2>还没有板块</h2>
          <p>先创建一个想记录的生活板块。之后可以随时改名、换颜色或调整结构。</p>
          <button type="button" class="button button-primary" data-action="create-section">${icon(
            "plus",
          )}创建第一个板块</button>
        </section>`
      : `<div class="section-list">${data.sections
          .map((section) => {
            const count = getRecordCount(data, section.id);
            return `<article class="section-row" data-section-id="${escapeHtml(
              section.id,
            )}">
              <div class="section-main">
                <span class="color-dot color-dot-large" style="${colorVariables(
                  section.color,
                )}"></span>
                <div class="section-copy">
                  <h2>${escapeHtml(section.name)}</h2>
                  <p>${escapeHtml(modeLabel(section.mode))} · ${escapeHtml(
                    modeSummary(section),
                  )}${count ? ` · ${count} 条记录` : ""}</p>
                </div>
              </div>
              <div class="section-actions">
                <button type="button" class="small-button" data-action="edit-section" data-section="${escapeHtml(
                  section.id,
                )}">${icon("edit")}编辑</button>
                <button type="button" class="small-button small-danger" data-action="delete-section" data-section="${escapeHtml(
                  section.id,
                )}">${icon("trash")}删除</button>
              </div>
            </article>`;
          })
          .join("")}</div>
        <button type="button" class="button button-secondary add-section-button" data-action="create-section">${icon(
          "plus",
        )}新建板块</button>`;

  return `
    <div class="app-shell settings-page">
      <header class="page-header">
        <button type="button" class="icon-button" data-action="close-settings" aria-label="返回月历">${icon(
          "back",
        )}</button>
        <h1>设置</h1>
        <span class="header-balance" aria-hidden="true"></span>
      </header>
      <main class="settings-scroll" data-scroll-key="settings-main">
        <div class="settings-content">
          <section class="settings-intro" aria-labelledby="sections-title">
            <p class="eyebrow">记录内容</p>
            <h2 id="sections-title">板块</h2>
          </section>
          ${sections}
          <section class="backup-card" aria-labelledby="backup-title">
            <div>
              <h2 id="backup-title">本机数据</h2>
              <p>备份为一个 JSON 文件。导入会覆盖当前手机上的全部数据。</p>
            </div>
            <div class="backup-actions">
              <button type="button" class="button button-quiet" data-action="export-data">导出数据</button>
              <button type="button" class="button button-quiet" data-action="import-data">导入数据</button>
            </div>
          </section>
          <input id="import-file" class="visually-hidden-file" type="file" accept=".json,application/json,text/json,text/plain" tabindex="-1" aria-hidden="true">
        </div>
      </main>
    </div>`;
};

const draftFromSection = (section: Section): SectionDraft => ({
  name: section.name,
  color: section.color,
  mode: section.mode,
  quantityUnit: section.mode === "quantity" ? section.quantityUnit : "",
  durationUnit: section.mode === "duration" ? section.durationUnit : "minutes",
  subcategories:
    section.mode === "subcategories"
      ? section.subcategories.map((item) => ({ ...item, isNew: false }))
      : [],
});

const paletteMarkup = (
  selected: string,
  action: string,
  subcategoryId?: string,
): string => {
  const normalized = normalizeColor(selected) ?? PRESET_COLORS[0].value;
  const customSelected = !isPresetColor(normalized);
  const customValue = customSelected ? normalized : "#FFFFFF";
  const targetAttribute = subcategoryId
    ? `data-subcategory="${escapeHtml(subcategoryId)}"`
    : "";
  return `
    <div class="color-list" role="group" aria-label="日历颜色">
      ${PRESET_COLORS.map((color) => {
        const isSelected = normalized === color.value;
        return `<button type="button" class="color-row ${
          isSelected ? "is-selected" : ""
        }" data-action="${action}" data-color="${color.value}" ${targetAttribute} aria-pressed="${isSelected}">
          <span class="color-row-swatch" style="--swatch:${color.value}" aria-hidden="true"></span>
          <span class="color-row-name">${escapeHtml(color.name)}</span>
          <span class="color-row-check" aria-hidden="true">${
            isSelected ? "✓" : ""
          }</span>
        </button>`;
      }).join("")}
      <button type="button" class="color-row color-row-custom ${
        customSelected ? "is-selected" : ""
      }" data-action="open-custom-color" data-color-action="${action}" ${targetAttribute} aria-pressed="${customSelected}">
        <span class="color-row-swatch ${
          customSelected ? "" : "is-empty"
        }" style="--swatch:${customValue}" aria-hidden="true"></span>
        <span class="color-row-name">自定义…</span>
        <span class="color-row-check" aria-hidden="true">${
          customSelected ? "✓" : ""
        }</span>
      </button>
    </div>`;
};

const CUSTOM_GRID_COLORS = [
  "#FF3B30", "#FF9500", "#FFCC00", "#34C759", "#00C7BE", "#32ADE6",
  "#007AFF", "#5856D6", "#AF52DE", "#FF2D55", "#A2845E", "#8E8E93",
  "#FFB3BA", "#FFD6A5", "#FDFFB6", "#CAFFBF", "#9BF6FF", "#A0C4FF",
  "#BDB2FF", "#FFC6FF", "#D9ED92", "#B5E48C", "#99D98C", "#76C893",
  "#F4A261", "#E76F51", "#CDB4DB", "#BDE0FE", "#D8F3DC", "#E9C46A",
] as const;

const renderCustomPicker = (): string => {
  if (!customPicker) return "";
  const selected = normalizeColor(customPicker.draftColor) ?? CUSTOM_GRID_COLORS[0];
  return `<div class="custom-color-layer">
    <button type="button" class="custom-color-backdrop" data-action="close-custom-color" aria-label="关闭自定义颜色"></button>
    <section class="custom-color-dialog" role="dialog" aria-modal="true" aria-labelledby="custom-color-title">
      <header class="custom-color-header">
        <span class="custom-color-spacer" aria-hidden="true"></span>
        <h2 id="custom-color-title">颜色</h2>
        <button type="button" class="icon-button" data-action="close-custom-color" aria-label="关闭">${icon("close")}</button>
      </header>
      <div class="custom-color-grid" role="group" aria-label="自定义颜色">
        ${CUSTOM_GRID_COLORS.map((color) => `<button type="button" class="custom-color-swatch ${
          color === selected ? "is-selected" : ""
        }" style="--swatch:${color}" data-action="choose-custom-swatch" data-color="${color}" aria-label="${color}" aria-pressed="${color === selected}"></button>`).join("")}
      </div>
    </section>
  </div>`;
};

const renderDraftSubcategoriesContent = (draft: SectionDraft): string => {
  const rows = draft.subcategories
    .map((subcategory, index) => {
      const isEditing = editor?.editingSubcategoryId === subcategory.id;
      if (isEditing) {
        return `<div class="subcategory-edit-card" data-subcategory-id="${escapeHtml(
          subcategory.id,
        )}">
          <label class="field-label" for="sub-name-${subcategory.id}">亚类名称</label>
          <input id="sub-name-${subcategory.id}" class="text-input" type="text" maxlength="30" autocomplete="off" placeholder="例如：基础护肤" value="${escapeHtml(
            subcategory.name,
          )}" data-draft-sub-name="${escapeHtml(subcategory.id)}">
          <div class="field-block">
            <span class="field-label">日历颜色</span>
            ${paletteMarkup(subcategory.color, "pick-draft-sub-color", subcategory.id)}
          </div>
          <div class="subcategory-edit-actions">
            <button type="button" class="button button-quiet" data-action="remove-draft-subcategory" data-subcategory="${escapeHtml(
              subcategory.id,
            )}">${subcategory.isNew ? "移除" : "删除"}</button>
            <button type="button" class="button button-secondary" data-action="finish-draft-subcategory">完成</button>
          </div>
        </div>`;
      }
      return `<div class="subcategory-row" data-subcategory-id="${escapeHtml(
        subcategory.id,
      )}">
        <span class="color-dot" style="${colorVariables(subcategory.color)}"></span>
        <span class="subcategory-name ${
          subcategory.name.trim() ? "" : "is-placeholder"
        }">${escapeHtml(subcategory.name.trim() || `未命名亚类 ${index + 1}`)}</span>
        <button type="button" class="small-button" data-action="edit-draft-subcategory" data-subcategory="${escapeHtml(
          subcategory.id,
        )}">${icon("edit")}编辑</button>
        <button type="button" class="small-button small-danger" data-action="remove-draft-subcategory" data-subcategory="${escapeHtml(
          subcategory.id,
        )}" aria-label="删除${escapeHtml(
          subcategory.name || `未命名亚类 ${index + 1}`,
        )}">${icon("trash")}</button>
      </div>`;
    })
    .join("");

  return `<div class="subsection-heading">
      <h3>亚类</h3>
      <button type="button" class="small-add" data-action="add-draft-subcategory">${icon(
        "plus",
      )}添加</button>
    </div>
    <div class="subcategory-list">${rows}</div>`;
};

const renderDraftSubcategories = (draft: SectionDraft): string =>
  `<div class="draft-subcategories" data-editor-subcategories>${renderDraftSubcategoriesContent(
    draft,
  )}</div>`;

const renderEditor = (): string => {
  if (!editor) return "";
  const { draft, sectionId } = editor;
  const isCreating = sectionId === null;
  return `
    <div class="modal-layer editor-layer is-entering">
      <button type="button" class="modal-backdrop" data-action="close-editor" aria-label="关闭板块编辑"></button>
      <section class="editor-modal" role="dialog" aria-modal="true" aria-labelledby="editor-title">
        <header class="editor-header">
          <button type="button" class="icon-button" data-action="close-editor" aria-label="关闭">${icon(
            "close",
          )}</button>
          <h2 id="editor-title">${isCreating ? "新建板块" : "编辑板块"}</h2>
          <span class="header-balance" aria-hidden="true"></span>
        </header>
        <div class="editor-body" data-scroll-key="editor-body">
          <div class="field-block">
            <label class="field-label" for="section-name">板块名称</label>
            <input id="section-name" class="text-input" type="text" maxlength="40" autocomplete="off" value="${escapeHtml(
              draft.name,
            )}" data-draft-field="name">
          </div>
          <div class="field-block">
            <span class="field-label">日历颜色</span>
            ${paletteMarkup(draft.color, "pick-section-color")}
          </div>
          <div class="field-block">
            <span class="field-label">记录方式</span>
            <div class="mode-picker" role="group" aria-label="记录方式">
              ${(["subcategories", "quantity", "duration"] as const)
                .map(
                  (mode) =>
                    `<button type="button" class="mode-button ${
                      draft.mode === mode ? "is-selected" : ""
                    }" data-action="pick-mode" data-mode="${mode}" aria-pressed="${
                      draft.mode === mode
                    }">${modeLabel(mode)}</button>`,
                )
                .join("")}
            </div>
          </div>
          <div class="field-block" data-editor-section="quantity" ${
            draft.mode === "quantity" ? "" : "hidden"
          }>
            <label class="field-label" for="quantity-unit">默认单位</label>
            <input id="quantity-unit" class="text-input" type="text" maxlength="20" autocomplete="off" placeholder="例如：杯、ml、次" value="${escapeHtml(
              draft.quantityUnit,
            )}" data-draft-field="quantityUnit">
          </div>
          <div class="field-block" data-editor-section="duration" ${
            draft.mode === "duration" ? "" : "hidden"
          }>
            <span class="field-label">主要显示单位</span>
            <div class="mode-picker mode-picker-two" role="group" aria-label="时长主要显示单位">
              <button type="button" class="mode-button ${
                draft.durationUnit === "minutes" ? "is-selected" : ""
              }" data-action="pick-duration-unit" data-unit="minutes" aria-pressed="${
                draft.durationUnit === "minutes"
              }">分钟</button>
              <button type="button" class="mode-button ${
                draft.durationUnit === "hours" ? "is-selected" : ""
              }" data-action="pick-duration-unit" data-unit="hours" aria-pressed="${
                draft.durationUnit === "hours"
              }">小时</button>
            </div>
          </div>
          <div class="field-block" data-editor-section="subcategories" ${
            draft.mode === "subcategories" ? "" : "hidden"
          }>
            ${renderDraftSubcategories(draft)}
          </div>
        </div>
        <footer class="editor-footer">
          <button type="button" class="button button-quiet" data-action="close-editor">取消</button>
          <button type="button" class="button button-primary" data-action="save-section">${
            isCreating ? "创建板块" : "保存更改"
          }</button>
        </footer>
      </section>
    </div>`;
};

const captureScrollPositions = (): Record<string, { top: number; left: number }> =>
  Object.fromEntries(
    [...appRoot.querySelectorAll<HTMLElement>("[data-scroll-key]")].map(
      (element) => [
        element.dataset.scrollKey!,
        { top: element.scrollTop, left: element.scrollLeft },
      ],
    ),
  );

const restoreScrollPositions = (
  positions: Record<string, { top: number; left: number }>,
): void => {
  appRoot.querySelectorAll<HTMLElement>("[data-scroll-key]").forEach((element) => {
    const saved = positions[element.dataset.scrollKey!];
    if (!saved) return;
    element.scrollTop = saved.top;
    element.scrollLeft = saved.left;
  });
};

const syncClearButton = (
  group: Element,
  hasEntry: boolean,
  date: string,
  sectionId: string,
): void => {
  const title = group.querySelector<HTMLElement>(".record-group-title");
  if (!title) return;
  const existing = title.querySelector<HTMLButtonElement>(".clear-record");
  if (hasEntry && !existing) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "clear-record";
    button.dataset.action = "clear-entry";
    button.dataset.date = date;
    button.dataset.section = sectionId;
    button.textContent = "清除";
    title.append(button);
  } else if (!hasEntry && existing) {
    existing.remove();
  }
};

const updateOpenSheetControls = (): void => {
  if (!selectedDate) return;
  const sheet = appRoot.querySelector<HTMLElement>(".bottom-sheet");
  const data = store.snapshot();
  const section = activeSection(data);
  if (!sheet || !section) return;
  const entry = getEntry(data, selectedDate, section.id);
  if (section.mode === "subcategories") {
    const selected = new Set(
      entry?.value.kind === "subcategories" ? entry.value.subcategoryIds : [],
    );
    sheet
      .querySelectorAll<HTMLButtonElement>(".subcategory-choice")
      .forEach((button) => {
        const subcategory = section.subcategories.find(
          (item) => item.id === button.dataset.subcategory,
        );
        if (!subcategory) return;
        const isSelected = selected.has(subcategory.id);
        button.classList.toggle("is-selected", isSelected);
        button.setAttribute("aria-pressed", String(isSelected));
        if (isSelected) button.setAttribute("style", colorVariables(subcategory.color));
        else button.removeAttribute("style");
      });
    return;
  }

  const group = sheet.querySelector<HTMLElement>(".record-group");
  if (!group) return;
  syncClearButton(group, Boolean(entry), selectedDate, section.id);
  if (section.mode === "quantity") {
    const quantity = entry?.value.kind === "quantity" ? entry.value : null;
    const numberInput = group.querySelector<HTMLInputElement>("[data-record-quantity]");
    const unitInput = group.querySelector<HTMLInputElement>("[data-record-unit]");
    if (numberInput) numberInput.value = quantity ? String(quantity.value) : "";
    if (unitInput) unitInput.value = quantity?.unit ?? section.quantityUnit;
    return;
  }
  const totalMinutes =
    entry?.value.kind === "duration" ? entry.value.totalMinutes : null;
  const hours = totalMinutes === null ? 0 : Math.floor(totalMinutes / 60);
  const minutes = totalMinutes === null ? 0 : totalMinutes % 60;
  const hoursInput = group.querySelector<HTMLInputElement>("[data-record-hours]");
  const minutesInput = group.querySelector<HTMLInputElement>("[data-record-minutes]");
  if (hoursInput) hoursInput.value = hours > 0 ? String(hours) : "";
  if (minutesInput) minutesInput.value = minutes > 0 ? String(minutes) : "";
};

const refreshCalendarBehindSheet = (): void => {
  const currentShell = appRoot.querySelector<HTMLElement>(".calendar-page");
  if (!currentShell) return;
  const positions = captureScrollPositions();
  currentShell.outerHTML = renderCalendarPage(store.snapshot(), new Date());
  restoreScrollPositions(positions);
  updateOpenSheetControls();
};

const renderApp = (): void => {
  const data = store.snapshot();
  const today = new Date();
  const section = activeSection(data);
  const positions = captureScrollPositions();
  let markup =
    page === "calendar"
      ? renderCalendarPage(data, today)
      : renderSettingsPage(data);
  if (page === "calendar" && selectedDate) {
    markup += renderDateSheet(data, selectedDate, section);
  }
  if (editor) markup += renderEditor();
  appRoot.innerHTML = markup;
  if (editor) armEditorEntrance();
  restoreScrollPositions(positions);
  if (focusAfterRenderKey) {
    const key = focusAfterRenderKey;
    focusAfterRenderKey = null;
    window.requestAnimationFrame(() => {
      const target = [...appRoot.querySelectorAll<HTMLInputElement>("[data-record-key]")].find(
        (input) => input.dataset.recordKey === key,
      );
      target?.focus({ preventScroll: true });
    });
  }
};

const armEditorEntrance = (): void => {
  const layer = appRoot.querySelector<HTMLElement>(".editor-layer.is-entering");
  const modal = layer?.querySelector<HTMLElement>(".editor-modal");
  if (!layer || !modal) return;
  let finished = false;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    layer.classList.remove("is-entering");
    modal.removeEventListener("animationend", finish);
  };
  modal.addEventListener("animationend", finish);
  window.setTimeout(finish, 260);
};

const updateColorListLocally = (action: string, subcategoryId?: string): void => {
  if (!editor) return;
  const selected =
    action === "pick-section-color"
      ? editor.draft.color
      : editor.draft.subcategories.find((item) => item.id === subcategoryId)?.color ??
        PRESET_COLORS[0].value;
  const trigger = [
    ...appRoot.querySelectorAll<HTMLButtonElement>(
      '[data-action="open-custom-color"]',
    ),
  ].find(
    (candidate) =>
      candidate.dataset.colorAction === action &&
      (subcategoryId
        ? candidate.dataset.subcategory === subcategoryId
        : !candidate.dataset.subcategory),
  );
  const list = trigger?.closest(".color-list");
  if (!trigger || !list) return;
  list
    .querySelectorAll<HTMLButtonElement>(".color-row:not(.color-row-custom)")
    .forEach((row) => {
      const isSelected = row.dataset.color === selected;
      row.classList.toggle("is-selected", isSelected);
      row.setAttribute("aria-pressed", String(isSelected));
      const check = row.querySelector(".color-row-check");
      if (check) check.textContent = isSelected ? "✓" : "";
    });
  const customSelected = !isPresetColor(selected);
  trigger.classList.toggle("is-selected", customSelected);
  trigger.setAttribute("aria-pressed", String(customSelected));
  const customSwatch = trigger.querySelector<HTMLElement>(".color-row-swatch");
  customSwatch?.classList.toggle("is-empty", !customSelected);
  customSwatch?.style.setProperty("--swatch", customSelected ? selected : "#FFFFFF");
  const customCheck = trigger.querySelector(".color-row-check");
  if (customCheck) customCheck.textContent = customSelected ? "✓" : "";
};

const updateSubcategoriesRegion = (anchorSubcategoryId?: string): void => {
  if (!editor) return;
  const body = appRoot.querySelector<HTMLElement>(".editor-body");
  const panel = body?.querySelector<HTMLElement>("[data-editor-subcategories]");
  if (!body || !panel) return;
  const anchorSelector = anchorSubcategoryId
    ? `[data-subcategory-id="${anchorSubcategoryId}"]`
    : '[data-action="add-draft-subcategory"]';
  const beforeTop = panel.querySelector<HTMLElement>(anchorSelector)?.getBoundingClientRect().top;
  panel.innerHTML = renderDraftSubcategoriesContent(editor.draft);
  const afterTop = panel.querySelector<HTMLElement>(anchorSelector)?.getBoundingClientRect().top;
  if (beforeTop !== undefined && afterTop !== undefined) {
    body.scrollTop += afterTop - beforeTop;
  }
};

const updateEditorModeLocally = (anchorButton: HTMLButtonElement): void => {
  if (!editor) return;
  const body = appRoot.querySelector<HTMLElement>(".editor-body");
  if (!body) return;
  const anchorSelector = `[data-action="pick-mode"][data-mode="${editor.draft.mode}"]`;
  const beforeTop = anchorButton.getBoundingClientRect().top;
  body
    .querySelectorAll<HTMLButtonElement>('[data-action="pick-mode"]')
    .forEach((button) => {
      const selected = button.dataset.mode === editor?.draft.mode;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  body
    .querySelectorAll<HTMLElement>("[data-editor-section]")
    .forEach((section) => {
      section.hidden = section.dataset.editorSection !== editor?.draft.mode;
    });
  if (editor.draft.mode === "subcategories" && editor.draft.subcategories.length === 0) {
    const id = makeId();
    editor.draft.subcategories.push({
      id,
      name: "",
      color: nextPaletteColor([editor.draft.color]),
      isNew: true,
    });
    editor.editingSubcategoryId = id;
    updateSubcategoriesRegion();
  }
  const afterAnchor = body.querySelector<HTMLElement>(anchorSelector);
  if (afterAnchor) {
    const desiredScrollTop =
      body.scrollTop + afterAnchor.getBoundingClientRect().top - beforeTop;
    body.style.paddingBottom = "";
    body.scrollTop = desiredScrollTop;
    const scrollDeficit = Math.max(0, desiredScrollTop - body.scrollTop);
    if (scrollDeficit > 0) {
      body.style.paddingBottom = `calc(28px + ${Math.ceil(scrollDeficit + 0.5)}px)`;
      body.scrollTop = desiredScrollTop;
    }
  }
};

const updateDurationUnitLocally = (): void => {
  if (!editor) return;
  appRoot
    .querySelectorAll<HTMLButtonElement>('[data-action="pick-duration-unit"]')
    .forEach((button) => {
      const selected = button.dataset.unit === editor?.draft.durationUnit;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
};

const closeEditorLocally = (): void => {
  editor = null;
  customPicker = null;
  appRoot.querySelector(".editor-layer")?.remove();
  appRoot.querySelector(".custom-color-layer")?.remove();
};

const handleStoreUpdate = (): void => {
  if (page === "calendar" && selectedDate && appRoot.querySelector(".bottom-sheet")) {
    refreshCalendarBehindSheet();
  } else {
    renderApp();
  }
};

const openCreateEditor = (): void => {
  customPicker = null;
  editor = {
    sectionId: null,
    draft: {
      name: "",
      color: PRESET_COLORS[0].value,
      mode: "subcategories",
      quantityUnit: "",
      durationUnit: "minutes",
      subcategories: [
        { id: makeId(), name: "", color: PRESET_COLORS[1].value, isNew: true },
      ],
    },
    editingSubcategoryId: null,
  };
  editor.editingSubcategoryId = editor.draft.subcategories[0].id;
  renderApp();
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLInputElement>("#section-name")?.focus({ preventScroll: true });
  });
};

const openEditEditor = (sectionId: string): void => {
  const section = store.snapshot().sections.find((item) => item.id === sectionId);
  if (!section) {
    showToast("找不到这个板块", "error");
    return;
  }
  customPicker = null;
  editor = {
    sectionId,
    draft: draftFromSection(section),
    editingSubcategoryId: null,
  };
  renderApp();
};

const readDraftInputs = (): void => {
  if (!editor) return;
  const nameInput = document.querySelector<HTMLInputElement>("#section-name");
  if (nameInput) editor.draft.name = nameInput.value;
  const quantityInput = document.querySelector<HTMLInputElement>("#quantity-unit");
  if (quantityInput) editor.draft.quantityUnit = quantityInput.value;
};

const buildEditorPayload = (): CreateSectionInput | UpdateSectionInput => {
  if (!editor) throw new Error("编辑器尚未打开");
  const { draft } = editor;
  const updatedAt = new Date().toISOString();
  if (draft.mode === "subcategories") {
    const subcategories = draft.subcategories.map((item) => ({
      id: item.id,
      name: item.name.trim(),
      color: item.color,
    }));
    if (editor.sectionId) {
      return {
        name: draft.name,
        color: draft.color,
        mode: "subcategories",
        updatedAt,
        subcategories,
      };
    }
    return {
      name: draft.name,
      color: draft.color,
      mode: "subcategories",
      subcategories: subcategories.map(({ name, color }) => ({ name, color })),
    };
  }
  if (draft.mode === "quantity") {
    const base = {
      name: draft.name,
      color: draft.color,
      mode: "quantity" as const,
      quantityUnit: draft.quantityUnit,
    };
    return editor.sectionId ? { ...base, updatedAt } : base;
  }
  const base = {
    name: draft.name,
    color: draft.color,
    mode: "duration" as const,
    durationUnit: draft.durationUnit,
  };
  return editor.sectionId ? { ...base, updatedAt } : base;
};

const saveEditor = async (): Promise<void> => {
  if (!editor) return;
  readDraftInputs();
  const currentEditor = editor;
  let payload: CreateSectionInput | UpdateSectionInput;
  try {
    payload = buildEditorPayload();
  } catch (error) {
    showToast(errorMessage(error), "error");
    return;
  }

  const data = store.snapshot();
  if (currentEditor.sectionId) {
    const existing = data.sections.find(
      (section) => section.id === currentEditor.sectionId,
    );
    if (
      existing &&
      existing.mode !== currentEditor.draft.mode &&
      getRecordCount(data, existing.id) > 0
    ) {
      const count = getRecordCount(data, existing.id);
      const confirmed = await confirmAction({
        title: "记录方式不兼容",
        message: `「${existing.name}」已有 ${count} 条历史记录。修改记录方式后，这些旧记录将被清除，且无法恢复。`,
        confirmLabel: "清除旧记录并修改",
        danger: true,
      });
      if (!confirmed) return;
    }
  }

  editor = null;
  customPicker = null;
  appRoot.querySelector(".custom-color-layer")?.remove();
  try {
    if (currentEditor.sectionId) {
      const sectionId = currentEditor.sectionId;
      await store.mutate((current) =>
        updateSection(current, sectionId, payload as UpdateSectionInput),
      );
    } else {
      await store.mutate((current) =>
        addSection(current, payload as CreateSectionInput, makeId),
      );
      const created = store
        .snapshot()
        .sections.find(
          (section) => !data.sections.some((existing) => existing.id === section.id),
        );
      if (created) activeSectionId = created.id;
    }
    renderApp();
    showToast(currentEditor.sectionId ? "板块已更新" : "板块已创建");
  } catch (error) {
    editor = currentEditor;
    renderApp();
    showToast(errorMessage(error), "error");
  }
};

const deleteEditorSubcategory = async (subcategoryId: string): Promise<void> => {
  if (!editor) return;
  readDraftInputs();
  const item = editor.draft.subcategories.find((sub) => sub.id === subcategoryId);
  if (!item) return;
  if (item.isNew) {
    editor.draft.subcategories = editor.draft.subcategories.filter(
      (sub) => sub.id !== subcategoryId,
    );
    if (editor.editingSubcategoryId === subcategoryId) {
      editor.editingSubcategoryId = null;
    }
    updateSubcategoriesRegion();
    return;
  }
  const sectionName = editor.draft.name.trim() || "这个板块";
  const confirmed = await confirmAction({
    title: "删除亚类",
    message: `保存后将从「${sectionName}」中删除亚类「${item.name}」，并同时删除该亚类的相关历史记录。此操作无法撤销。`,
    confirmLabel: "确认删除",
    danger: true,
  });
  if (!confirmed || !editor) return;
  editor.draft.subcategories = editor.draft.subcategories.filter(
    (sub) => sub.id !== subcategoryId,
  );
  if (editor.editingSubcategoryId === subcategoryId) {
    editor.editingSubcategoryId = null;
  }
  updateSubcategoriesRegion();
};

const finishDraftSubcategory = (): void => {
  if (!editor?.editingSubcategoryId) return;
  const item = editor.draft.subcategories.find(
    (sub) => sub.id === editor?.editingSubcategoryId,
  );
  if (!item || !item.name.trim()) {
    showToast("请填写亚类名称", "error");
    return;
  }
  item.name = item.name.trim();
  editor.editingSubcategoryId = null;
  updateSubcategoriesRegion(item.id);
};

const removeSection = async (sectionId: string): Promise<void> => {
  if (page !== "settings") {
    page = "settings";
    renderApp();
  }
  const data = store.snapshot();
  const section = data.sections.find((item) => item.id === sectionId);
  if (!section) return;
  const count = getRecordCount(data, sectionId);
  const historyText = count
    ? `并同时删除该板块的 ${count} 条相关历史记录`
    : "及其相关历史记录";
  const confirmed = await confirmAction({
    title: "删除板块",
    message: `删除「${section.name}」会${historyText}，且无法恢复。`,
    confirmLabel: "确认删除",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await store.mutate((current) => deleteSection(current, sectionId));
    showToast("板块已删除");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
};

const persistQuantity = async (input: HTMLInputElement): Promise<void> => {
  const date = input.dataset.date;
  const sectionId = input.dataset.section;
  const group = input.closest(".record-group");
  const numberInput = group?.querySelector<HTMLInputElement>("[data-record-quantity]");
  const unitInput = group?.querySelector<HTMLInputElement>("[data-record-unit]");
  if (!date || !sectionId || !numberInput || !unitInput) return;
  const raw = numberInput.value.trim();
  if (!raw) {
    showToast("输入数字后会自动保存；要移除记录请点“清除”");
    return;
  }
  const value = Number(raw);
  const unit = unitInput.value.trim();
  if (!unit) {
    showToast("请填写单位", "error");
    return;
  }
  focusAfterRenderKey = null;
  lastPointerRecordKey = null;
  try {
    await store.mutate((current) =>
      setQuantityRecord(current, date, sectionId, value, unit),
    );
  } catch (error) {
    focusAfterRenderKey = null;
    showToast(errorMessage(error), "error");
  }
};

const persistDuration = async (input: HTMLInputElement): Promise<void> => {
  readDraftInputs();
  const date = input.dataset.date;
  const sectionId = input.dataset.section;
  const group = input.closest(".record-group");
  const hoursInput = group?.querySelector<HTMLInputElement>("[data-record-hours]");
  const minutesInput = group?.querySelector<HTMLInputElement>("[data-record-minutes]");
  if (!date || !sectionId || !hoursInput || !minutesInput) return;
  const hoursRaw = hoursInput.value.trim();
  const minutesRaw = minutesInput.value.trim();
  const hours = hoursRaw ? Number(hoursRaw) : 0;
  const minutes = minutesRaw ? Number(minutesRaw) : 0;
  const totalMinutes = hours * 60 + minutes;
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    minutes < 0 ||
    minutes > 59 ||
    totalMinutes <= 0
  ) {
    showToast("请输入大于 0 的整小时或 0–59 分钟", "error");
    return;
  }
  focusAfterRenderKey = null;
  lastPointerRecordKey = null;
  try {
    await store.mutate((current) =>
      setDurationRecord(current, date, sectionId, totalMinutes),
    );
  } catch (error) {
    focusAfterRenderKey = null;
    showToast(errorMessage(error), "error");
  }
};

const clearDateEntry = async (date: string, sectionId: string): Promise<void> => {
  const section = store.snapshot().sections.find((item) => item.id === sectionId);
  if (!section) return;
  const confirmed = await confirmAction({
    title: "清除记录",
    message: `清除 ${formatLongDate(date)}「${section.name}」的记录？`,
    confirmLabel: "清除",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await store.mutate((current) => clearRecord(current, date, sectionId));
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
};

const exportData = (): void => {
  try {
    const now = new Date();
    const blob = new Blob([serializeBackup(store.snapshot(), now)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = backupFilename(now);
    anchor.rel = "noopener";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showToast("备份文件已生成");
  } catch {
    showToast("暂时无法生成备份文件，请再试一次", "error");
  }
};

const importDataFile = async (file: File): Promise<void> => {
  if (file.size > MAX_BACKUP_BYTES) {
    showToast("备份文件过大，无法导入", "error");
    return;
  }
  const lowerName = file.name.toLocaleLowerCase();
  const allowedTypes = new Set([
    "",
    "application/json",
    "text/json",
    "text/plain",
    "application/octet-stream",
  ]);
  if (!lowerName.endsWith(".json") || !allowedTypes.has(file.type)) {
    showToast("请选择由“日常记录”导出的 JSON 文件", "error");
    return;
  }
  let imported: AppData;
  try {
    const text = await file.text();
    imported = parseBackup(text);
  } catch (error) {
    showToast(errorMessage(error), "error");
    return;
  }
  const summary = backupSummary(imported);
  const confirmed = await confirmAction({
    title: "确认导入",
    message: `将恢复 ${summary.sectionCount} 个板块和 ${summary.entryCount} 条记录。\n\n导入会覆盖当前手机上的全部数据。`,
    confirmLabel: "覆盖并导入",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await store.replaceAll(imported);
    selectedDate = null;
    editor = null;
    activeSectionId = null;
    renderApp();
    showToast(`已恢复 ${summary.sectionCount} 个板块和 ${summary.entryCount} 条记录`);
  } catch {
    showToast("导入没有完成，当前数据保持不变，请稍后再试", "error");
  }
};

const returnToCalendar = (): void => {
  if (page !== "settings") return;
  page = "calendar";
  renderApp();
};

const handleClick = async (event: MouseEvent): Promise<void> => {
  const target = event.target as Element | null;
  const button = target?.closest<HTMLButtonElement>("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  const data = store.snapshot();
  const currentSection = activeSection(data);

  switch (action) {
    case "open-settings":
      page = "settings";
      selectedDate = null;
      renderApp();
      break;
    case "close-settings":
      returnToCalendar();
      break;
    case "select-section":
      if (button.dataset.section) {
        activeSectionId = button.dataset.section;
        selectedDate = null;
        renderApp();
      }
      break;
    case "previous-month": {
      if (!currentSection) break;
      const month = monthForSection(currentSection.id);
      setMonthForSection(
        currentSection.id,
        moveMonth(month.year, month.month, -1),
      );
      renderApp();
      document.querySelector<HTMLElement>(".calendar-scroll")?.scrollTo(0, 0);
      break;
    }
    case "next-month": {
      if (!currentSection) break;
      const month = monthForSection(currentSection.id);
      setMonthForSection(
        currentSection.id,
        moveMonth(month.year, month.month, 1),
      );
      renderApp();
      document.querySelector<HTMLElement>(".calendar-scroll")?.scrollTo(0, 0);
      break;
    }
    case "go-today": {
      if (!currentSection) break;
      const today = new Date();
      setMonthForSection(currentSection.id, {
        year: today.getFullYear(),
        month: today.getMonth(),
      });
      renderApp();
      document.querySelector<HTMLElement>(".calendar-scroll")?.scrollTo(0, 0);
      break;
    }
    case "open-day":
      if (button.dataset.date) {
        selectedDate = button.dataset.date;
        renderApp();
        window.requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(".bottom-sheet")
            ?.scrollTo({ top: 0 }),
        );
      }
      break;
    case "close-sheet":
      selectedDate = null;
      renderApp();
      break;
    case "first-section":
      page = "settings";
      openCreateEditor();
      break;
    case "create-from-sheet":
      selectedDate = null;
      page = "settings";
      openCreateEditor();
      break;
    case "create-section":
      openCreateEditor();
      break;
    case "edit-section":
      if (button.dataset.section) openEditEditor(button.dataset.section);
      break;
    case "delete-section":
      if (button.dataset.section) await removeSection(button.dataset.section);
      break;
    case "toggle-subcategory": {
      const date = button.dataset.date;
      const sectionId = button.dataset.section;
      const subcategoryId = button.dataset.subcategory;
      if (!date || !sectionId || !subcategoryId) return;
      const entry = getEntry(data, date, sectionId);
      const current =
        entry?.value.kind === "subcategories"
          ? entry.value.subcategoryIds
          : [];
      const nextIds = current.includes(subcategoryId)
        ? current.filter((id) => id !== subcategoryId)
        : [...current, subcategoryId];
      try {
        await store.mutate((currentData) =>
          setSubcategoryRecord(currentData, date, sectionId, nextIds),
        );
      } catch (error) {
        showToast(errorMessage(error), "error");
      }
      break;
    }
    case "clear-entry":
      if (button.dataset.date && button.dataset.section) {
        await clearDateEntry(button.dataset.date, button.dataset.section);
      }
      break;
    case "close-editor":
      closeEditorLocally();
      break;
    case "open-custom-color": {
      if (
        !editor ||
        (button.dataset.colorAction !== "pick-section-color" &&
          button.dataset.colorAction !== "pick-draft-sub-color")
      ) {
        return;
      }
      readDraftInputs();
      const action = button.dataset.colorAction as CustomPickerState["action"];
      const subcategoryId = button.dataset.subcategory;
      const currentColor =
        action === "pick-section-color"
          ? editor.draft.color
          : editor.draft.subcategories.find((item) => item.id === subcategoryId)
              ?.color ?? PRESET_COLORS[0].value;
      customPicker = {
        action,
        subcategoryId,
        draftColor: normalizeColor(currentColor) ?? PRESET_COLORS[0].value,
      };
      appRoot.insertAdjacentHTML("beforeend", renderCustomPicker());
      break;
    }
    case "choose-custom-swatch":
      if (!customPicker || !button.dataset.color) return;
      customPicker.draftColor = button.dataset.color;
      if (editor) {
        readDraftInputs();
        if (customPicker.action === "pick-section-color") {
          editor.draft.color = button.dataset.color;
        } else {
          const subcategory = editor.draft.subcategories.find(
            (item) => item.id === customPicker?.subcategoryId,
          );
          if (subcategory) subcategory.color = button.dataset.color;
        }
      }
      appRoot
        .querySelectorAll<HTMLButtonElement>(".custom-color-swatch")
        .forEach((swatch) => {
          const selected = swatch.dataset.color === button.dataset.color;
          swatch.classList.toggle("is-selected", selected);
          swatch.setAttribute("aria-pressed", String(selected));
        });
      const trigger = [
        ...appRoot.querySelectorAll<HTMLButtonElement>(
          '[data-action="open-custom-color"]',
        ),
      ].find(
        (candidate) =>
          candidate.dataset.colorAction === customPicker?.action &&
          (customPicker?.subcategoryId
            ? candidate.dataset.subcategory === customPicker.subcategoryId
            : !candidate.dataset.subcategory),
      );
      if (trigger) {
        const colorList = trigger.closest(".color-list");
        colorList
          ?.querySelectorAll<HTMLButtonElement>(".color-row:not(.color-row-custom)")
          .forEach((row) => {
            row.classList.remove("is-selected");
            row.setAttribute("aria-pressed", "false");
            const check = row.querySelector(".color-row-check");
            if (check) check.textContent = "";
          });
        trigger.classList.add("is-selected");
        trigger.setAttribute("aria-pressed", "true");
        const triggerSwatch =
          trigger.querySelector<HTMLElement>(".color-row-swatch");
        triggerSwatch?.classList.remove("is-empty");
        triggerSwatch?.style.setProperty("--swatch", button.dataset.color);
        const triggerCheck = trigger.querySelector(".color-row-check");
        if (triggerCheck) triggerCheck.textContent = "✓";
      }
      break;
    case "close-custom-color": {
      if (!customPicker || !editor) return;
      const picker = customPicker;
      readDraftInputs();
      if (picker.action === "pick-section-color") {
        editor.draft.color = picker.draftColor;
      } else {
        const subcategory = editor.draft.subcategories.find(
          (item) => item.id === picker.subcategoryId,
        );
        if (subcategory) subcategory.color = picker.draftColor;
      }
      customPicker = null;
      appRoot.querySelector(".custom-color-layer")?.remove();
      updateColorListLocally(picker.action, picker.subcategoryId);
      break;
    }
    case "pick-section-color":
      if (!editor || !button.dataset.color) return;
      readDraftInputs();
      editor.draft.color = button.dataset.color;
      updateColorListLocally("pick-section-color");
      break;
    case "pick-draft-sub-color": {
      if (!editor || !button.dataset.color || !button.dataset.subcategory) return;
      readDraftInputs();
      const sub = editor.draft.subcategories.find(
        (item) => item.id === button.dataset.subcategory,
      );
      if (sub) sub.color = button.dataset.color;
      updateColorListLocally("pick-draft-sub-color", button.dataset.subcategory);
      break;
    }
    case "pick-mode": {
      if (!editor || !button.dataset.mode) return;
      readDraftInputs();
      editor.draft.mode = button.dataset.mode as RecordMode;
      if (editor.draft.mode !== "subcategories") {
        editor.editingSubcategoryId = null;
      }
      updateEditorModeLocally(button);
      break;
    }
    case "pick-duration-unit":
      if (!editor || !button.dataset.unit) return;
      readDraftInputs();
      editor.draft.durationUnit = button.dataset.unit as DurationInputUnit;
      updateDurationUnitLocally();
      break;
    case "add-draft-subcategory": {
      if (!editor) return;
      readDraftInputs();
      const id = makeId();
      editor.draft.subcategories.push({
        id,
        name: "",
        color: nextPaletteColor(editor.draft.subcategories.map((item) => item.color)),
        isNew: true,
      });
      editor.editingSubcategoryId = id;
      updateSubcategoriesRegion();
      window.requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>(`#sub-name-${id}`)
          ?.focus({ preventScroll: true }),
      );
      break;
    }
    case "edit-draft-subcategory":
      if (!editor || !button.dataset.subcategory) return;
      readDraftInputs();
      editor.editingSubcategoryId = button.dataset.subcategory;
      updateSubcategoriesRegion(button.dataset.subcategory);
      window.requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>(
            `#sub-name-${button.dataset.subcategory}`,
          )
          ?.focus({ preventScroll: true }),
      );
      break;
    case "finish-draft-subcategory":
      readDraftInputs();
      finishDraftSubcategory();
      break;
    case "remove-draft-subcategory":
      if (button.dataset.subcategory) {
        await deleteEditorSubcategory(button.dataset.subcategory);
      }
      break;
    case "save-section":
      await saveEditor();
      break;
    case "export-data":
      exportData();
      break;
    case "import-data":
      document.querySelector<HTMLInputElement>("#import-file")?.click();
      break;
    default:
      break;
  }
};

const stopReorderGesture = (gesture: ReorderGesture): void => {
  window.clearTimeout(gesture.timer);
  window.cancelAnimationFrame(gesture.frame);
  gesture.item.classList.remove("is-reorder-active");
  gesture.item.style.transform = "";
  document.body.classList.remove("is-reordering");
};

const reorderOrderAtPointer = (
  gesture: ReorderGesture,
  items: HTMLElement[],
): string[] => {
  const others = items.filter((item) => item.dataset.sectionId !== gesture.sectionId);
  let insertion = others.length;
  for (let index = 0; index < others.length; index += 1) {
    const rect = others[index].getBoundingClientRect();
    const midpoint =
      gesture.source === "settings"
        ? rect.top + rect.height / 2
        : rect.left + rect.width / 2;
    const pointer = gesture.source === "settings" ? gesture.clientY : gesture.clientX;
    if (pointer < midpoint) {
      insertion = index;
      break;
    }
  }
  const ids = others.map((item) => item.dataset.sectionId!);
  ids.splice(insertion, 0, gesture.sectionId);
  return ids;
};

const updateReorderVisual = (gesture: ReorderGesture): void => {
  if (!gesture.active) return;
  const delta =
    gesture.source === "settings"
      ? gesture.clientY - gesture.startY + (gesture.container.scrollTop - gesture.startScroll)
      : gesture.clientX - gesture.startX + (gesture.container.scrollLeft - gesture.startScroll);
  gesture.item.style.transform =
    gesture.source === "settings"
      ? `translate3d(0, ${delta}px, 0)`
      : `translate3d(${delta}px, 0, 0)`;
};

const runReorderFrame = (gesture: ReorderGesture): void => {
  if (!reorderGesture || reorderGesture !== gesture || !gesture.active) return;
  const rect = gesture.container.getBoundingClientRect();
  if (gesture.source === "settings") {
    const edge = 64;
    let speed = 0;
    if (gesture.clientY < rect.top + edge) {
      speed = -Math.min(9, Math.ceil((rect.top + edge - gesture.clientY) / 5));
    } else if (gesture.clientY > rect.bottom - edge) {
      speed = Math.min(9, Math.ceil((gesture.clientY - (rect.bottom - edge)) / 5));
    }
    if (speed) gesture.container.scrollTop += speed;
  } else {
    const edge = 46;
    let speed = 0;
    if (gesture.clientX < rect.left + edge) {
      speed = -Math.min(9, Math.ceil((rect.left + edge - gesture.clientX) / 4));
    } else if (gesture.clientX > rect.right - edge) {
      speed = Math.min(9, Math.ceil((gesture.clientX - (rect.right - edge)) / 4));
    }
    if (speed) gesture.container.scrollLeft += speed;
  }
  updateReorderVisual(gesture);
  gesture.frame = window.requestAnimationFrame(() => runReorderFrame(gesture));
};

const finishReorderGesture = (gesture: ReorderGesture, persist: boolean): void => {
  stopReorderGesture(gesture);
  if (reorderGesture === gesture) reorderGesture = null;
  if (!persist || !gesture.active) return;
  suppressClickUntil = performance.now() + 350;
  const itemSelector =
    gesture.source === "settings"
      ? ".section-row[data-section-id]"
      : ".section-tabs .section-tab[data-section-id]";
  const items = [...gesture.container.querySelectorAll<HTMLElement>(itemSelector)];
  const orderedIds = reorderOrderAtPointer(gesture, items);
  const currentIds = store.snapshot().sections.map((section) => section.id);
  if (orderedIds.every((id, index) => id === currentIds[index])) return;

  const itemMap = new Map(items.map((item) => [item.dataset.sectionId!, item]));
  orderedIds.forEach((id) => {
    const item = itemMap.get(id);
    if (!item) return;
    if (gesture.source === "settings") gesture.container.append(item);
    else gesture.container.querySelector(".section-tabs")?.append(item);
  });
  const scrollTop = gesture.source === "settings" ? gesture.container.scrollTop : 0;
  const scrollLeft = gesture.source === "calendar" ? gesture.container.scrollLeft : 0;
  void store
    .mutate((current) => reorderSections(current, orderedIds))
    .then(() => {
      const restored = appRoot.querySelector<HTMLElement>(
        gesture.source === "settings" ? ".settings-scroll" : ".calendar-page .section-switcher",
      );
      if (!restored) return;
      if (gesture.source === "settings") restored.scrollTop = scrollTop;
      else restored.scrollLeft = scrollLeft;
    })
    .catch((error) => {
      showToast(errorMessage(error), "error");
      renderApp();
    });
};

const beginReorderGesture = (touch: Touch, target: Element): void => {
  if (reorderGesture || editor) return;
  const row =
    page === "settings" && !target.closest("button, input, textarea, select, label, .color-list, .section-actions")
      ? target.closest<HTMLElement>(".section-row[data-section-id]")
      : null;
  const tab =
    page === "calendar" && !selectedDate
      ? target.closest<HTMLElement>(".calendar-page .section-tab[data-section-id]")
      : null;
  const item = row ?? tab;
  if (!item || !item.dataset.sectionId) return;
  const source = row ? "settings" : "calendar";
  if (source === "settings" && touch.clientX <= 24) return;
  const container =
    source === "settings"
      ? appRoot.querySelector<HTMLElement>(".settings-scroll")
      : appRoot.querySelector<HTMLElement>(".calendar-page .section-switcher");
  if (!container || store.snapshot().sections.length < 2) return;
  const gesture: ReorderGesture = {
    source,
    touchId: touch.identifier,
    sectionId: item.dataset.sectionId,
    item,
    container,
    startX: touch.clientX,
    startY: touch.clientY,
    clientX: touch.clientX,
    clientY: touch.clientY,
    startScroll: source === "settings" ? container.scrollTop : container.scrollLeft,
    active: false,
    timer: 0,
    frame: 0,
  };
  gesture.timer = window.setTimeout(() => {
    if (reorderGesture !== gesture) return;
    gesture.active = true;
    gesture.item.classList.add("is-reorder-active");
    document.body.classList.add("is-reordering");
    suppressClickUntil = performance.now() + 10_000;
    gesture.frame = window.requestAnimationFrame(() => runReorderFrame(gesture));
  }, 520);
  reorderGesture = gesture;
};

appRoot.addEventListener("touchstart", (event) => {
  if (event.touches.length !== 1) return;
  const target = event.target as Element | null;
  if (target) beginReorderGesture(event.touches[0], target);
}, { passive: true });

appRoot.addEventListener("touchmove", (event) => {
  const gesture = reorderGesture;
  if (!gesture) return;
  const touch = [...event.touches].find((item) => item.identifier === gesture.touchId);
  if (!touch) return;
  if (!gesture.active) {
    if (Math.hypot(touch.clientX - gesture.startX, touch.clientY - gesture.startY) > 8) {
      stopReorderGesture(gesture);
      reorderGesture = null;
    }
    return;
  }
  const rect = gesture.container.getBoundingClientRect();
  const outside =
    gesture.source === "settings"
      ? touch.clientX < rect.left - 24 ||
        touch.clientX > rect.right + 24 ||
        touch.clientY < -12 ||
        touch.clientY > window.innerHeight + 12
      : touch.clientX < -12 ||
        touch.clientX > window.innerWidth + 12 ||
        touch.clientY < rect.top - 48 ||
        touch.clientY > rect.bottom + 48;
  if (outside) {
    finishReorderGesture(gesture, false);
    return;
  }
  if (event.cancelable) event.preventDefault();
  gesture.clientX = touch.clientX;
  gesture.clientY = touch.clientY;
  updateReorderVisual(gesture);
}, { passive: false });

appRoot.addEventListener("touchend", (event) => {
  const gesture = reorderGesture;
  if (!gesture) return;
  const ended = [...event.changedTouches].some(
    (touch) => touch.identifier === gesture.touchId,
  );
  if (!ended) return;
  finishReorderGesture(gesture, true);
});

appRoot.addEventListener("touchcancel", (event) => {
  const gesture = reorderGesture;
  if (!gesture) return;
  const cancelled = [...event.changedTouches].some(
    (touch) => touch.identifier === gesture.touchId,
  );
  if (cancelled) finishReorderGesture(gesture, false);
});

window.addEventListener("blur", () => {
  if (reorderGesture) finishReorderGesture(reorderGesture, false);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && reorderGesture) finishReorderGesture(reorderGesture, false);
});

appRoot.addEventListener("click", (event) => {
  if (performance.now() < suppressClickUntil) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  const target = event.target as Element | null;
  const row =
    page === "settings" && !editor && !target?.closest(".section-actions, button, input, label")
      ? target?.closest<HTMLElement>(".section-row[data-section-id]")
      : null;
  if (row?.dataset.sectionId) openEditEditor(row.dataset.sectionId);
}, true);

appRoot.addEventListener("click", (event) => {
  void handleClick(event);
});

appRoot.addEventListener("pointerdown", (event) => {
  const target = event.target as Element | null;
  const input = target?.closest<HTMLInputElement>("[data-record-key]");
  lastPointerRecordKey = input?.dataset.recordKey ?? null;
});

appRoot.addEventListener("input", (event) => {
  const target = event.target as HTMLInputElement | null;
  if (!target || !editor) return;
  const field = target.dataset.draftField;
  const subcategoryId = target.dataset.draftSubName;
  if (field === "name") editor.draft.name = target.value;
  else if (field === "quantityUnit") editor.draft.quantityUnit = target.value;
  else if (subcategoryId) {
    const sub = editor.draft.subcategories.find((item) => item.id === subcategoryId);
    if (sub) sub.name = target.value;
  }
});

appRoot.addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement | null;
  if (!target) return;
  if (target.matches("[data-record-quantity], [data-record-unit]")) {
    void persistQuantity(target);
  } else if (target.matches("[data-record-hours], [data-record-minutes]")) {
    void persistDuration(target);
  }
});

appRoot.addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement | null;
  if (target?.id === "import-file" && target.files?.[0]) {
    const file = target.files[0];
    target.value = "";
    void importDataFile(file);
  }
});

appRoot.addEventListener("focusin", (event) => {
  const target = event.target as HTMLInputElement | null;
  if (
    target?.matches("[data-record-hours], [data-record-minutes]") &&
    /^0+$/.test(target.value)
  ) {
    target.value = "";
  }
});

let edgeSwipe:
  | { id: number; startX: number; startY: number }
  | null = null;

appRoot.addEventListener("touchstart", (event) => {
  if (page !== "settings" || editor || event.touches.length !== 1) return;
  const touch = event.touches[0];
  const target = event.target as Element | null;
  if (
    touch.clientX > 24 ||
    target?.closest(
      "button, input, textarea, select, label, .section-row, .color-list, [role='button']",
    )
  ) {
    edgeSwipe = null;
    return;
  }
  edgeSwipe = { id: touch.identifier, startX: touch.clientX, startY: touch.clientY };
});

appRoot.addEventListener("touchend", (event) => {
  if (!edgeSwipe) return;
  const touch = [...event.changedTouches].find(
    (item) => item.identifier === edgeSwipe?.id,
  );
  const gesture = edgeSwipe;
  edgeSwipe = null;
  if (!touch) return;
  const horizontal = touch.clientX - gesture.startX;
  const vertical = Math.abs(touch.clientY - gesture.startY);
  if (horizontal >= 72 && horizontal > vertical * 1.5) returnToCalendar();
});

appRoot.addEventListener("touchcancel", () => {
  edgeSwipe = null;
});

const boot = async (): Promise<void> => {
  appRoot.innerHTML =
    '<div class="loading-screen"><span class="loading-mark" aria-hidden="true"></span><p>正在打开手账…</p></div>';
  try {
    const repository = new IndexedDbRepository();
    store = await RecordStore.open(repository);
    store.subscribe(() => handleStoreUpdate());
    renderApp();
  } catch (error) {
    appRoot.innerHTML = `<div class="fatal-screen"><h1>无法打开本机记录</h1><p>${escapeHtml(
      errorMessage(error),
    )}</p><button type="button" class="button button-primary" onclick="location.reload()">重新尝试</button></div>`;
  }
};

void boot();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => undefined);
  });
}

