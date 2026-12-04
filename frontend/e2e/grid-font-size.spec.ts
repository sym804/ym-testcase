import { test, expect, type Page, type APIRequestContext } from "@playwright/test";

// 헤더의 가- / 가+ 로 TC 표와 수행 표의 글자 크기를 바꾼다(11/12/14/16px, localStorage grid_font_size).
// 행 높이가 글자에 맞게 다시 계산되는지(긴 Steps 칸이 잘리지 않는지)도 함께 확인한다.
const PASSWORD = process.env.TEST_ADMIN_PASSWORD || "test1234";
const LONG_STEPS = "1. 첫째 단계\n2. 둘째 단계\n3. 셋째 단계\n4. 넷째 단계";

async function setup(request: APIRequestContext) {
  const lg = await request.post("/api/auth/login", { data: { username: "admin", password: PASSWORD } });
  const headers = { Authorization: `Bearer ${(await lg.json()).access_token}` };
  const proj = await (await request.post("/api/projects", { data: { name: `E2E_Font_${Date.now()}` }, headers })).json();
  await request.post(`/api/projects/${proj.id}/testcases/sheets`, {
    data: { name: "기본", parent_id: null, is_folder: false },
    headers,
  });
  await request.post(`/api/projects/${proj.id}/testcases`, {
    data: {
      tc_id: "FONT-001", type: "기능", category: "표시", depth1: "글자 크기",
      test_steps: LONG_STEPS, expected_result: "글자가 잘리지 않는다", priority: "P2", sheet_name: "기본",
    },
    headers,
  });
  const run = await (await request.post(`/api/projects/${proj.id}/testruns`, {
    data: { name: "글자 크기 수행", version: "v1" }, headers,
  })).json();
  return { projectId: proj.id as number, runId: run.id as number, headers };
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("아이디 또는 이메일을 입력하세요").fill("admin");
  await page.getByPlaceholder("비밀번호를 입력하세요").fill(PASSWORD);
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page).toHaveURL(/\/projects/);
}

const cellOf = (page: Page, colId: string) => page.locator(`.ag-body .ag-cell[col-id='${colId}']`).first();
/** 칸 안의 실제 글자 요소(셀 자체, Markdown 본문, 선택 상자)의 계산된 글자 크기 */
const fontIn = (page: Page, colId: string, inner?: string) =>
  (inner ? cellOf(page, colId).locator(inner).first() : cellOf(page, colId)).evaluate((el) => getComputedStyle(el).fontSize);
const rowHeightOf = (page: Page) =>
  page.locator(".ag-center-cols-container .ag-row").first().evaluate((el) => el.getBoundingClientRect().height);
/** Steps 칸의 Markdown 본문이 칸 안에 다 들어가는지(잘림 없음) */
const stepsFits = (page: Page, colId: string) =>
  cellOf(page, colId).evaluate((el) => {
    const md = el.querySelector(".md-cell") as HTMLElement | null;
    if (!md) return false;
    return md.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1;
  });

// TC 표와 수행 표는 Steps 열의 col-id 가 다르다
const TC_STEPS = "test_steps";
const RUN_STEPS = "test_case.test_steps";

test.describe("표 글자 크기", () => {
  test("가+ 로 TC 표와 수행 표 글자가 커지고 새로고침 뒤에도 유지된다", async ({ page, request }) => {
    const { projectId, runId, headers } = await setup(request);
    try {
      await login(page);
      await page.evaluate(() => localStorage.removeItem("grid_font_size"));
      await page.goto(`/projects/${projectId}`);
      await expect(cellOf(page, TC_STEPS)).toContainText("넷째 단계", { timeout: 20000 });

      expect(await fontIn(page, TC_STEPS)).toBe("12px");
      expect(await fontIn(page, TC_STEPS, ".md-cell")).toBe("12px");
      const h12 = await rowHeightOf(page);

      await page.getByRole("button", { name: "표 글자 크게 (현재 12px)" }).click();
      await page.getByRole("button", { name: "표 글자 크게 (현재 14px)" }).click();
      await expect.poll(() => fontIn(page, TC_STEPS, ".md-cell")).toBe("16px");
      expect(await fontIn(page, "tc_id")).toBe("16px");
      await expect.poll(() => rowHeightOf(page)).toBeGreaterThan(h12);
      expect(await stepsFits(page, TC_STEPS)).toBe(true);
      await expect(page.getByRole("button", { name: "표 글자 크게 (현재 16px)" })).toBeDisabled();

      // 새로고침 뒤에도 유지
      await page.reload();
      await expect(cellOf(page, TC_STEPS)).toContainText("넷째 단계", { timeout: 20000 });
      expect(await fontIn(page, TC_STEPS, ".md-cell")).toBe("16px");
      await expect(page.getByRole("button", { name: "표 글자 크게 (현재 16px)" })).toBeDisabled();

      // 수행 표에도 같은 크기가 적용된다(Steps 본문, TC ID, Result 선택 상자)
      await page.goto(`/projects/${projectId}?tab=run&run=${runId}`);
      await expect(cellOf(page, RUN_STEPS)).toContainText("넷째 단계", { timeout: 20000 });
      expect(await fontIn(page, RUN_STEPS, ".md-cell")).toBe("16px");
      expect(await fontIn(page, "test_case.tc_id")).toBe("16px");
      expect(await fontIn(page, "result", "select")).toBe("16px");
      expect(await stepsFits(page, RUN_STEPS)).toBe(true);
      const runH16 = await rowHeightOf(page);

      // 수행 화면을 연 채로 줄이면 새로고침 없이 바로 반영되고, 행 높이도 줄어든다
      await page.getByRole("button", { name: "표 글자 작게 (현재 16px)" }).click();
      await page.getByRole("button", { name: "표 글자 작게 (현재 14px)" }).click();
      await expect.poll(() => fontIn(page, RUN_STEPS, ".md-cell")).toBe("12px");
      expect(await fontIn(page, "result", "select")).toBe("12px");
      await expect.poll(() => rowHeightOf(page)).toBeLessThan(runH16);
      expect(await stepsFits(page, RUN_STEPS)).toBe(true);
    } finally {
      await page.evaluate(() => localStorage.removeItem("grid_font_size")).catch(() => {});
      await request.delete(`/api/projects/${projectId}`, { headers });
    }
  });
});
