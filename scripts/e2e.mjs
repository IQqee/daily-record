import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(
  "C:/Users/86182/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core",
);

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const artifacts = resolve(root, "e2e-artifacts");
const port = 4183;
const baseUrl = `http://127.0.0.1:${port}/`;
const edgePath =
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

const assertStaticGrayscaleTheme = () => {
  const sources = [
    "src/styles.css",
    "index.html",
    "public/manifest.webmanifest",
  ];
  const violations = [];
  for (const relativeFile of sources) {
    const content = readFileSync(resolve(root, relativeFile), "utf8");
    for (const match of content.matchAll(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g)) {
      const hex = match[1].length === 3
        ? [...match[1]].map((digit) => digit.repeat(2)).join("")
        : match[1];
      const channels = [0, 2, 4].map((offset) =>
        Number.parseInt(hex.slice(offset, offset + 2), 16),
      );
      if (!(channels[0] === channels[1] && channels[1] === channels[2])) {
        violations.push(`${relativeFile}: #${match[1]}`);
      }
    }
    for (const match of content.matchAll(/rgba?\(([^)]+)\)/g)) {
      const channels = match[1].split(",").slice(0, 3).map((part) => Number(part.trim()));
      if (!(channels[0] === channels[1] && channels[1] === channels[2])) {
        violations.push(`${relativeFile}: rgb(${match[1]})`);
      }
    }
  }
  assert.deepEqual(violations, [], "App theme literals must be neutral grayscale");
};

const assertGrayscaleUi = async (page, state) => {
  const violations = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== "hidden" &&
        Number(style.opacity) !== 0
      );
    };
    const contentColored = (element) =>
      Boolean(
        element.closest(
          ".record-chip, .color-dot, .tab-dot, .subcategory-choice, .palette-button span",
        ),
      );
    const gray = (value) => {
      if (!value || value === "none" || value === "transparent") return true;
      if (value === "rgba(0, 0, 0, 0)") return true;
      const values = [...value.matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)];
      return values.every((match) => {
        const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])];
        return (
          (r === g && g === b) ||
          (r === 142 && g === 142 && b === 147) ||
          (r === 229 && g === 229 && b === 234) ||
          (r === 209 && g === 209 && b === 214) ||
          (r === 199 && g === 199 && b === 204) ||
          (r === 247 && g === 247 && b === 248) ||
          (r === 118 && g === 118 && b === 128)
        );
      });
    };
    const properties = [
      "color",
      "backgroundColor",
      "borderTopColor",
      "borderRightColor",
      "borderBottomColor",
      "borderLeftColor",
      "outlineColor",
      "boxShadow",
    ];
    const failures = [];
    for (const element of document.querySelectorAll("*")) {
      if (!visible(element) || contentColored(element)) continue;
      const style = getComputedStyle(element);
      for (const property of properties) {
        const value = style[property];
        if (!gray(value)) {
          failures.push({
            tag: element.tagName,
            className: String(element.className || "").slice(0, 50),
            property,
            value,
          });
        }
      }
    }
    return failures;
  });
  assert.deepEqual(
    violations,
    [],
    `${state} contains non-grayscale UI colors: ${JSON.stringify(violations.slice(0, 5))}`,
  );
};

const assertWhiteBlackTheme = async (page, state) => {
  const audit = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== "hidden" &&
        Number(style.opacity) !== 0
      );
    };
    const isContentColored = (element) =>
      Boolean(
        element.closest(
          ".record-chip, .color-dot, .tab-dot, .subcategory-choice, .palette-button span",
        ),
      );
    const backgroundFailures = [];
    const textFailures = [];
    const allowedGrayState = (element) =>
      element.matches(
        ".section-tab.is-active, .mode-button.is-selected, .day-today .day-number, .sheet-handle, .empty-mark span",
      );

    for (const element of document.querySelectorAll("*")) {
      if (!visible(element) || isContentColored(element)) continue;
      const background = getComputedStyle(element).backgroundColor;
      const isWhiteOrTransparent =
        background === "rgb(255, 255, 255)" ||
        background === "rgba(0, 0, 0, 0)" ||
        background === "transparent";
      if (!isWhiteOrTransparent && !allowedGrayState(element)) {
        backgroundFailures.push({
          selector: `${element.tagName}.${String(element.className || "")}`,
          background,
        });
      }
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue?.trim();
      if (!value) continue;
      const parent = node.parentElement;
      if (!parent || !visible(parent)) continue;
      if (
        isContentColored(parent) ||
        parent.closest(".month-step, .day-outside")
      ) {
        continue;
      }
      const color = getComputedStyle(parent).color;
      if (color !== "rgb(0, 0, 0)") {
        textFailures.push({
          text: value.slice(0, 24),
          selector: `${parent.tagName}.${String(parent.className || "")}`,
          color,
        });
      }
    }

    const placeholderFailures = [];
    for (const input of document.querySelectorAll("input[placeholder]")) {
      if (!visible(input)) continue;
      const color = getComputedStyle(input, "::placeholder").color;
      if (color !== "rgb(0, 0, 0)") {
        placeholderFailures.push({ placeholder: input.placeholder, color });
      }
    }

    const blackLineFailures = [];
    const blackRules = [
      [".calendar-grid", ["borderTopColor", "borderLeftColor"]],
      [".day-cell", ["borderRightColor", "borderBottomColor"]],
      [".section-switcher", ["borderTopColor", "borderBottomColor"]],
      [
        ".section-tab, .section-row, .settings-empty, .empty-mark, .subcategory-row, .subcategory-edit-card, .input-wrap, .text-input",
        [
          "borderTopColor",
          "borderRightColor",
          "borderBottomColor",
          "borderLeftColor",
        ],
      ],
      [".section-actions, .draft-subcategories", ["borderTopColor"]],
      [
        ".bottom-sheet, .editor-modal, .confirm-card",
        ["borderTopColor", "borderRightColor", "borderLeftColor"],
      ],
    ];
    for (const [selector, properties] of blackRules) {
      for (const element of document.querySelectorAll(selector)) {
        if (!visible(element)) continue;
        const style = getComputedStyle(element);
        for (const property of properties) {
          if (style[property] !== "rgb(0, 0, 0)") {
            blackLineFailures.push({
              selector,
              property,
              value: style[property],
            });
          }
        }
      }
    }

    const grayLineFailures = [];
    const grayRules = [
      [".calendar-header", "borderBottomColor", "rgb(179, 179, 179)"],
      [".sheet-header", "borderBottomColor", "rgb(179, 179, 179)"],
      [".record-group", "borderBottomColor", "rgb(179, 179, 179)"],
      [".editor-footer", "borderTopColor", "rgb(179, 179, 179)"],
      [".backup-card", "borderTopColor", "rgb(154, 154, 154)"],
    ];
    for (const [selector, property, expected] of grayRules) {
      for (const element of document.querySelectorAll(selector)) {
        if (!visible(element)) continue;
        const value = getComputedStyle(element)[property];
        if (value !== expected) {
          grayLineFailures.push({ selector, property, value, expected });
        }
      }
    }
    return {
      backgroundFailures,
      textFailures,
      placeholderFailures,
      blackLineFailures,
      grayLineFailures,
    };
  });
  assert.deepEqual(
    audit,
    {
      backgroundFailures: [],
      textFailures: [],
      placeholderFailures: [],
      blackLineFailures: [],
      grayLineFailures: [],
    },
    `${state} strict white/black theme audit failed: ${JSON.stringify(audit)}`,
  );
};

