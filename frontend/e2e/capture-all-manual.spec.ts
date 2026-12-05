/**
 * 매뉴얼(public/manual-images)과 README(docs/screenshots) 스크린샷 재캡처.
 *
 * 빈 DB 에 샘플 데이터만 넣고 찍는다. 개발 DB(8008/5173)에서 돌리면 실제 프로젝트가 화면에
 * 찍히므로, 격리 환경(백엔드 8018 + 빈 DB, 프론트 5183)에서만 돌게 막아 두었다.
 *
 * 실행:
 *   npx playwright test -c playwright.e2e-local.config.ts e2e/capture-all-manual.spec.ts
 *
 * 01, 02, 22, 25, 39, 40, 44 는 capture-auth-manual.spec.ts 가 찍는다.
 * 26, 36, 37, 38, 46 은 찍는 스펙이 없다(빈 폼과 CAP_ 샘플 화면이라 실제 데이터가 없다). 다시 찍을 때는 이 스펙처럼
 * 격리 환경에서 찍는다.
 */
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { projectLink } from "./nav";
import path from "path";
import { fileURLToPath } from "url";

const __dirname2 = path.dirname(fileURLToPath(import.meta.url));
const SAVE_DIR = path.join(__dirname2, "../public/manual-images");
const README_DIR = path.join(__dirname2, "../../docs/screenshots");
const PASSWORD = process.env.TEST_ADMIN_PASSWORD || "test1234";

const CAPTURE_BACKEND = process.env.CAPTURE_BACKEND || "http://127.0.0.1:8018";

const MAIN = "쇼핑몰 웹";
// 샘플 프로젝트 이름과 설명. 다시 돌릴 때 이 둘이 모두 같은 프로젝트만 지운다.
const SAMPLE_DESC: Record<string, string> = {
  [MAIN]: "쇼핑몰 웹 사이트 회귀 테스트",
  "모바일 앱": "iOS, Android 앱 기능 테스트",
  "관리자 콘솔": "운영자용 관리자 화면",
  "결제 API": "결제 승인, 취소 API 테스트",
  "샘플 프로젝트": "처음 사용하는 분을 위한 예시",
};

type H = { Authorization: string };
type TcSeed = {
  tc_id: string; sheet_name: string; category: string; depth1: string; depth2: string;
  priority?: string; test_type?: string; precondition?: string; test_steps?: string; expected_result?: string;
};

