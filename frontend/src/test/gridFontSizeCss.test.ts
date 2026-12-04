import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 표 글자 크기(GridFontSizeContext)는 --grid-font-size 를 바꾸므로 AG Grid 글자 크기가 그 변수를 따라야 한다. */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.resolve(HERE, "../index.css"), "utf-8");

describe("index.css 의 AG Grid 글자 크기", () => {
  it("변수를 따른다", () => {
    expect(css).toContain("--ag-font-size: var(--grid-font-size, 12px)");
  });

  it("고정 px 값으로 덮는 곳이 없다(다크 테마 포함)", () => {
    expect(css).not.toMatch(/--ag-font-size:\s*\d+px/);
  });

  // AG Grid 변수보다 셀 규칙이 우선한다. 셀과 Markdown 셀이 고정 px 이면 버튼을 눌러도 글자가 그대로다(E2E 에서 발견).
  it.each(["ag-cell", "md-cell"])(".%s 의 font-size 는 변수를 따른다", (cls) => {
    const start = css.indexOf(`\n.${cls} {`);
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf("}", start));
    expect(block).toContain("font-size: var(--grid-font-size, 12px)");
  });
});