const assertAppleTheme = async (page, state) => {
  const audit = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
    };
    const contentColored = (element) =>
      Boolean(
        element.closest(
          ".record-chip, .color-dot, .tab-dot, .color-row-swatch, .custom-color-swatch, .subcategory-choice.is-selected",
        ),
      );
    const systemRed = "rgb(255, 59, 48)";
    const systemNeutrals = new Set([
      "rgb(142, 142, 147)",
      "rgb(229, 229, 234)",
      "rgb(209, 209, 214)",
      "rgb(199, 199, 204)",
      "rgb(247, 247, 248)",
      "rgba(118, 118, 128, 0.2)",
    ]);
    const gray = (value) => {
      if (!value || value === "none" || value === "transparent") return true;
      if (value === "rgba(0, 0, 0, 0)") return true;
      const values = [...value.matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)];
      return values.every((match) => {
        const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])];
        return (
          (r === g && g === b) ||
          (r === 142 && g === 142 && b === 147) ||
          (r === 229 && g === 229 && b === 234) ||
          (r === 209 && g === 209 && b === 214) ||
          (r === 199 && g === 199 && b === 204) ||
          (r === 247 && g === 247 && b === 248) ||
          (r === 118 && g === 118 && b === 128)
        );
      });
    };
    const allowedChromatic = (element, value) =>
      contentColored(element) ||
      value === systemRed ||
      (element.closest(
        ".today-return, .day-today, .day-selected, .color-row-check",
      ) &&
        value === systemRed);
    const properties = [
      "color",
      "backgroundColor",
      "borderTopColor",
      "borderRightColor",
      "borderBottomColor",
      "borderLeftColor",
      "outlineColor",
      "boxShadow",
    ];
    const chromaticFailures = [];
    const backgroundFailures = [];
    for (const element of document.querySelectorAll("*")) {
      if (!visible(element)) continue;
      const style = getComputedStyle(element);
      for (const property of properties) {
        const value = style[property];
        if (
          !gray(value) &&
          !systemNeutrals.has(value) &&
          !allowedChromatic(element, value)
        ) {
          chromaticFailures.push({
            selector: `${element.tagName}.${String(element.className || "")}`,
            property,
            value,
          });
        }
      }
      if (!contentColored(element)) {
        const background = style.backgroundColor;
        const allowedGrayBackground =
          background === "rgb(217, 217, 217)" ||
          background === "rgb(247, 247, 248)" ||
          background === "rgb(242, 242, 247)" ||
          background === "rgba(118, 118, 128, 0.2)" ||
          element.matches(
            ".sheet-handle, .empty-mark span, .mode-button.is-selected",
          );
        if (
          background !== "rgb(255, 255, 255)" &&
          background !== "rgba(0, 0, 0, 0)" &&
          !allowedGrayBackground &&
          background !== systemRed
        ) {
          backgroundFailures.push({
            selector: `${element.tagName}.${String(element.className || "")}`,
            background,
          });
        }
      }
    }

    const textFailures = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue?.trim();
      if (!value) continue;
      const parent = node.parentElement;
      if (!parent || !visible(parent) || contentColored(parent)) continue;
      const color = getComputedStyle(parent).color;
      if (color === "rgb(0, 0, 0)") continue;
      if (parent.closest(".day-outside, .month-step") && color === "rgb(142, 142, 147)") {
        continue;
      }
      if (
        parent.closest(".today-return, .color-row-check") &&
        color === systemRed
      ) {
        continue;
      }
      if (
        parent.closest(".day-today, .day-selected") &&
        color === "rgb(255, 255, 255)"
      ) {
        continue;
      }
      textFailures.push({
        text: value.slice(0, 24),
        selector: `${parent.tagName}.${String(parent.className || "")}`,
        color,
      });
    }
    return { chromaticFailures, backgroundFailures, textFailures };
  });
  assert.deepEqual(
    audit,
    { chromaticFailures: [], backgroundFailures: [], textFailures: [] },
    `${state} iPhone Calendar color audit failed: ${JSON.stringify(audit)}`,
  );
};

const assertRedesignedState = async (page, state) => {
  await assertAppleTheme(page, state);
  if ((await page.locator(".calendar-header").count()) > 0) {
    assert.equal(await page.locator(".calendar-header").evaluate((el) => getComputedStyle(el).borderBottomWidth), "0px");
    const header = await page.evaluate(() => {
      const year = document.querySelector(".year-title");
      const toolbar = document.querySelector(".calendar-toolbar");
      const today = document.querySelector(".today-return");
      const grid = document.querySelector(".calendar-grid");
      const tab = document.querySelector(".section-tab");
      const active = document.querySelector(".section-tab.is-active");
      const weekend = document.querySelector(".day-weekend");
      const normal = [...document.querySelectorAll(".day-cell:not(.day-weekend)")][0];
      const todayNumber = document.querySelector(".day-today .day-number");
      const todayNumberStyle = todayNumber ? getComputedStyle(todayNumber) : null;
      const weekday = document.querySelector(".weekdays");
      const firstWeek = document.querySelector(".calendar-week");
      const lastWeek = document.querySelector(".calendar-week:last-child");
      const sampleDay = document.querySelector(".day-cell");
      const sampleNumber = sampleDay?.querySelector(".day-number");
      const sampleDayRect = sampleDay?.getBoundingClientRect();
      const sampleNumberRect = sampleNumber?.getBoundingClientRect();
      const gridRect = grid?.getBoundingClientRect();
      const weekdayRect = weekday?.getBoundingClientRect();
      const toolbarRect = toolbar?.getBoundingClientRect();
      const settingsButton = document.querySelector('[data-action="open-settings"]');
      const settingsRect = settingsButton?.getBoundingClientRect();
      const settingsIcon = settingsButton?.querySelector("img.settings-icon");
      const settingsIconRect = settingsIcon?.getBoundingClientRect();
      const todayRect = today?.getBoundingClientRect();
      const monthTitle = document.querySelector(".month-title")?.getBoundingClientRect();
      return {
        yearText: year?.textContent?.trim(),
        yearAbove: year.getBoundingClientRect().bottom <= toolbar.getBoundingClientRect().top + 1,
        todayColor: today ? getComputedStyle(today).color : "",
        gridTop: grid ? getComputedStyle(grid).borderTopColor : "",
        gridLeft: grid ? getComputedStyle(grid).borderLeftColor : "",
        gridTopWidth: grid ? getComputedStyle(grid).borderTopWidth : "",
        gridLeftWidth: grid ? getComputedStyle(grid).borderLeftWidth : "",
        gridLeft: gridRect?.left ?? -1,
        gridRight: gridRect?.right ?? -1,
        weekdayLeft: weekdayRect?.left ?? -1,
        weekdayRight: weekdayRect?.right ?? -1,
        weekdayBorder: weekday ? getComputedStyle(weekday).borderBottomColor : "",
        firstWeekBorder: firstWeek ? getComputedStyle(firstWeek).borderBottomWidth : "",
        firstWeekBorderColor: firstWeek ? getComputedStyle(firstWeek).borderBottomColor : "",
        lastWeekBorder: lastWeek ? getComputedStyle(lastWeek).borderBottomWidth : "",
        dayRightBorder: sampleDay ? getComputedStyle(sampleDay).borderRightWidth : "",
        dayBottomBorder: sampleDay ? getComputedStyle(sampleDay).borderBottomWidth : "",
        numberFontWeight: sampleNumber ? getComputedStyle(sampleNumber).fontWeight : "",
        numberVariant: sampleNumber ? getComputedStyle(sampleNumber).fontVariantNumeric : "",
        numberCentered: sampleDayRect && sampleNumberRect
          ? Math.abs(
              sampleDayRect.left + sampleDayRect.width / 2 -
                (sampleNumberRect.left + sampleNumberRect.width / 2),
            )
          : 99,
        tabBackground: tab ? getComputedStyle(tab, "::before").backgroundColor : "",
        tabBorder: tab ? getComputedStyle(tab, "::before").borderTopColor : "",
        activeBackground: active ? getComputedStyle(active, "::before").backgroundColor : "",
        activeColor: active ? getComputedStyle(active).color : "",
        weekendBackground: weekend ? getComputedStyle(weekend).backgroundColor : "",
        normalBackground: normal ? getComputedStyle(normal).backgroundColor : "",
        chipMarkers: [...document.querySelectorAll(".record-chip .chip-marker")].filter(
          (marker) => getComputedStyle(marker).display !== "none",
        ).length,
        font: getComputedStyle(document.body).fontFamily,
        todayNumberBackground: todayNumberStyle?.backgroundColor ?? "",
        todayNumberColor: todayNumberStyle?.color ?? "",
        todayNumberRadius: todayNumberStyle?.borderTopLeftRadius ?? "",
        toolbarWidth: toolbarRect?.width ?? 0,
        settingsLeft: settingsRect?.left ?? 0,
        todayRight: todayRect?.right ?? 0,
        monthCenter: monthTitle ? monthTitle.left + monthTitle.width / 2 : 0,
        viewportWidth: window.innerWidth,
        settingsIconCount: document.querySelectorAll("img.settings-icon").length,
        settingsButtonHasSvg: Boolean(settingsButton?.querySelector("svg")),
        settingsIconSize: settingsIconRect
          ? `${settingsIconRect.width}x${settingsIconRect.height}`
          : "",
        settingsButtonSize: settingsRect
          ? `${settingsRect.width}x${settingsRect.height}`
          : "",
        settingsIconCentered:
          settingsIconRect && settingsRect
            ? Math.abs(
                settingsRect.left + settingsRect.width / 2 -
                  (settingsIconRect.left + settingsIconRect.width / 2),
              ) <= 0.5 &&
              Math.abs(
                settingsRect.top + settingsRect.height / 2 -
                  (settingsIconRect.top + settingsIconRect.height / 2),
              ) <= 0.5
            : false,
        settingsIconLoaded: Boolean(
          settingsIcon?.complete &&
            settingsIcon.naturalWidth === 1024 &&
            settingsIcon.naturalHeight === 1024,
        ),
        settingsIconBackground: settingsIcon
          ? getComputedStyle(settingsIcon).backgroundColor
          : "",
        otherNavStillSvg: Boolean(
          document.querySelector('[data-action="previous-month"] svg') &&
            document.querySelector('[data-action="next-month"] svg'),
        ),
        yearFont: parseFloat(year ? getComputedStyle(year).fontSize : "0"),
        monthFont: parseFloat(
          document.querySelector(".month-title")
            ? getComputedStyle(document.querySelector(".month-title")).fontSize
            : "0",
        ),
        tabFont: parseFloat(tab ? getComputedStyle(tab).fontSize : "0"),
        weekdayFont: parseFloat(
          document.querySelector(".weekdays")
            ? getComputedStyle(document.querySelector(".weekdays")).fontSize
            : "0",
        ),
        dayFont: parseFloat(sampleNumber ? getComputedStyle(sampleNumber).fontSize : "0"),
        chipFont: parseFloat(
          document.querySelector(".record-chip")
            ? getComputedStyle(document.querySelector(".record-chip")).fontSize
            : "0",
        ),
      };
    });
    assert.match(header.yearText, /^\d{4}年$/);
    assert.equal(header.yearAbove, true);
    assert.equal(header.todayColor, "rgb(255, 59, 48)");
    assert.equal(header.gridTopWidth, "0px");
    assert.equal(header.gridLeftWidth, "0px");
    assert.equal(header.gridLeft, 0);
    assert.equal(header.gridRight, header.viewportWidth);
    assert.equal(header.weekdayLeft, 0);
    assert.equal(header.weekdayRight, header.viewportWidth);
    assert.equal(header.weekdayBorder, "rgb(209, 209, 214)");
    assert.equal(header.firstWeekBorder, "1px");
    assert.equal(header.firstWeekBorderColor, "rgb(229, 229, 234)");
    assert.ok(
      header.lastWeekBorder === "0px" || header.lastWeekBorder === "0px 0px 0px",
    );
    assert.equal(header.dayRightBorder, "0px");
    assert.equal(header.dayBottomBorder, "0px");
    assert.equal(header.numberFontWeight, "650");
    assert.match(header.numberVariant, /tabular-nums/);
    assert.ok(header.numberCentered <= 1);
    assert.equal(header.chipMarkers, 0);
    assert.match(header.font, /^-apple-system,\s*BlinkMacSystemFont/);
    assert.ok(header.toolbarWidth >= header.viewportWidth - 21);
    assert.ok(header.settingsLeft <= 12);
    assert.ok(header.todayRight >= header.viewportWidth - 12);
    assert.ok(Math.abs(header.monthCenter - header.viewportWidth / 2) <= 2);
    assert.equal(header.settingsIconCount, 1);
    assert.equal(header.settingsButtonHasSvg, false);
    assert.equal(header.settingsIconSize, "21x21");
    assert.equal(header.settingsButtonSize, "44x44");
    assert.equal(header.settingsIconCentered, true);
    assert.equal(header.settingsIconLoaded, true);
    assert.equal(header.settingsIconBackground, "rgba(0, 0, 0, 0)");
    assert.equal(header.otherNavStillSvg, true);
    assert.ok(header.yearFont >= 17, `Year font is too small: ${header.yearFont}`);
    assert.ok(header.monthFont >= 20, `Month font is too small: ${header.monthFont}`);
    if (header.tabFont) assert.ok(header.tabFont >= 13.5);
    assert.ok(header.weekdayFont >= 12.5);
    assert.ok(header.dayFont >= 18);
    if (header.chipFont) assert.ok(header.chipFont >= 9.8);
    if (header.todayNumberBackground) {
      assert.equal(header.todayNumberBackground, "rgb(255, 59, 48)");
      assert.equal(header.todayNumberColor, "rgb(255, 255, 255)");
      assert.equal(header.todayNumberRadius, "8px");
    }
    if (header.activeBackground) {
      assert.equal(header.activeBackground, "rgb(217, 217, 217)");
      assert.equal(header.activeColor, "rgb(0, 0, 0)");
    }
    if (header.normalBackground && header.weekendBackground) {
      assert.equal(header.normalBackground, "rgb(255, 255, 255)");
      assert.equal(header.weekendBackground, "rgb(255, 255, 255)");
    }
  }
  if ((await page.locator(".bottom-sheet").count()) > 0) {
    assert.equal(await page.locator(".calendar-grid").count(), 1);
    const sheet = await page.locator(".bottom-sheet").evaluate((el) => ({
      background: getComputedStyle(el).backgroundColor,
      border: getComputedStyle(el).borderTopColor,
      backdrop: getComputedStyle(document.querySelector(".modal-backdrop")).backgroundColor,
    }));
    assert.equal(sheet.background, "rgb(255, 255, 255)");
    assert.equal(sheet.border, "rgb(209, 209, 214)");
    assert.equal(sheet.backdrop, "rgba(118, 118, 128, 0.2)");
  }
};