// 쇼핑몰 웹: 시트 5개, 카테고리 10개, 우선순위 낮음/보통/높음/미지정이 섞인 TC
const MAIN_TCS: TcSeed[] = [
  { tc_id: "TC-SIGNUP-001", sheet_name: "회원", category: "회원가입", depth1: "회원가입", depth2: "이메일 가입", priority: "높음", test_type: "Web", test_steps: "1. 회원가입 화면 진입\n2. 이메일, 비밀번호, 이름 입력\n3. 가입 버튼 클릭", expected_result: "가입 완료 화면이 표시된다" },
  { tc_id: "TC-SIGNUP-002", sheet_name: "회원", category: "회원가입", depth1: "회원가입", depth2: "중복 이메일", priority: "보통", test_type: "Web", precondition: "user01@example.com 으로 가입된 계정이 있다", test_steps: "1. 같은 이메일로 가입 시도", expected_result: "이미 가입된 이메일 안내가 표시된다" },
  { tc_id: "TC-SIGNUP-003", sheet_name: "회원", category: "회원가입", depth1: "회원가입", depth2: "약관 동의", priority: "낮음", test_type: "Web", test_steps: "1. 필수 약관 미동의 상태로 가입 클릭", expected_result: "필수 약관 동의 안내가 표시된다" },
  { tc_id: "TC-LOGIN-001", sheet_name: "회원", category: "로그인", depth1: "로그인", depth2: "이메일 로그인", priority: "높음", test_type: "Web", precondition: "가입된 계정이 있다", test_steps: "1. 로그인 화면 진입\n2. 이메일, 비밀번호 입력\n3. 로그인 클릭", expected_result: "메인 화면으로 이동한다" },
  { tc_id: "TC-LOGIN-002", sheet_name: "회원", category: "로그인", depth1: "로그인", depth2: "비밀번호 오류", priority: "높음", test_type: "Web", test_steps: "1. 틀린 비밀번호로 로그인", expected_result: "오류 안내가 표시되고 로그인되지 않는다" },
  { tc_id: "TC-LOGIN-003", sheet_name: "회원", category: "로그인", depth1: "로그인", depth2: "소셜 로그인", priority: "보통", test_type: "Web", test_steps: "1. 소셜 로그인 버튼 클릭\n2. 계정 선택", expected_result: "로그인 후 메인 화면으로 이동한다" },
  { tc_id: "TC-LOGIN-004", sheet_name: "회원", category: "로그인", depth1: "로그인", depth2: "로그인 유지", test_type: "Web", test_steps: "1. 로그인 유지 체크 후 로그인\n2. 브라우저 재시작", expected_result: "로그인 상태가 유지된다" },
  { tc_id: "TC-SEARCH-001", sheet_name: "상품", category: "상품 검색", depth1: "검색", depth2: "키워드 검색", priority: "높음", test_type: "Web", test_steps: "1. 검색창에 '운동화' 입력\n2. 검색 클릭", expected_result: "운동화 상품 목록이 표시된다" },
  { tc_id: "TC-SEARCH-002", sheet_name: "상품", category: "상품 검색", depth1: "검색", depth2: "검색 결과 없음", priority: "낮음", test_type: "Web", test_steps: "1. 없는 상품명으로 검색", expected_result: "검색 결과 없음 안내가 표시된다" },
  { tc_id: "TC-SEARCH-003", sheet_name: "상품", category: "상품 검색", depth1: "검색", depth2: "정렬", priority: "보통", test_type: "Web", test_steps: "1. 검색 결과에서 낮은 가격순 선택", expected_result: "가격이 낮은 순으로 정렬된다" },
  { tc_id: "TC-PROD-001", sheet_name: "상품", category: "상품 상세", depth1: "상세", depth2: "옵션 선택", priority: "높음", test_type: "Web", test_steps: "1. 상품 상세 진입\n2. 색상, 사이즈 선택", expected_result: "선택한 옵션과 가격이 표시된다" },
  { tc_id: "TC-PROD-002", sheet_name: "상품", category: "상품 상세", depth1: "상세", depth2: "품절 옵션", priority: "보통", test_type: "Web", precondition: "품절 옵션이 있는 상품", test_steps: "1. 품절 옵션 선택", expected_result: "품절 표시가 나오고 선택되지 않는다" },
  { tc_id: "TC-PROD-003", sheet_name: "상품", category: "상품 상세", depth1: "상세", depth2: "리뷰 목록", test_type: "Web", test_steps: "1. 리뷰 탭 클릭", expected_result: "리뷰가 최신순으로 표시된다" },
  { tc_id: "TC-CART-001", sheet_name: "장바구니", category: "장바구니", depth1: "담기", depth2: "상품 담기", priority: "높음", test_type: "Web", test_steps: "1. 상품 상세에서 장바구니 담기", expected_result: "장바구니 수량 배지가 1 늘어난다" },
  { tc_id: "TC-CART-002", sheet_name: "장바구니", category: "장바구니", depth1: "수량", depth2: "수량 변경", priority: "보통", test_type: "Web", test_steps: "1. 장바구니에서 수량을 3으로 변경", expected_result: "합계 금액이 다시 계산된다" },
  { tc_id: "TC-CART-003", sheet_name: "장바구니", category: "장바구니", depth1: "삭제", depth2: "선택 삭제", priority: "낮음", test_type: "Web", test_steps: "1. 상품 2개 선택\n2. 선택 삭제 클릭", expected_result: "선택한 상품만 삭제된다" },
  { tc_id: "TC-COUPON-001", sheet_name: "장바구니", category: "쿠폰", depth1: "쿠폰", depth2: "쿠폰 적용", priority: "보통", test_type: "Web", precondition: "10% 할인 쿠폰 보유", test_steps: "1. 주문서에서 쿠폰 선택", expected_result: "할인 금액이 반영된다" },
  { tc_id: "TC-COUPON-002", sheet_name: "장바구니", category: "쿠폰", depth1: "쿠폰", depth2: "만료 쿠폰", priority: "낮음", test_type: "Web", test_steps: "1. 만료된 쿠폰 선택", expected_result: "사용할 수 없는 쿠폰 안내가 표시된다" },
  { tc_id: "TC-ORDER-001", sheet_name: "주문·결제", category: "주문", depth1: "주문서", depth2: "배송지 입력", priority: "높음", test_type: "Web", test_steps: "1. 주문서에서 배송지 입력\n2. 다음 클릭", expected_result: "결제 단계로 이동한다" },
  { tc_id: "TC-ORDER-002", sheet_name: "주문·결제", category: "주문", depth1: "주문서", depth2: "필수값 누락", priority: "보통", test_type: "Web", test_steps: "1. 연락처를 비운 채 다음 클릭", expected_result: "연락처 입력 안내가 표시된다" },
  { tc_id: "TC-PAY-001", sheet_name: "주문·결제", category: "결제", depth1: "결제", depth2: "카드 결제", priority: "높음", test_type: "Web", precondition: "테스트 카드 등록", test_steps: "1. 카드 결제 선택\n2. 결제 진행", expected_result: "주문 완료 화면이 표시된다" },
  { tc_id: "TC-PAY-002", sheet_name: "주문·결제", category: "결제", depth1: "결제", depth2: "간편 결제", priority: "높음", test_type: "Web", test_steps: "1. 간편 결제 선택\n2. 인증 진행", expected_result: "주문 완료 화면이 표시된다" },
  { tc_id: "TC-PAY-003", sheet_name: "주문·결제", category: "결제", depth1: "결제", depth2: "무통장 입금", priority: "보통", test_type: "Web", test_steps: "1. 무통장 입금 선택", expected_result: "입금 계좌와 기한이 안내된다" },
  { tc_id: "TC-PAY-004", sheet_name: "주문·결제", category: "결제", depth1: "결제", depth2: "결제 취소", priority: "높음", test_type: "Web", test_steps: "1. 결제창에서 취소 클릭", expected_result: "주문서로 돌아오고 주문은 생성되지 않는다" },
  { tc_id: "TC-SHIP-001", sheet_name: "주문·결제", category: "배송", depth1: "배송", depth2: "배송 조회", priority: "보통", test_type: "Web", test_steps: "1. 주문 상세에서 배송 조회 클릭", expected_result: "배송 단계가 표시된다" },
  { tc_id: "TC-SHIP-002", sheet_name: "주문·결제", category: "배송", depth1: "배송", depth2: "도서산간 배송비", test_type: "Web", test_steps: "1. 도서산간 주소로 주문", expected_result: "추가 배송비가 합산된다" },
  { tc_id: "TC-MY-001", sheet_name: "마이페이지", category: "마이페이지", depth1: "주문 내역", depth2: "목록", priority: "보통", test_type: "Web", test_steps: "1. 마이페이지 > 주문 내역 진입", expected_result: "최근 주문이 위에 표시된다" },
  { tc_id: "TC-MY-002", sheet_name: "마이페이지", category: "마이페이지", depth1: "회원 정보", depth2: "정보 수정", priority: "낮음", test_type: "Web", test_steps: "1. 연락처 변경 후 저장", expected_result: "변경한 연락처가 표시된다" },
  { tc_id: "TC-MY-003", sheet_name: "마이페이지", category: "마이페이지", depth1: "회원 정보", depth2: "회원 탈퇴", priority: "보통", test_type: "Web", test_steps: "1. 회원 탈퇴 진행", expected_result: "탈퇴 완료 후 로그아웃된다" },
  { tc_id: "TC-MY-004", sheet_name: "마이페이지", category: "마이페이지", depth1: "찜 목록", depth2: "찜 해제", test_type: "Web", test_steps: "1. 찜 목록에서 하트 클릭", expected_result: "목록에서 사라진다" },
];

