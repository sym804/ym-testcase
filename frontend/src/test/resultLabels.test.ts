import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 결과를 입력하지 않은 상태의 화면 표기는 N/R(Not Run) 하나다.
// 예전에는 미수행·미입력·미실행·Not Started·Not Entered·NS 가 화면마다 섞여 있었다.
// NS·NA 는 저장용 내부 코드라 화면 문구에 쓰지 않는다(N/A 는 그대로 허용).
const OLD = /미수행|미입력|미실행|Not Started|Not started|Not Entered|Not Executed|Not executed|(?<![A-Za-z0-9._-])N[AS](?![A-Za-z0-9_])/;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../i18n");
const strings: Array<[string, string]> = [];
const walk = (o: unknown, at: string) => {
  if (typeof o === "string") strings.push([at, o]);
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, `${at}.${k}`);
};
for (const lang of fs.readdirSync(root).filter((n: string) => fs.statSync(path.join(root, n)).isDirectory())) {
  for (const f of fs.readdirSync(path.join(root, lang)).filter((n: string) => n.endsWith(".json"))) {
    walk(JSON.parse(fs.readFileSync(path.join(root, lang, f), "utf-8")), `${lang}/${f}`);
  }
}

describe("결과 상태 표기", () => {
  it("검사 정규식이 슬래시로 붙은 내부 코드도 잡고 화면 표기는 통과시킨다", () => {
    for (const bad of ["PASS/FAIL/BLOCK/NA/NS", "N(NS)", "NS 로", "미수행", "N/A/Not Executed"]) expect(OLD.test(bad), bad).toBe(true);
    for (const ok of ["PASS/FAIL/BLOCK/N/A/N/R", "N/R 로", "DNS", "NAME", "SNS"]) expect(OLD.test(ok), ok).toBe(false);
  });

  it("화면 문구를 읽었다", () => {
    expect(strings.length).toBeGreaterThan(100);
  });

  it("결과를 입력하지 않은 상태를 N/R 외의 이름이나 내부 코드로 적지 않는다", () => {
    const bad = strings.filter(([, v]) => OLD.test(v)).map(([k, v]) => `${k}: ${v.slice(0, 60)}`);
    expect(bad).toEqual([]);
  });

  it("대시보드·리포트·프로젝트·수행 화면의 미수행 이름표는 N/R 이다", () => {
    for (const lang of ["ko", "en"]) {
      const read = (f: string) => JSON.parse(fs.readFileSync(path.join(root, lang, f), "utf-8"));
      expect(read("dashboard.json").notStarted, lang).toBe("N/R");
      expect(read("report.json").notStarted, lang).toBe("N/R");
      expect(read("project.json").notStarted, lang).toBe("N/R");
      expect(read("testrun.json").notEntered, lang).toBe("N/R");
    }
  });
});