rmSync(artifacts, { recursive: true, force: true });
mkdirSync(artifacts, { recursive: true });

const server = spawn(process.execPath, ["scripts/dev-server.mjs"], {
  cwd: root,
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stderr.on("data", (chunk) => process.stderr.write(chunk));

const waitForServer = async () => {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {
      // The server is still building or starting.
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  throw new Error("Local preview server did not start.");
};

const consoleErrors = [];
let browser;
let context;

const clickAction = async (page, action, extra = "") => {
  await page.locator(`[data-action="${action}"]${extra}`).first().click();
};

const switchSection = async (page, name) => {
  await page.locator(".section-tab").filter({ hasText: name }).click();
  await page.waitForTimeout(40);
};

const prepareScreenshot = async (page) => {
  await page.evaluate(() => document.querySelector("#toast-root")?.replaceChildren());
  await page.waitForTimeout(220);
};

const captureEditorIdentity = async (page) => {
  await page.waitForTimeout(260);
  const selectors = {
    layer: ".editor-layer",
    modal: ".editor-modal",
    header: ".editor-header",
    body: ".editor-body",
    footer: ".editor-footer",
  };
  const nodes = {};
  for (const [name, selector] of Object.entries(selectors)) {
    nodes[name] = await page.locator(selector).elementHandle();
  }
  const box = await page.locator(".editor-modal").boundingBox();
  return { nodes, top: box.y, height: box.height };
};

const assertEditorIdentity = async (page, snapshot, message) => {
  for (const [name, handle] of Object.entries(snapshot.nodes)) {
    assert.equal(
      await handle.evaluate((node) => node.isConnected),
      true,
      `${message}: ${name} was replaced`,
    );
  }
  assert.equal(await page.locator(".editor-layer.is-entering").count(), 0, `${message}: entrance replayed`);
  const box = await page.locator(".editor-modal").boundingBox();
  assert.ok(Math.abs(box.y - snapshot.top) <= 0.5, `${message}: modal top moved`);
  assert.ok(Math.abs(box.height - snapshot.height) <= 0.5, `${message}: modal height changed`);
};

const createSection = async (page, options) => {
  await clickAction(page, "create-section");
  await page.locator("#section-name").fill(options.name);
  if (options.customColor) {
    await page
      .locator('[data-action="open-custom-color"][data-color-action="pick-section-color"]')
      .click();
    await page.locator(".custom-color-dialog").waitFor();
    assert.equal(await page.locator(".custom-color-dialog h2").innerText(), "颜色");
    assert.equal(await page.locator(".custom-color-dialog").getAttribute("role"), "dialog");
    await page.locator('.custom-color-swatch[data-color="#FF3B30"]').click();
    await page.locator('.custom-color-swatch[data-color="#34C759"]').click();
    await page.locator(`.custom-color-swatch[data-color="${options.customColor}"]`).click();
    assert.equal(await page.locator(".custom-color-dialog").count(), 1);
    assert.equal(await page.locator(".custom-color-swatch.is-selected").count(), 1);
    assert.equal(
      await page.locator(".custom-color-swatch.is-selected").getAttribute("data-color"),
      options.customColor,
    );
    const liveCustomTrigger = page.locator(
      '[data-action="open-custom-color"][data-color-action="pick-section-color"]',
    );
    assert.equal(await liveCustomTrigger.evaluate((el) => el.classList.contains("is-selected")), true);
    assert.equal(
      await liveCustomTrigger.locator(".color-row-swatch").evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      ),
      "rgb(0, 122, 255)",
    );
    assert.equal(await liveCustomTrigger.locator(".color-row-check").innerText(), "✓");
    await prepareScreenshot(page);
    await page.screenshot({ path: resolve(artifacts, "custom-color.png") });
    await page.locator('.custom-color-header [data-action="close-custom-color"]').click();
    await page.locator(".custom-color-dialog").waitFor({ state: "detached" });
    const sectionColorList = page.locator(
      '.color-list:has([data-action="open-custom-color"][data-color-action="pick-section-color"])',
    );
    assert.equal(await sectionColorList.locator(".color-row-custom.is-selected").count(), 1);
    assert.equal(
      await sectionColorList.locator(".color-row-custom .color-row-swatch").evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      ),
      "rgb(0, 122, 255)",
    );
  } else {
    await page
      .locator(
        `[data-action="pick-section-color"][data-color="${options.color}"]`,
      )
      .click();
  }
  if (options.mode !== "subcategories") {
    await page
      .locator(`[data-action="pick-mode"][data-mode="${options.mode}"]`)
      .click();
  }
  if (options.mode === "quantity") {
    await page.locator("#quantity-unit").fill(options.unit);
  }
  if (options.mode === "duration" && options.durationUnit === "hours") {
    await page
      .locator('[data-action="pick-duration-unit"][data-unit="hours"]')
      .click();
  }
  if (options.mode === "subcategories") {
    for (let index = 0; index < options.subcategories.length; index += 1) {
      const item = options.subcategories[index];
      if (index > 0) {
        await clickAction(page, "add-draft-subcategory");
      }
      const card = page.locator(".subcategory-edit-card");
      await card.locator("input[data-draft-sub-name]").fill(item.name);
      await card
        .locator(
          `[data-action="pick-draft-sub-color"][data-color="${item.color}"]`,
        )
        .click();
      await clickAction(page, "finish-draft-subcategory");
    }
  }
  assert.equal(await page.locator(".field-help").count(), 0);
  assert.doesNotMatch(
    await page.locator(".editor-modal").innerText(),
    /每天可以选择多个|记录时仍可选择|每天都可直接填写/,
  );
  await clickAction(page, "save-section");
  await page.locator(".editor-modal").waitFor({ state: "detached" });
};

const confirmVisible = async (page) => {
  const confirm = page.locator(".confirm-card");
  await confirm.waitFor();
  await confirm.locator('[data-confirm-result="confirm"]').click();
  await page.locator(".confirm-card").waitFor({ state: "detached" });
  await page.waitForTimeout(150);
};

const deleteEverySection = async (page) => {
  while ((await page.locator(".section-row").count()) > 0) {
    await page.locator('[data-action="delete-section"]').first().click();
    const confirm = page.locator(".confirm-card");
    await confirm.waitFor();
    const text = await confirm.innerText();
    assert.match(text, /同时删除该板块.*相关历史记录/);
    await assertRedesignedState(page, "delete confirmation");
    await confirm.locator('[data-confirm-result="confirm"]').click();
    await confirm.waitFor({ state: "detached" });
    await page.waitForTimeout(150);
  }
  await page.locator(".settings-empty").waitFor();
};

const assertCalendarLayout = async (page, expectedWidth = 390, expectedHeight = 844) => {
  const report = await page.evaluate(() => {
    const weekRows = [...document.querySelectorAll(".calendar-week")];
    const firstRow = weekRows[0];
    const cells = [...firstRow.querySelectorAll(".day-cell")];
    const xPositions = cells.map((cell) => Math.round(cell.getBoundingClientRect().x));
    const chips = [...document.querySelectorAll(".record-chip")];
    const chipMetrics = chips.map((chip) => {
      const text = chip.querySelector(".chip-text");
      const chipRect = chip.getBoundingClientRect();
      const textRect = text.getBoundingClientRect();
      const style = getComputedStyle(text);
      const chipStyle = getComputedStyle(chip);
      return {
        text: text.textContent,
        width: chipRect.width,
        height: chipRect.height,
        fullyInside:
          textRect.left >= chipRect.left - 0.5 &&
          textRect.right <= chipRect.right + 0.5 &&
          textRect.bottom <= chipRect.bottom + 0.5,
        overflow: style.overflow,
        textOverflow: style.textOverflow,
        whiteSpace: style.whiteSpace,
        borderRadius: chipStyle.borderTopLeftRadius,
        leftBorder: chipStyle.borderLeftWidth,
        markerCount: chip.querySelectorAll(".chip-marker").length,
      };
    });
    const interactive = [...document.querySelectorAll("button, input:not([type=hidden])")]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
      })
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          label:
            element.getAttribute("aria-label") ||
            element.textContent?.trim().slice(0, 20) ||
            element.tagName,
          width: rect.width,
          height: rect.height,
        };
      });
    const grid = document.querySelector(".calendar-grid").getBoundingClientRect();
    const footnote = document.querySelector(".calendar-footnote").getBoundingClientRect();
    return {
      viewport: { width: innerWidth, height: innerHeight },
      documentWidth: document.documentElement.scrollWidth,
      columnCount: xPositions.length,
      uniqueColumns: new Set(xPositions).size,
      weekRowHeights: weekRows.map((row) => row.getBoundingClientRect().height),
      chipMetrics,
      gridBottom: grid.bottom,
      footnoteTop: footnote.top,
      footnoteBottom: footnote.bottom,
      viewportBottom: window.innerHeight,
      undersized: interactive.filter(
        (item) => item.width < 43.5 || item.height < 43.5,
      ),
    };
  });
  assert.equal(report.viewport.width, expectedWidth);
  assert.equal(report.viewport.height, expectedHeight);
  assert.ok(report.documentWidth <= report.viewport.width);
  assert.equal(report.columnCount, 7);
  assert.equal(report.uniqueColumns, 7);
  assert.ok(report.weekRowHeights.length === 5 || report.weekRowHeights.length === 6);
  assert.ok(
    Math.max(...report.weekRowHeights) - Math.min(...report.weekRowHeights) <= 1.5,
    `Calendar rows were not evenly stretched: ${report.weekRowHeights.join(", ")}`,
  );
  assert.ok(report.footnoteTop - report.gridBottom <= 1.5);
  assert.ok(report.viewportBottom - report.footnoteBottom <= 12);
  assert.ok(report.footnoteBottom <= report.viewportBottom);
  assert.deepEqual(report.undersized, []);
  for (const chip of report.chipMetrics) {
    assert.equal(chip.fullyInside, true, `${chip.text} was clipped`);
    assert.notEqual(chip.overflow, "hidden");
    assert.notEqual(chip.textOverflow, "ellipsis");
    assert.notEqual(chip.whiteSpace, "nowrap");
    assert.equal(chip.borderRadius, "8px");
    assert.equal(chip.leftBorder, "0px");
    assert.equal(chip.markerCount, 0);
  }
};