// 결과 패턴: 인덱스로 돌려 쓴다. 결과가 고르게 섞이도록 FAIL/BLOCK/NA 를 띄엄띄엄 넣었다.
const PATTERN_DONE = ["PASS", "PASS", "FAIL", "PASS", "PASS", "BLOCK", "PASS", "PASS", "NA", "PASS", "PASS", "FAIL"];
const PATTERN_PREV = ["PASS", "FAIL", "PASS", "PASS", "FAIL", "PASS", "BLOCK", "PASS", "PASS", "FAIL"];
const PATTERN_R2 = ["PASS", "PASS", "PASS", "FAIL", "PASS", "PASS", "PASS", "BLOCK", "PASS", "PASS", "NA", "PASS"];

async function api(request: APIRequestContext, h: H, method: "get" | "post" | "put" | "delete", url: string, data?: unknown) {
  const res = await request[method](url, { headers: h, ...(data !== undefined ? { data } : {}) });
  expect(res.ok(), `${method.toUpperCase()} ${url} -> ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.status() === 204 ? null : res.json();
}

async function seedProject(
  request: APIRequestContext, h: H, name: string, description: string, tcs: TcSeed[],
  folders: Record<string, string[]> = {},
) {
  const proj = await api(request, h, "post", "/api/projects", { name, description });
  // TC 는 있는 시트에만 들어간다. 등장 순서대로 시트를 먼저 만든다. folders 에 적힌 시트는 그 폴더 아래에 둔다
  const parentOf: Record<string, number> = {};
  for (const [folder, children] of Object.entries(folders)) {
    const f = await api(request, h, "post", `/api/projects/${proj.id}/testcases/sheets`, { name: folder, is_folder: true });
    for (const c of children) parentOf[c] = f.id;
  }
  for (const sheet of [...new Set(tcs.map((t) => t.sheet_name))]) {
    await api(request, h, "post", `/api/projects/${proj.id}/testcases/sheets`, { name: sheet, parent_id: parentOf[sheet] ?? null });
  }
  for (const tc of tcs) await api(request, h, "post", `/api/projects/${proj.id}/testcases`, { type: "Func.", ...tc });
  return proj.id as number;
}

async function seedRun(
  request: APIRequestContext, h: H, projId: number,
  run: { name: string; version?: string; environment?: string; round?: number; sheet_names?: string[] },
  pattern: string[] | null, opts: { fill?: number; complete?: boolean } = {},
) {
  const r = await api(request, h, "post", `/api/projects/${projId}/testruns`, run);
  if (pattern) {
    const detail = await api(request, h, "get", `/api/projects/${projId}/testruns/${r.id}`);
    const rows = (detail.results || []) as { test_case_id: number }[];
    const n = Math.round(rows.length * (opts.fill ?? 1));
    const body = rows.slice(0, n).map((row, i) => {
      const result = pattern[i % pattern.length];
      return {
        test_case_id: row.test_case_id, result,
        ...(result === "FAIL" ? { actual_result: "안내 문구 없이 이전 화면으로 돌아간다", issue_link: `WEB-${120 + i}` } : {}),
      };
    });
    if (body.length) await api(request, h, "post", `/api/projects/${projId}/testruns/${r.id}/results`, body);
  }
  if (opts.complete) await api(request, h, "put", `/api/projects/${projId}/testruns/${r.id}/complete`);
  return r.id as number;
}

async function shot(page: Page, ...names: string[]) {
  for (const n of names) {
    const dir = n.startsWith("readme:") ? README_DIR : SAVE_DIR;
    await page.screenshot({ path: path.join(dir, n.replace(/^readme:/, "")) });
  }
}

test("전체 매뉴얼 스크린샷 재캡처 (샘플 데이터)", async ({ page, request, baseURL }) => {
  test.setTimeout(240000);
  // 격리 환경 확인: 개발 서버(5173)에서 돌면 실제 프로젝트가 찍힌다
  expect(baseURL, "playwright.e2e-local.config.ts(5183)로만 실행한다").toContain(":5183");
  await page.setViewportSize({ width: 1280, height: 800 });

  const login = await request.post("/api/auth/login", { data: { username: "admin", password: PASSWORD } });
  expect(login.ok(), "격리 DB 에 admin 계정이 있어야 한다").toBeTruthy();
  const h = { Authorization: `Bearer ${(await login.json()).access_token}` };

  // 5183 이 실제로 격리 백엔드(8018)에 붙어 있는지 확인한다. 포트만 보면 5183 이 8008(개발 DB)로
  // 프록시하는 경우를 못 거른다. 같은 DB 라면 관리자 계정의 id 와 생성 시각이 같다.
  const viaProxy = await api(request, h, "get", "/api/auth/me");
  const direct = await request.get(`${CAPTURE_BACKEND}/api/auth/me`, { headers: h });
  expect(direct.ok(), `${CAPTURE_BACKEND} 격리 백엔드가 떠 있어야 한다`).toBeTruthy();
  const viaDirect = await direct.json();
  expect([viaProxy.id, viaProxy.created_at], "5183 이 격리 백엔드가 아닌 곳으로 프록시하고 있다")
    .toEqual([viaDirect.id, viaDirect.created_at]);

  // 프로젝트가 하나라도 있으면 중단한다. 이름이나 설명으로 샘플 여부를 가려 지우지 않는다(같은 이름의
  // 실제 프로젝트를 지울 수 있다). 다시 찍을 때는 캡처 DB 를 지우고 새로 만든 뒤 admin 만 만들어 둔다.
  const existing = (await api(request, h, "get", "/api/projects")) as { name: string }[];
  expect(existing.map((p) => p.name), "빈 DB 에서만 찍는다. 캡처 DB 를 새로 만든 뒤 다시 돌린다").toEqual([]);

  // ===== 사용자 =====
  const users = [
    { email: "kim.minji@example.com", display_name: "김민지" },
    { email: "lee.jun@example.com", display_name: "이준" },
    { email: "park.seoyeon@example.com", display_name: "박서연" },
  ];
  const allUsers = (await api(request, h, "get", "/api/auth/users")) as { id: number; email: string | null }[];
  const userIds: number[] = [];
  for (const u of users) {
    const found = allUsers.find((x) => x.email === u.email);
    if (found) { userIds.push(found.id); continue; }
    const res = await request.post("/api/auth/register", { data: { ...u, password: "Sample-pass-2026" } });
    expect(res.ok(), `register ${u.email}: ${await res.text()}`).toBeTruthy();
    userIds.push((await res.json()).id);
  }

  // ===== 프로젝트 =====
  const mainId = await seedProject(request, h, MAIN, SAMPLE_DESC[MAIN], MAIN_TCS, { "구매": ["장바구니", "주문·결제"] });
  await api(request, h, "put", `/api/projects/${mainId}`, {
    name: MAIN, description: SAMPLE_DESC[MAIN], jira_base_url: "https://tracker.example.com/browse/{key}",
  });
  await api(request, h, "post", `/api/projects/${mainId}/custom-fields`, {
    field_name: "테스트 환경", field_type: "select", options: ["Chrome", "Safari", "Edge"],
  });
  await api(request, h, "post", `/api/projects/${mainId}/custom-fields`, { field_name: "자동화", field_type: "checkbox" });
  await api(request, h, "post", `/api/projects/${mainId}/filters`, {
    name: "높은 우선순위", conditions: [{ field: "priority", operator: "eq", value: "높음" }], logic: "AND",
  });
  await api(request, h, "post", `/api/projects/${mainId}/members`, { user_id: userIds[0], role: "tester" });
  await api(request, h, "post", `/api/projects/${mainId}/members`, { user_id: userIds[1], role: "tester" });
  await api(request, h, "post", `/api/projects/${mainId}/members`, { user_id: userIds[2], role: "admin" });

  // 수행 순서가 곧 판정 순서다. 대시보드는 TC 별 마지막 판정을 집계하므로 결과가 섞인 회차를 마지막에 둔다.
  // v2.3.0 회귀 R1(완료) -> v2.4.0 스모크(완료) -> 결제 점검(진행 중) -> v2.4.0 회귀 R1, R2(완료) -> R3(진행 중)
  await seedRun(request, h, mainId, { name: "정기 회귀 테스트", version: "v2.3.0", environment: "Staging", round: 1 }, PATTERN_PREV, { complete: true });
  await seedRun(request, h, mainId, { name: "배포 전 스모크", version: "v2.4.0", environment: "Production", round: 1 }, ["PASS", "PASS", "PASS", "PASS", "PASS", "PASS", "FAIL"], { complete: true });
  await seedRun(request, h, mainId, { name: "결제 모듈 점검", version: "v2.4.1", environment: "QA", round: 1, sheet_names: ["주문·결제"] }, PATTERN_DONE, { fill: 0.5 });
  await seedRun(request, h, mainId, { name: "정기 회귀 테스트", version: "v2.4.0", environment: "Staging", round: 1 }, PATTERN_PREV, { complete: true });
  await seedRun(request, h, mainId, { name: "정기 회귀 테스트", version: "v2.4.0", environment: "Staging", round: 2 }, PATTERN_R2, { complete: true });
  await seedRun(request, h, mainId, { name: "정기 회귀 테스트", version: "v2.4.0", environment: "Staging", round: 3 }, PATTERN_DONE, { fill: 0.8 });

  const small = (prefix: string, sheet: string, cat: string, items: string[]): TcSeed[] =>
    items.map((d, i) => ({
      tc_id: `${prefix}-${String(i + 1).padStart(3, "0")}`, sheet_name: sheet, category: cat, depth1: cat, depth2: d,
      priority: ["높음", "보통", "낮음"][i % 3], test_steps: `1. ${d} 화면 진입\n2. 동작 확인`, expected_result: "정상 동작한다",
    }));
  const appId = await seedProject(request, h, "모바일 앱", SAMPLE_DESC["모바일 앱"],
    small("TC-APP", "공통", "앱", ["앱 실행", "푸시 알림 수신", "자동 로그인", "딥링크 진입", "오프라인 안내", "앱 업데이트 안내"]));
  await seedRun(request, h, appId, { name: "앱 정기 배포 확인", version: "3.8.0", environment: "Android 15", round: 1 }, PATTERN_DONE, { fill: 0.7 });
  await seedProject(request, h, "관리자 콘솔", SAMPLE_DESC["관리자 콘솔"], [
    ...small("TC-ADM-USER", "사용자 관리", "사용자 관리", ["사용자 검색", "권한 변경", "계정 잠금 해제"]),
    ...small("TC-ADM-ROLE", "권한", "권한", ["역할 생성", "메뉴 권한 설정", "권한 회수"]),
    ...small("TC-ADM-NOTICE", "공지사항", "공지사항", ["공지 등록", "예약 게시", "공지 삭제"]),
  ]);
  const apiId = await seedProject(request, h, "결제 API", SAMPLE_DESC["결제 API"],
    small("TC-PAYAPI", "API", "결제 API", ["승인 요청", "승인 취소", "부분 취소", "중복 요청 차단", "잘못된 서명 거부"]));
  await seedRun(request, h, apiId, { name: "API 회귀", version: "1.12.0", environment: "Sandbox", round: 1 }, ["PASS", "PASS", "FAIL", "PASS", "PASS"], { complete: true });
  await seedProject(request, h, "샘플 프로젝트", SAMPLE_DESC["샘플 프로젝트"], small("TC-SAMPLE", "기본", "예시", ["첫 번째 TC", "두 번째 TC", "세 번째 TC"]));

  // ========== 캡처 ==========

  // 03. 로그인 (입력 상태)
  await page.goto("/login");
  await page.getByPlaceholder("아이디 또는 이메일을 입력하세요").fill("admin");
  await page.getByPlaceholder("비밀번호를 입력하세요").fill(PASSWORD);
  await shot(page, "03_login_filled.png");
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page).toHaveURL(/\/projects/, { timeout: 10000 });
  // 로그인 환영 토스트가 헤더 버튼을 가리지 않게 사라진 뒤 찍는다
  await expect(page.getByText("환영합니다")).toBeHidden({ timeout: 15000 });
  await page.waitForTimeout(500);

  // 04. 프로젝트 목록 - 전체 현황
  await shot(page, "04_project_list_overview.png", "readme:project_list.png");

  // 24. 비밀번호 변경 창 (사용자 메뉴)
  await page.locator("header button").filter({ hasText: "▾" }).last().click();
  await page.getByRole("button", { name: "비밀번호 변경" }).click();
  await page.waitForTimeout(400);
  await shot(page, "24_password_change_modal.png");
  await page.getByRole("button", { name: "취소" }).click();

  // 05. 프로젝트 표
  await page.getByRole("table", { name: "프로젝트" }).evaluate((el) => { const sec = el.closest("section") ?? el; window.scrollTo(0, sec.getBoundingClientRect().top + window.scrollY - 64); });
  await page.waitForTimeout(500);
  await shot(page, "05_project_list_cards.png");
  await page.evaluate(() => window.scrollTo(0, 0));

  // 06. 프로젝트 생성 모달
  await page.locator("button").filter({ hasText: "+ 새 프로젝트" }).first().click();
  await page.waitForTimeout(500);
  await shot(page, "06_project_create_modal.png");
  await page.getByRole("button", { name: "취소" }).click();

  // 42. 새 테스트 수행 창 (시트 3개, 수행 0건인 관리자 콘솔)
  await projectLink(page, "관리자 콘솔").first().click();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "테스트 수행" }).click();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "+ 새 테스트 수행 만들기" }).first().click();
  await page.waitForTimeout(500);
  await shot(page, "42_testrun_create_sheets.png");
  await page.getByRole("button", { name: "취소" }).click();

  // 쇼핑몰 웹 진입
  await page.goto("/projects");
  await projectLink(page, MAIN).first().click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2500);

  // 07. TC 탭
  await shot(page, "07_project_detail_tc_tab.png", "readme:tc_grid.png");

  // 19. 전역 검색
  const searchInput = page.getByPlaceholder("TC 검색...");
  await searchInput.fill("TC-LOGIN");
  await page.waitForTimeout(800);
  await shot(page, "19_global_search.png");
  await searchInput.fill("");
  await page.keyboard.press("Escape");

  // 23. TC 툴바, 08. 그리드 상세
  await shot(page, "23_tc_toolbar.png", "08_tc_grid_detail.png");

  // 45. 내보내기 창
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByLabel("Markdown (.md)").check();
  await page.waitForTimeout(300);
  await shot(page, "45_tc_export_modal.png");
  await page.getByRole("button", { name: "취소" }).click();

  // 30. 시트 트리 (구매 폴더를 펼치고 그 아래 시트 하나 선택)
  await page.getByText("구매", { exact: true }).first().click();
  await expect(page.getByText("주문·결제", { exact: true }).first()).toBeVisible();
  await page.getByText("장바구니", { exact: true }).first().click();
  await page.waitForTimeout(800);
  await shot(page, "30_sheet_tree_tabs.png", "readme:sheet_tree.png");

  // 31. 하위 시트 추가 (구매 폴더). 버튼이 없으면 조용히 건너뛰지 않고 실패한다(옛 캡처가 남는 경로)
  await page.locator("[title='하위 시트 추가']").first().click();
  await page.waitForTimeout(500);
  await shot(page, "31_sheet_tree_add_child.png");
  await page.keyboard.press("Escape");

  // 33~34. 고급 필터
  const filterBtn = page.locator("button").filter({ hasText: /^필터/ });
  await filterBtn.click();
  await page.waitForTimeout(300);
  await page.getByText("+ 조건 추가").click();
  await page.waitForTimeout(300);
  await shot(page, "33_advanced_filter_panel.png", "34_tc_toolbar_with_filter.png", "readme:filter.png");
  await filterBtn.click();

  // 09. 테스트 수행 탭 (선택 전)
  await page.getByRole("button", { name: "테스트 수행" }).click();
  await page.waitForTimeout(1500);
  await shot(page, "09_testrun_tab.png");

  // 10~11. 진행 중인 R3 회차 선택
  await page.getByText(/R3/).first().click();
  await page.waitForTimeout(2000);
  await shot(page, "10_testrun_results.png", "11_testrun_grid_detail.png", "readme:testrun.png");

  // 43. Priority 다중 선택 필터
  await page.getByRole("button", { name: /^Priority:/ }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("높음", { exact: true }).check();
  await page.getByLabel("낮음", { exact: true }).check();
  await page.waitForTimeout(500);
  await shot(page, "43_testrun_priority_filter.png");
  await page.keyboard.press("Escape");

  // 12. 비교 탭 (R2 와 R3 비교)
  await page.getByRole("button", { name: "비교" }).click();
  await page.waitForTimeout(1000);
  const runSelects = page.locator("select").filter({ has: page.locator("option", { hasText: "정기 회귀 테스트 (R3)" }) });
  await runSelects.nth(0).selectOption({ label: "정기 회귀 테스트 (R2)" });
  await runSelects.nth(1).selectOption({ label: "정기 회귀 테스트 (R3)" });
  await page.waitForTimeout(1500);
  await shot(page, "12_compare_tab.png");

  // 13~15. 대시보드
  await page.getByRole("button", { name: "대시보드" }).click();
  await page.waitForTimeout(2500);
  await shot(page, "13_dashboard_top.png", "readme:dashboard.png");
  await page.evaluate(() => window.scrollTo(0, 450));
  await page.waitForTimeout(500);
  await shot(page, "14_dashboard_charts.png");
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(500);
  await shot(page, "15_dashboard_bottom.png");
  await page.evaluate(() => window.scrollTo(0, 0));

  // 35. 버전 하나로 좁힌 대시보드 (릴리즈 단위 진행률)
  const versionSelect = page.locator("select").filter({ has: page.locator("option", { hasText: "v2.4.0" }) }).first();
  if (await versionSelect.isVisible().catch(() => false)) {
    await versionSelect.selectOption({ label: "v2.4.0" });
    await page.waitForTimeout(1500);
  }
  await shot(page, "35_dashboard_with_plan.png");

  // 16. 리포트
  await page.getByRole("button", { name: "리포트" }).click();
  await page.waitForTimeout(2500);
  await shot(page, "16_report_tab.png");

  // 17, 32, 18. 설정
  await page.getByRole("button", { name: "설정" }).click();
  await page.waitForTimeout(1200);
  await shot(page, "17_settings_tab.png");
  const cfHeading = page.getByText("커스텀 필드", { exact: true }).first();
  if (await cfHeading.isVisible().catch(() => false)) {
    await cfHeading.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 80));
    await page.waitForTimeout(400);
  }
  await shot(page, "32_custom_fields_grid.png");
  await page.getByText("프로젝트 멤버", { exact: false }).first()
    .evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 80));
  await page.waitForTimeout(400);
  await shot(page, "18_settings_members.png");
  await page.evaluate(() => window.scrollTo(0, 0));

  // 20~21. 다크 모드
  await page.getByTitle(/다크 모드|라이트 모드/).click();
  await page.waitForTimeout(500);
  await page.goto("/projects");
  await page.waitForTimeout(2000);
  await shot(page, "20_dark_mode_project.png");
  await projectLink(page, MAIN).first().click();
  await page.waitForTimeout(2000);
  await page.getByRole("button", { name: "대시보드" }).click();
  await page.waitForTimeout(2500);
  await shot(page, "21_dark_mode_dashboard.png", "readme:dark_mode.png");
  await page.getByTitle(/다크 모드|라이트 모드/).click();
  await page.waitForTimeout(300);
  // 샘플 데이터는 남겨 둔다. 다시 찍을 때는 캡처 DB 를 새로 만들고 admin 만 등록한 뒤 돌린다.
});
