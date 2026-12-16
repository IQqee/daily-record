import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PRESET_COLORS,
  canonicalColor,
  getColorDisplay,
  isPresetColor,
  normalizeColor,
} from "./colors";

describe("iPhone 日历颜色与旧数据映射", () => {
  it("按系统顺序提供七个原始标准色", () => {
    assert.deepEqual(
      PRESET_COLORS.map((color) => [color.name, color.value]),
      [
        ["红色", "#FB2A68"],
        ["橙色", "#FB9503"],
        ["黄色", "#FACD06"],
        ["绿色", "#66D83B"],
        ["蓝色", "#1CADF5"],
        ["紫色", "#CD73E3"],
        ["褐色", "#A18762"],
      ],
    );
  });

  it("将旧预设 ID 映射到对应的新标准色", () => {
    assert.equal(canonicalColor("sage"), "#66D83B");
    assert.equal(canonicalColor("clay"), "#FB2A68");
    assert.equal(canonicalColor("wheat"), "#FACD06");
    assert.equal(canonicalColor("mist"), "#1CADF5");
    assert.equal(canonicalColor("wisteria"), "#CD73E3");
    assert.equal(canonicalColor("celadon"), "#66D83B");
    assert.equal(canonicalColor("rose"), "#FB2A68");
    assert.equal(canonicalColor("olive"), "#66D83B");
    assert.equal(canonicalColor("cocoa"), "#A18762");
    assert.equal(canonicalColor("slate"), "#1CADF5");
  });

  it("接受自定义十六进制色值并拒绝无效值", () => {
    assert.equal(normalizeColor("#12abef"), "#12ABEF");
    assert.equal(normalizeColor("#123456"), "#123456");
    assert.equal(normalizeColor("neon-red"), null);
    assert.equal(normalizeColor("#12345"), null);
    assert.equal(isPresetColor("#12ABEF"), false);
    assert.equal(isPresetColor("#fb2a68"), true);
  });

  it("由原始色统一生成浅色标签背景和可读深色文字", () => {
    assert.deepEqual(getColorDisplay("#FB2A68"), {
      value: "#FB2A68",
      soft: "#FECCDB",
      ink: "#561C2D",
    });
    assert.deepEqual(getColorDisplay("#12ABEF"), {
      value: "#12ABEF",
      soft: "#C6EBFB",
      ink: "#154053",
    });
    assert.equal(getColorDisplay("#12abef").value, "#12ABEF");
  });
});