const main = async () => {
  await waitForServer();
  browser = await chromium.launch({
    executablePath: edgePath,
    headless: true,
    args: ["--disable-gpu", "--no-first-run"],
  });
  context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".calendar-header").waitFor();
  assert.equal(await page.locator(".settings-page").count(), 0);
  assert.match(await page.locator(".empty-callout").innerText(), /创建第一个板块/);
  assert.equal(await page.locator(".calendar-week").first().locator(".day-cell").count(), 7);
  assert.equal(await page.locator(".calendar-footnote").innerText(), "轻点日期补记或修改");
  await assertRedesignedState(page, "empty calendar");

  await clickAction(page, "first-section");
  assert.equal(await page.locator("#section-name").getAttribute("placeholder"), null);
  await assertRedesignedState(page, "section editor");
  const firstEditorIdentity = await captureEditorIdentity(page);
  assert.deepEqual(
    await page.locator(".color-list").first().locator(".color-row").evaluateAll((rows) =>
      rows.map((row) => ({
        name: row.querySelector(".color-row-name")?.textContent?.trim(),
        height: Math.round(row.getBoundingClientRect().height),
      })),
    ),
    [
      { name: "红色", height: 54 },
      { name: "橙色", height: 54 },
      { name: "黄色", height: 54 },
      { name: "绿色", height: 54 },
      { name: "蓝色", height: 54 },
      { name: "紫色", height: 54 },
      { name: "褐色", height: 54 },
      { name: "自定义…", height: 54 },
    ],
  );
  assert.equal(
    await page.locator(".color-list").first().locator(".color-row-swatch").nth(0).evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(251, 42, 104)",
  );
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "color-list.png") });
  await page.locator("#section-name").fill("护肤");
  await page
    .locator('[data-action="pick-section-color"][data-color="#66D83B"]')
    .click();
  await assertEditorIdentity(page, firstEditorIdentity, "standard section color");
  let card = page.locator(".subcategory-edit-card");
  await card.locator("input[data-draft-sub-name]").fill("基础护肤");
  await card
    .locator('[data-action="pick-draft-sub-color"][data-color="#FB2A68"]')
    .click();
  await assertEditorIdentity(page, firstEditorIdentity, "standard subcategory color");
  await clickAction(page, "finish-draft-subcategory");
  await assertEditorIdentity(page, firstEditorIdentity, "finish subcategory");
  await clickAction(page, "add-draft-subcategory");
  await assertEditorIdentity(page, firstEditorIdentity, "add subcategory");
  card = page.locator(".subcategory-edit-card");
  await card.locator("input[data-draft-sub-name]").fill("面膜");
  await card
    .locator('[data-action="open-custom-color"][data-color-action="pick-draft-sub-color"]')
    .click();
  await page.locator('.custom-color-swatch[data-color="#5856D6"]').click();
  const maskCustomTrigger = card.locator(
    '[data-action="open-custom-color"][data-color-action="pick-draft-sub-color"]',
  );
  assert.equal(await maskCustomTrigger.evaluate((el) => el.classList.contains("is-selected")), true);
  assert.equal(
    await maskCustomTrigger.locator(".color-row-swatch").evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    ),
    "rgb(88, 86, 214)",
  );
  assert.equal(await maskCustomTrigger.locator(".color-row-check").innerText(), "✓");
  await page.locator('.custom-color-header [data-action="close-custom-color"]').click();
  await page.locator(".custom-color-dialog").waitFor({ state: "detached" });
  await assertEditorIdentity(page, firstEditorIdentity, "custom subcategory color");
  assert.equal(
    await card.locator(".color-row-custom .color-row-swatch").evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    ),
    "rgb(88, 86, 214)",
  );
  await clickAction(page, "finish-draft-subcategory");
  await assertEditorIdentity(page, firstEditorIdentity, "finish custom subcategory");
  assert.equal(await page.locator(".field-help").count(), 0);
  assert.doesNotMatch(await page.locator(".editor-modal").innerText(), /每天可以选择多个/);
  await clickAction(page, "save-section");
  await page.locator(".editor-modal").waitFor({ state: "detached" });

  await createSection(page, {
    name: "饮水",
    color: "#1CADF5",
    customColor: "#007AFF",
    mode: "quantity",
    unit: "杯",
  });
  await createSection(page, {
    name: "阅读",
    color: "#1CADF5",
    mode: "duration",
    durationUnit: "hours",
  });
  assert.equal(await page.locator(".section-row").count(), 3);
  assert.match(await page.locator(".section-list").innerText(), /护肤[\s\S]*饮水[\s\S]*阅读/);
  assert.doesNotMatch(
    await page.locator(".settings-content").innerText(),
    /颜色只用来区分内容/,
  );
  await assertRedesignedState(page, "settings");
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "settings.png"), fullPage: true });

  await clickAction(page, "close-settings");
  assert.equal(await page.locator(".section-tab").count(), 3);
  await switchSection(page, "护肤");
  assert.match(await page.locator(".section-tab.is-active").innerText(), /护肤/);
  await page.evaluate(() => document.documentElement.classList.add("test-wide-tabs"));
  const wideTabsStyle = await page.addStyleTag({
    content: ".test-wide-tabs .section-tabs { min-width: 900px !important; }",
  });
  const topBarScrollBeforeSheet = await page
    .locator(".section-switcher")
    .first()
    .evaluate((element) => {
      element.scrollLeft = 120;
      return element.scrollLeft;
    });
  assert.ok(topBarScrollBeforeSheet > 0);
  const calendarScrollBeforeSheet = await page
    .locator(".calendar-scroll")
    .evaluate((el) => el.scrollTop);
  await page.locator('[data-action="open-day"][data-date="2026-12-16"]').click();
  await page.locator(".bottom-sheet").waitFor();
  assert.ok(
    Math.abs(
      (await page.locator(".section-switcher").first().evaluate((element) => element.scrollLeft)) -
        topBarScrollBeforeSheet,
    ) <= 1,
  );
  assert.equal(await page.locator(".sheet-section-switcher").count(), 0);
  assert.doesNotMatch(await page.locator(".bottom-sheet").innerText(), /饮水|阅读/);
  assert.equal(await page.locator(".record-group").count(), 1);
  assert.equal(await page.locator("[data-record-quantity]").count(), 0);
  assert.equal(await page.locator("[data-record-hours]").count(), 0);
  await page.waitForTimeout(240);
  const skinSheet = await page.locator(".bottom-sheet").elementHandle();
  const skinSheetTop = (await page.locator(".bottom-sheet").boundingBox()).y;
  await page.getByRole("button", { name: "基础护肤", exact: true }).click();
  await page.getByRole("button", { name: "面膜", exact: true }).click();
  await page.waitForTimeout(220);
  assert.equal(await skinSheet.evaluate((node) => node.isConnected), true);
  assert.ok(Math.abs((await page.locator(".bottom-sheet").boundingBox()).y - skinSheetTop) <= 0.5);
  assert.ok(
    Math.abs(
      (await page.locator(".section-switcher").first().evaluate((element) => element.scrollLeft)) -
        topBarScrollBeforeSheet,
    ) <= 1,
  );
  await page.locator(".section-switcher").first().evaluate((element) => {
    element.scrollLeft = 0;
  });
  const selectedChoiceColors = await page
    .locator(".subcategory-choice.is-selected")
    .evaluateAll((items) =>
      items.map((item) => ({
        text: item.textContent.trim(),
        background: getComputedStyle(item).backgroundColor,
        color: getComputedStyle(item).color,
        radius: getComputedStyle(item).borderTopLeftRadius,
        markers: item.querySelectorAll(".chip-marker").length,
      })),
    );
  assert.equal(
    await page.locator(".calendar-scroll").evaluate((el) => el.scrollTop),
    calendarScrollBeforeSheet,
  );
  await assertRedesignedState(page, "date sheet");
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "date-sheet.png") });
  await page.locator('.sheet-header [data-action="close-sheet"]').click();
  await page.locator(".bottom-sheet").waitFor({ state: "detached" });
  await wideTabsStyle.evaluate((element) => element.remove());
  await page.evaluate(() => document.documentElement.classList.remove("test-wide-tabs"));
  let todayCellText = await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText();
  assert.match(todayCellText, /基础护肤/);
  assert.match(todayCellText, /面膜/);
  assert.doesNotMatch(todayCellText, /饮水|阅读|1500ml/);
  const calendarChipColors = await page
    .locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip')
    .evaluateAll((items) =>
      items.map((item) => ({
        text: item.textContent.trim(),
        background: getComputedStyle(item).backgroundColor,
        color: getComputedStyle(item).color,
        radius: getComputedStyle(item).borderTopLeftRadius,
        markers: item.querySelectorAll(".chip-marker").length,
      })),
    );
  assert.deepEqual(calendarChipColors, selectedChoiceColors);
  assert.deepEqual(
    calendarChipColors.map((chip) => chip.background),
    ["rgb(254, 204, 219)", "rgb(215, 214, 245)"],
  );
  await assertCalendarLayout(page);
  await assertRedesignedState(page, "section calendar");
  assert.equal(await page.locator(".calendar-footnote").innerText(), "轻点日期补记或修改");
  assert.doesNotMatch(
    await page.locator(".calendar-content").innerText(),
    /这里是|轻点任意日期/,
  );
  const tabStyles = await page.locator(".section-tab").evaluateAll((tabs) =>
    tabs.map((tab) => {
      const style = getComputedStyle(tab);
      const face = getComputedStyle(tab, "::before");
      return {
        active: tab.classList.contains("is-active"),
        visualHeight: tab.getBoundingClientRect().height - 10,
        background: face.backgroundColor,
        color: style.color,
        border: face.borderTopColor,
      };
    }),
  );
  for (const tab of tabStyles) {
    assert.equal(tab.visualHeight, 34);
    assert.equal(tab.color, "rgb(0, 0, 0)");
    assert.equal(tab.border, tab.active ? "rgb(199, 199, 204)" : "rgb(209, 209, 214)");
    assert.equal(
      tab.background,
      tab.active ? "rgb(217, 217, 217)" : "rgb(255, 255, 255)",
    );
  }
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "calendar-skin.png") });
  assert.deepEqual(
    await page.locator(".weekdays span").allInnerTexts(),
    ["一", "二", "三", "四", "五", "六", "日"],
  );
  for (let step = 0; step < 4; step += 1) {
    await clickAction(page, "previous-month");
  }
  assert.equal(await page.locator(".year-title").innerText(), "2026年");
  assert.equal(await page.locator(".month-title").innerText(), "8月");
  assert.equal(await page.locator(".calendar-week").count(), 6);
  await assertCalendarLayout(page);
  await assertRedesignedState(page, "six-row calendar");
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "calendar-six-row.png") });
  await clickAction(page, "go-today");
  assert.equal(await page.locator(".section-tab.is-active").innerText(), "护肤");
  await page.locator('[data-action="open-day"][data-date="2026-12-16"]').click();
  assert.equal(
    await page.locator('.day-selected[data-date="2026-12-16"] .day-number').evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    ),
    "rgb(255, 59, 48)",
  );
  await page.locator('.sheet-header [data-action="close-sheet"]').click();
  await page.locator(".bottom-sheet").waitFor({ state: "detached" });

  await switchSection(page, "饮水");
  assert.match(await page.locator(".section-tab.is-active").innerText(), /饮水/);
  await page.locator('[data-action="open-day"][data-date="2026-12-16"]').click();
  assert.equal(await page.locator(".record-group").count(), 1);
  assert.equal(await page.locator(".subcategory-choice").count(), 0);
  await page.waitForTimeout(240);
  const quantitySheet = await page.locator(".bottom-sheet").elementHandle();
  const quantitySheetTop = (await page.locator(".bottom-sheet").boundingBox()).y;
  let quantityGroup = page.locator(".record-group");
  await quantityGroup.locator("[data-record-quantity]").fill("8");
  await quantityGroup.locator("[data-record-quantity]").press("Tab");
  await page.waitForTimeout(140);
  quantityGroup = page.locator(".record-group");
  await quantityGroup.locator("[data-record-quantity]").fill("1500");
  await quantityGroup.locator("[data-record-unit]").click();
  await page.waitForTimeout(120);
  quantityGroup = page.locator(".record-group");
  await quantityGroup.locator("[data-record-unit]").fill("ml");
  await quantityGroup.locator("[data-record-unit]").press("Tab");
  await page.waitForTimeout(160);
  assert.equal(await quantitySheet.evaluate((node) => node.isConnected), true);
  assert.ok(Math.abs((await page.locator(".bottom-sheet").boundingBox()).y - quantitySheetTop) <= 0.5);
  await quantityGroup.locator('[data-action="clear-entry"]').click();
  let confirm = page.locator(".confirm-card");
  assert.match(await confirm.innerText(), /清除 2026年12月16日「饮水」的记录/);
  await confirm.locator('[data-confirm-result="cancel"]').click();
  assert.equal(await page.locator(".record-group [data-record-quantity]").inputValue(), "1500");
  await page.locator('.record-group [data-action="clear-entry"]').click();
  await confirmVisible(page);
  await page.locator('.record-group [data-action="clear-entry"]').waitFor({ state: "detached" });
  assert.equal(await quantitySheet.evaluate((node) => node.isConnected), true);
  assert.ok(Math.abs((await page.locator(".bottom-sheet").boundingBox()).y - quantitySheetTop) <= 0.5);
  quantityGroup = page.locator(".record-group");
  await quantityGroup.locator("[data-record-quantity]").fill("1500");
  await quantityGroup.locator("[data-record-unit]").click();
  await page.waitForTimeout(120);
  quantityGroup = page.locator(".record-group");
  await quantityGroup.locator("[data-record-unit]").fill("ml");
  await quantityGroup.locator("[data-record-unit]").press("Tab");
  await page.waitForTimeout(160);
  await page.locator('.sheet-header [data-action="close-sheet"]').click();
  await page.locator(".bottom-sheet").waitFor({ state: "detached" });
  todayCellText = await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText();
  assert.match(todayCellText, /1500ml/);
  assert.doesNotMatch(todayCellText, /饮水 1500ml/);
  assert.doesNotMatch(todayCellText, /基础护肤|面膜|阅读/);

  await switchSection(page, "阅读");
  await page.locator('[data-action="open-day"][data-date="2026-12-16"]').click();
  assert.equal(await page.locator(".record-group").count(), 1);
  assert.equal(await page.locator("[data-record-quantity]").count(), 0);
  assert.equal(await page.locator(".sheet-header .eyebrow").innerText(), "2026年");
  assert.equal(await page.locator(".sheet-header .color-dot").count(), 0);
  assert.doesNotMatch(await page.locator(".sheet-header").innerText(), /阅读|护肤|饮水/);
  await page.waitForTimeout(240);
  const durationSheet = await page.locator(".bottom-sheet").elementHandle();
  const durationSheetTop = (await page.locator(".bottom-sheet").boundingBox()).y;
  let durationGroup = page.locator(".record-group");
  await durationGroup.locator("[data-record-hours]").fill("1");
  await durationGroup.locator("[data-record-minutes]").click();
  await page.waitForTimeout(120);
  assert.equal(await durationSheet.evaluate((node) => node.isConnected), true);
  assert.ok(Math.abs((await page.locator(".bottom-sheet").boundingBox()).y - durationSheetTop) <= 0.5);
  assert.equal(
    await page.locator("[data-record-minutes]").evaluate((input) => input === document.activeElement),
    true,
  );
  durationGroup = page.locator(".record-group");
  assert.equal(await durationGroup.locator("[data-record-minutes]").inputValue(), "");
  await durationGroup.locator("[data-record-minutes]").fill("0");
  await durationGroup.locator("[data-record-hours]").click();
  await page.waitForTimeout(120);
  durationGroup = page.locator(".record-group");
  assert.equal(await durationGroup.locator("[data-record-minutes]").inputValue(), "");
  await durationGroup.locator("[data-record-minutes]").click();
  assert.equal(
    await durationGroup.locator("[data-record-minutes]").evaluate((input) => input === document.activeElement),
    true,
  );
  await durationGroup.locator("[data-record-minutes]").fill("5");
  await durationGroup.locator("[data-record-minutes]").press("Tab");
  await page.waitForTimeout(120);
  durationGroup = page.locator(".record-group");
  await durationGroup.locator("[data-record-minutes]").fill("20");
  await durationGroup.locator("[data-record-minutes]").press("Tab");
  await page.waitForTimeout(160);
  assert.equal(await durationSheet.evaluate((node) => node.isConnected), true);
  assert.ok(Math.abs((await page.locator(".bottom-sheet").boundingBox()).y - durationSheetTop) <= 0.5);
  await page.locator('.sheet-header [data-action="close-sheet"]').click();
  await page.locator(".bottom-sheet").waitFor({ state: "detached" });
  todayCellText = await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText();
  assert.match(todayCellText, /1时20分/);
  assert.doesNotMatch(todayCellText, /阅读 1时20分/);
  assert.doesNotMatch(todayCellText, /基础护肤|面膜|饮水/);
  assert.ok(
    (await page
      .locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip')
      .evaluate((el) => el.getBoundingClientRect().height)) <= 23,
  );
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "calendar-reading.png") });

  await clickAction(page, "next-month");
  assert.equal(await page.locator(".year-title").innerText(), "2027年");
  assert.equal(await page.locator(".month-title").innerText(), "1月");
  await switchSection(page, "护肤");
  assert.equal(await page.locator(".year-title").innerText(), "2026年");
  assert.equal(await page.locator(".month-title").innerText(), "12月");
  assert.match(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /基础护肤/);
  await switchSection(page, "阅读");
  assert.equal(await page.locator(".year-title").innerText(), "2027年");
  assert.equal(await page.locator(".month-title").innerText(), "1月");
  await clickAction(page, "go-today");
  assert.equal(await page.locator(".year-title").innerText(), "2026年");
  assert.equal(await page.locator(".month-title").innerText(), "12月");

  await page.reload({ waitUntil: "networkidle" });
  assert.match(await page.locator(".section-tab.is-active").innerText(), /护肤/);
  const reloadedText = await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText();
  assert.match(reloadedText, /基础护肤/);
  assert.doesNotMatch(reloadedText, /饮水|阅读/);
  await switchSection(page, "饮水");
  assert.match(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /1500ml/);
  assert.doesNotMatch(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /饮水 1500ml/);
  await switchSection(page, "阅读");
  assert.match(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /1时20分/);
  assert.doesNotMatch(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /阅读 1时20分/);

  await clickAction(page, "open-settings");
  const sectionRow = (name) => page.locator(".section-row").filter({ hasText: name });

  const settingsScrollTest = await page.locator(".settings-scroll").evaluate((element) => {
    element.scrollTop = Math.min(230, element.scrollHeight - element.clientHeight);
    return element.scrollTop;
  });
  assert.ok(settingsScrollTest > 40);
  await sectionRow("饮水")
    .locator('[data-action="edit-section"]')
    .evaluate((button) => button.click());
  await page.locator(".editor-modal").waitFor();
  const waterEditorIdentity = await captureEditorIdentity(page);
  assert.equal(
    await page.locator(".settings-scroll").evaluate((element) => element.scrollTop),
    settingsScrollTest,
  );
  const editorScrollTest = await page.locator(".editor-body").evaluate((element) => {
    element.scrollTop = Math.min(150, element.scrollHeight - element.clientHeight);
    return element.scrollTop;
  });
  assert.ok(editorScrollTest > 0);
  const clickModeAndCheckAnchor = async (mode) => {
    const button = page.locator(`[data-action="pick-mode"][data-mode="${mode}"]`);
    const before = (await button.boundingBox()).y;
    await button.evaluate((element) => element.click());
    await page.waitForTimeout(40);
    const after = (await page.locator(`[data-action="pick-mode"][data-mode="${mode}"]`).boundingBox()).y;
    assert.ok(Math.abs(after - before) <= 1, `mode ${mode} moved from ${before} to ${after}`);
    await assertEditorIdentity(page, waterEditorIdentity, `mode ${mode}`);
  };
  await clickModeAndCheckAnchor("duration");
  for (const unit of ["hours", "minutes", "hours"]) {
    const button = page.locator(`[data-action="pick-duration-unit"][data-unit="${unit}"]`);
    const before = (await button.boundingBox()).y;
    await button.evaluate((element) => element.click());
    const after = (await page.locator(`[data-action="pick-duration-unit"][data-unit="${unit}"]`).boundingBox()).y;
    assert.ok(Math.abs(after - before) <= 0.5);
    await assertEditorIdentity(page, waterEditorIdentity, `duration unit ${unit}`);
  }
  await clickModeAndCheckAnchor("subcategories");
  const firstTemporaryInput = page.locator(".subcategory-edit-card input[data-draft-sub-name]");
  await firstTemporaryInput.fill("临时亚类");
  await clickAction(page, "finish-draft-subcategory");
  await assertEditorIdentity(page, waterEditorIdentity, "finish temporary subcategory");
  await clickAction(page, "add-draft-subcategory");
  await page.locator(".subcategory-edit-card input[data-draft-sub-name]").fill("待移除");
  await assertEditorIdentity(page, waterEditorIdentity, "add temporary subcategory");
  await page
    .locator('.subcategory-edit-card [data-action="remove-draft-subcategory"]')
    .click();
  await assertEditorIdentity(page, waterEditorIdentity, "remove new subcategory");
  await page
    .locator(".subcategory-row")
    .filter({ hasText: "临时亚类" })
    .locator('[data-action="edit-draft-subcategory"]')
    .click();
  await assertEditorIdentity(page, waterEditorIdentity, "edit temporary subcategory");
  await clickAction(page, "finish-draft-subcategory");
  await page
    .locator(".subcategory-row")
    .filter({ hasText: "临时亚类" })
    .locator('[data-action="remove-draft-subcategory"]')
    .click();
  await assertEditorIdentity(page, waterEditorIdentity, "remove temporary subcategory");
  await clickModeAndCheckAnchor("duration");
  await clickModeAndCheckAnchor("quantity");
  assert.ok(
    (await page.locator(".editor-body").evaluate((element) => element.scrollTop)) > 0,
    "editor scrollTop was reset to zero",
  );
  await page
    .locator('.editor-footer [data-action="close-editor"]')
    .evaluate((button) => button.click());
  await page.locator(".editor-modal").waitFor({ state: "detached" });
  assert.equal(
    await page.locator(".settings-scroll").evaluate((element) => element.scrollTop),
    settingsScrollTest,
  );
  await page.locator(".settings-scroll").evaluate((element) => {
    element.scrollTop = 0;
  });

  await sectionRow("护肤").locator('[data-action="edit-section"]').click();
  assert.equal(await page.locator("#section-name").getAttribute("placeholder"), null);
  assert.equal(await page.locator(".color-list").first().locator(".color-row").count(), 8);
  await page
    .locator('[data-action="pick-section-color"][data-color="#FB9503"]')
    .click();
  await page
    .locator(".subcategory-row")
    .filter({ hasText: "基础护肤" })
    .locator('[data-action="edit-draft-subcategory"]')
    .click();
  await page
    .locator('.subcategory-edit-card [data-action="open-custom-color"][data-color-action="pick-draft-sub-color"]')
    .click();
  await page.locator('.custom-color-swatch[data-color="#FF2D55"]').click();
  const editedBasicTrigger = page.locator(
    '.subcategory-edit-card [data-action="open-custom-color"][data-color-action="pick-draft-sub-color"]',
  );
  assert.equal(
    await editedBasicTrigger.locator(".color-row-swatch").evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
    "rgb(255, 45, 85)",
  );
  assert.equal(await editedBasicTrigger.locator(".color-row-check").innerText(), "✓");
  await page.locator('.custom-color-header [data-action="close-custom-color"]').click();
  await page.locator(".custom-color-dialog").waitFor({ state: "detached" });
  assert.equal(
    await page
      .locator(".subcategory-row")
      .filter({ hasText: "面膜" })
      .locator(".color-dot")
      .evaluate((element) => getComputedStyle(element).backgroundColor),
    "rgb(88, 86, 214)",
  );
  await clickAction(page, "finish-draft-subcategory");
  await clickAction(page, "save-section");
  await page.locator(".editor-modal").waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  await sectionRow("饮水").locator('[data-action="edit-section"]').click();
  assert.equal(await page.locator(".color-list").first().locator(".color-row").count(), 8);
  await page
    .locator('[data-action="open-custom-color"][data-color-action="pick-section-color"]')
    .click();
  await page.locator(".custom-color-dialog").waitFor();
  assert.equal(await page.locator(".custom-color-dialog").innerText(), "颜色");
  assert.equal(await page.locator(".custom-color-dialog .icon").count(), 1);
  assert.equal(await page.locator(".custom-color-swatch").count(), 30);
  await page.locator('.custom-color-swatch[data-color="#00C7BE"]').click();
  assert.equal(
    await page
      .locator('[data-action="open-custom-color"][data-color-action="pick-section-color"] .color-row-swatch')
      .evaluate((element) => getComputedStyle(element).backgroundColor),
    "rgb(0, 199, 190)",
  );
  await page.locator(".custom-color-backdrop").click({ position: { x: 4, y: 4 } });
  await page.locator(".custom-color-dialog").waitFor({ state: "detached" });
  assert.equal(
    await page
      .locator('.color-list:has([data-action="open-custom-color"][data-color-action="pick-section-color"]) .color-row-custom .color-row-swatch')
      .evaluate((element) => getComputedStyle(element).backgroundColor),
    "rgb(0, 199, 190)",
  );
  await clickAction(page, "save-section");
  await page.locator(".editor-modal").waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  await sectionRow("阅读").locator('[data-action="edit-section"]').click();
  assert.equal(await page.locator(".color-list").first().locator(".color-row").count(), 8);
  await page
    .locator('[data-action="pick-section-color"][data-color="#A18762"]')
    .click();
  await clickAction(page, "save-section");
  await page.locator(".editor-modal").waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  assert.equal(await page.locator(".settings-scroll").count(), 1);
  const settingsScrollMetrics = await page.locator(".settings-scroll").evaluate((element) => {
    const header = document.querySelector(".page-header").getBoundingClientRect();
    element.scrollTop = 0;
    const firstCard = document.querySelector(".section-row").getBoundingClientRect();
    const topReachable = firstCard.top >= header.bottom;
    element.scrollTop = element.scrollHeight;
    const lastActions = document.querySelector(".backup-actions").getBoundingClientRect();
    const scroller = element.getBoundingClientRect();
    return {
      topReachable,
      bottomReached: element.scrollHeight - element.clientHeight - element.scrollTop <= 1,
      bottomContentVisible: lastActions.bottom <= scroller.bottom + 0.5,
      bottomPadding: scroller.bottom - lastActions.bottom,
    };
  });
  assert.equal(settingsScrollMetrics.topReachable, true);
  assert.equal(settingsScrollMetrics.bottomReached, true);
  assert.equal(settingsScrollMetrics.bottomContentVisible, true);
  assert.ok(settingsScrollMetrics.bottomPadding >= 40);
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "settings-bottom.png") });
  await page.locator(".settings-scroll").evaluate((element) => {
    element.scrollTop = 0;
  });

  const swipe = async (startX, startY, endX, endY) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: startX, y: startY }],
    });
    for (let step = 1; step <= 3; step += 1) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{
          x: startX + ((endX - startX) * step) / 3,
          y: startY + ((endY - startY) * step) / 3,
        }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(80);
  };

  const longDrag = async (startX, startY, endX, endY) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: startX, y: startY }],
    });
    await page.waitForTimeout(580);
    for (let step = 1; step <= 8; step += 1) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{
          x: startX + ((endX - startX) * step) / 8,
          y: startY + ((endY - startY) * step) / 8,
        }],
      });
      await page.waitForTimeout(35);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(450);
  };

  const firstCardBox = await page.locator(".section-row").first().boundingBox();
  await swipe(20, firstCardBox.y + 45, 120, firstCardBox.y + 48);
  assert.equal(await page.locator(".settings-page").count(), 1);
  await swipe(8, 155, 36, 157);
  assert.equal(await page.locator(".settings-page").count(), 1);
  await swipe(8, 155, 108, 159);
  await page.locator(".calendar-header").waitFor();
  assert.equal(await page.locator(".settings-page").count(), 0);
  await clickAction(page, "open-settings");

  await page.locator(".settings-scroll").evaluate((element) => {
    element.scrollTop = 0;
  });
  await sectionRow("护肤").locator(".section-main").click();
  await page.locator(".editor-modal").waitFor();
  await page.locator('.editor-footer [data-action="close-editor"]').click();
  await page.locator(".editor-modal").waitFor({ state: "detached" });
  const readingRowBox = await sectionRow("阅读").boundingBox();
  const firstRowBox = await sectionRow("护肤").boundingBox();
  await longDrag(90, readingRowBox.y + 34, 90, firstRowBox.y + 8);
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".section-row h2")]
      .map((heading) => heading.textContent)
      .join(",") === "阅读,护肤,饮水",
  );
  assert.equal(await page.locator(".editor-modal").count(), 0);
  assert.deepEqual(
    await page.locator(".section-row h2").allInnerTexts(),
    ["阅读", "护肤", "饮水"],
  );
  await clickAction(page, "close-settings");
  assert.deepEqual(
    await page.locator(".section-tab").allInnerTexts(),
    ["阅读", "护肤", "饮水"],
  );

  const thirdTabBox = await page.locator(".section-tab").nth(2).boundingBox();
  const firstTabBox = await page.locator(".section-tab").nth(0).boundingBox();
  await longDrag(
    thirdTabBox.x + thirdTabBox.width / 2,
    thirdTabBox.y + thirdTabBox.height / 2,
    firstTabBox.x + 4,
    firstTabBox.y + firstTabBox.height / 2,
  );
  assert.deepEqual(
    await page.locator(".section-tab").allInnerTexts(),
    ["饮水", "阅读", "护肤"],
  );
  assert.equal(await page.locator(".section-tab.is-active").innerText(), "阅读");

  await switchSection(page, "护肤");
  assert.equal(
    await page.locator(".section-tab.is-active .tab-dot").evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(251, 149, 3)",
  );
  assert.equal(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip').filter({ hasText: "基础护肤" }).evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(255, 205, 214)",
  );
  assert.equal(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip').filter({ hasText: "面膜" }).evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(215, 214, 245)",
  );
  await page.locator('[data-action="open-day"][data-date="2026-12-16"]').click();
  const maskChoice = page.getByRole("button", { name: "面膜", exact: true });
  assert.equal(
    await maskChoice.evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(215, 214, 245)",
  );
  await maskChoice.click();
  await page.waitForTimeout(180);
  const unselectedMask = page.getByRole("button", { name: "面膜", exact: true });
  assert.equal(
    await unselectedMask.evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(255, 255, 255)",
  );
  assert.equal(
    await unselectedMask.evaluate((el) => getComputedStyle(el).color),
    "rgb(0, 0, 0)",
  );
  await unselectedMask.click();
  await page.waitForTimeout(180);
  assert.equal(
    await page.getByRole("button", { name: "面膜", exact: true }).evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    ),
    "rgb(215, 214, 245)",
  );
  await page.locator('.sheet-header [data-action="close-sheet"]').click();
  await switchSection(page, "饮水");
  assert.equal(
    await page.locator(".section-tab.is-active .tab-dot").evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(0, 199, 190)",
  );
  assert.equal(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip').evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(194, 242, 239)",
  );
  await switchSection(page, "阅读");
  assert.equal(
    await page.locator(".section-tab.is-active .tab-dot").evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(161, 135, 98)",
  );
  assert.equal(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip').evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(232, 226, 217)",
  );

  await clickAction(page, "open-settings");
  const downloadPromise = page.waitForEvent("download");
  await clickAction(page, "export-data");
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), "日常记录备份-2026-12-16.json");
  const backupPath = resolve(artifacts, download.suggestedFilename());
  await download.saveAs(backupPath);
  const exported = JSON.parse(readFileSync(backupPath, "utf8"));
  assert.equal(exported.format, "daily-record-backup");
  assert.equal(exported.version, 1);
  assert.equal(exported.exportedOn, "2026-12-16");
  assert.equal(exported.data.sections.length, 3);
  assert.equal(exported.data.entries.length, 3);
  assert.deepEqual(
    exported.data.sections.map((section) => section.name),
    ["饮水", "阅读", "护肤"],
  );
  assert.deepEqual(
    exported.data.sections.map((section) => section.mode),
    ["quantity", "duration", "subcategories"],
  );
  assert.deepEqual(
    exported.data.sections.map((section) => section.color),
    ["#00C7BE", "#A18762", "#FB9503"],
  );
  const exportedSkin = exported.data.sections.find((section) => section.name === "护肤");
  const exportedWater = exported.data.sections.find((section) => section.name === "饮水");
  const exportedReading = exported.data.sections.find((section) => section.name === "阅读");
  assert.deepEqual(
    exportedSkin.subcategories.map((item) => item.color),
    ["#FF2D55", "#5856D6"],
  );
  assert.equal(exportedWater.color, "#00C7BE");
  const quantityEntry = exported.data.entries.find(
    (entry) => entry.sectionId === exportedWater.id,
  );
  assert.deepEqual(quantityEntry.value, {
    kind: "quantity",
    value: 1500,
    unit: "ml",
  });
  const durationEntry = exported.data.entries.find(
    (entry) => entry.sectionId === exportedReading.id,
  );
  assert.deepEqual(durationEntry.value, {
    kind: "duration",
    totalMinutes: 80,
  });
  const legacyBackup = structuredClone(exported);
  const legacySkin = legacyBackup.data.sections.find((section) => section.name === "护肤");
  legacySkin.color = "sage";
  legacySkin.subcategories[0].color = "clay";
  legacyBackup.data.sections.find((section) => section.name === "阅读").color = "celadon";
  const legacyBackupPath = resolve(artifacts, "legacy-colors.json");
  writeFileSync(legacyBackupPath, JSON.stringify(legacyBackup), "utf8");

  await deleteEverySection(page);
  const storedAfterClear = await page.evaluate(async () => {
    const database = await new Promise((resolvePromise, reject) => {
      const request = indexedDB.open("daily-record");
      request.onsuccess = () => resolvePromise(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(["sections", "entries"], "readonly");
    const request = (store) =>
      new Promise((resolvePromise, reject) => {
        const query = transaction.objectStore(store).getAll();
        query.onsuccess = () => resolvePromise(query.result);
        query.onerror = () => reject(query.error);
      });
    const [sections, entries] = await Promise.all([
      request("sections"),
      request("entries"),
    ]);
    database.close();
    return { sections: sections.length, entries: entries.length };
  });
  assert.deepEqual(storedAfterClear, { sections: 0, entries: 0 });

  const brokenPath = resolve(artifacts, "broken.json");
  writeFileSync(brokenPath, "{not json", "utf8");
  await page.locator("#import-file").setInputFiles(brokenPath);
  await page.locator(".toast-error").waitFor();
  assert.match(await page.locator(".toast-error").innerText(), /有效的 JSON/);
  await assertRedesignedState(page, "error feedback");
  assert.equal(await page.locator(".section-row").count(), 0);

  await page.locator("#import-file").setInputFiles(legacyBackupPath);
  confirm = page.locator(".confirm-card");
  await confirm.waitFor();
  const importSummary = await confirm.innerText();
  assert.match(importSummary, /将恢复 3 个板块和 3 条记录/);
  assert.match(importSummary, /导入会覆盖当前手机上的全部数据/);
  await confirm.locator('[data-confirm-result="cancel"]').click();
  assert.equal(await page.locator(".section-row").count(), 0);

  await page.locator("#import-file").setInputFiles(legacyBackupPath);
  await confirmVisible(page);
  await page.locator(".section-row").first().waitFor();
  assert.equal(await page.locator(".section-row").count(), 3);
  const migratedColors = await page.evaluate(async () => {
    const database = await new Promise((resolvePromise, reject) => {
      const request = indexedDB.open("daily-record");
      request.onsuccess = () => resolvePromise(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(["sections", "entries"], "readonly");
    const all = (store) =>
      new Promise((resolvePromise, reject) => {
        const request = transaction.objectStore(store).getAll();
        request.onsuccess = () => resolvePromise(request.result);
        request.onerror = () => reject(request.error);
      });
    const [sections, entries] = await Promise.all([
      all("sections"),
      all("entries"),
    ]);
    database.close();
    const skin = sections.find((section) => section.name === "护肤");
    return {
      sectionColors: ["饮水", "阅读", "护肤"].map(
        (name) => sections.find((section) => section.name === name).color,
      ),
      subcategoryColors:
        skin?.mode === "subcategories"
          ? skin.subcategories.map((item) => item.color)
          : [],
      entries: entries.length,
    };
  });
  assert.deepEqual(migratedColors, {
    sectionColors: ["#00C7BE", "#66D83B", "#66D83B"],
    subcategoryColors: ["#FB2A68", "#5856D6"],
    entries: 3,
  });
  await clickAction(page, "close-settings");
  assert.deepEqual(
    await page.locator(".section-tab").allInnerTexts(),
    ["饮水", "阅读", "护肤"],
  );
  const restoredText = await page
    .locator('[data-action="open-day"][data-date="2026-12-16"]')
    .innerText();
  assert.match(restoredText, /1500ml/);
  assert.doesNotMatch(restoredText, /基础护肤|面膜|1时20分|饮水 1500ml/);
  assert.equal(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip').evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
    "rgb(194, 242, 239)",
  );
  await switchSection(page, "阅读");
  assert.match(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /1时20分/);
  assert.doesNotMatch(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /阅读 1时20分/);
  await switchSection(page, "护肤");
  assert.match(await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(), /基础护肤/);
  assert.equal(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip').filter({ hasText: "面膜" }).evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
    "rgb(215, 214, 245)",
  );

  await page.reload({ waitUntil: "networkidle" });
  assert.deepEqual(
    await page.locator(".section-tab").allInnerTexts(),
    ["饮水", "阅读", "护肤"],
  );
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      location.reload();
    }
  });
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".calendar-header").waitFor();
  assert.equal(await page.locator(".section-tab").count(), 3);
  assert.equal(
    await page.locator("img.settings-icon").evaluate(
      (image) =>
        image.complete && image.naturalWidth === 1024 && image.naturalHeight === 1024,
    ),
    true,
  );
  assert.match(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(),
    /1500ml/,
  );
  assert.equal(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"] .record-chip').evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
    "rgb(194, 242, 239)",
  );
  await switchSection(page, "阅读");
  assert.match(
    await page.locator('[data-action="open-day"][data-date="2026-12-16"]').innerText(),
    /1时20分/,
  );
  await context.setOffline(false);

  await page.setViewportSize({ width: 390, height: 600 });
  for (let step = 0; step < 4; step += 1) {
    await clickAction(page, "previous-month");
  }
  assert.equal(await page.locator(".calendar-week").count(), 6);
  const shortScreenScroll = await page.locator(".calendar-scroll").evaluate((el) => {
    el.scrollTop = 90;
    return el.scrollTop;
  });
  assert.ok(shortScreenScroll > 0);
  await page.evaluate(() => {
    document.querySelector('[data-action="open-day"][data-date="2026-08-15"]').click();
  });
  await page.locator(".bottom-sheet").waitFor();
  assert.equal(
    await page.locator(".calendar-scroll").evaluate((el) => el.scrollTop),
    shortScreenScroll,
  );
  assert.equal(await page.locator(".calendar-grid").count(), 1);
  assert.equal(
    await page.locator(".modal-backdrop").evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgba(118, 118, 128, 0.2)",
  );
  await page.locator('.sheet-header [data-action="close-sheet"]').click();
  await page.setViewportSize({ width: 360, height: 780 });
  await clickAction(page, "go-today");
  await switchSection(page, "护肤");
  await assertCalendarLayout(page, 360, 780);
  await assertRedesignedState(page, "narrow iPhone calendar");
  await prepareScreenshot(page);
  await page.screenshot({ path: resolve(artifacts, "calendar-narrow.png") });

  assert.deepEqual(consoleErrors, []);
  console.log(
    "E2E passed: per-section interfaces and calendars, 390x844 layout, persistence, export/import, and offline reload.",
  );
};

try {
  await main();
} finally {
  if (context) await context.close().catch(() => undefined);
  if (browser) await browser.close().catch(() => undefined);
  server.kill();
}
