# 표 글자 크기 조절 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 헤더의 `가-`/`가+` 버튼으로 TC 시트 표와 테스트 수행 표의 글자 크기를 4단계(11/12/14/16px) 중에서 고르고 브라우저에 유지한다.

**Architecture:** `GridFontSizeProvider` 컨텍스트가 단계 값을 들고 localStorage 와 문서 루트 CSS 변수 `--grid-font-size` 에 반영한다. `index.css` 의 AG Grid 글자 크기는 이 변수를 따른다. `.ag-cell`, `.md-cell` 규칙도 이 변수를 사용하고, 자동 높이 행은 AG Grid 의 ResizeObserver 가 다시 잰다.

**Tech Stack:** React 19, TypeScript, AG Grid, i18next, Vitest + Testing Library, Playwright

**Spec:** `docs/superpowers/specs/2026-12-04-grid-font-size-design.md`

## Global Constraints

- 단계: `[11, 12, 14, 16]` (px), 기본 12
- localStorage 키: `grid_font_size`. 없거나 단계 목록 밖이면 12
- 대상은 `TestCaseGrid`, `TestRunManager` 두 표뿐. 헤더·모달·대시보드 글자는 바꾸지 않는다
- 버튼 위치: 헤더 다크모드 버튼 옆. 문구 한국어 `가-`/`가+`, 영어 `A-`/`A+`
- 끝 단계에서 해당 방향 버튼은 `disabled`
- 프로젝트 체크리스트(`CLAUDE.md`): 타입 체크, API·E2E 테스트, 사용자 매뉴얼과 스크린샷, 회귀 체크리스트 엑셀 TC

## Review Focus

- 저장 값이 `"abc"`, `"13"`, `"0"`, 빈 문자열일 때: 12px 로 시작해야 한다(Task 1 테스트)
- 16px 에서 Steps 같은 긴 칸: 행 높이가 다시 계산되어 글자가 잘리지 않아야 한다(Task 4 E2E 에서 행 높이 증가로 확인)
- 다크 테마: `[data-theme="dark"]` 의 AG Grid 재정의가 `--ag-font-size` 를 다시 12px 로 덮지 않아야 한다(Task 1 CSS 테스트)
- 수행 화면을 연 상태에서 변경: 새로고침 없이 바로 바뀌어야 한다(Task 3)
- 화면 낭독기 사용자: 버튼 이름에 동작과 현재 크기가 들어 있어야 한다(Task 2 테스트)

---

### Task 1: 글자 크기 컨텍스트와 CSS 변수

**Files:**
- Create: `frontend/src/contexts/GridFontSizeContext.tsx`
- Modify: `frontend/src/index.css` (`.ag-theme-alpine, .ag-theme-quartz` 블록의 `--ag-font-size`)
- Modify: `frontend/src/main.tsx` (`ThemeProvider` 안쪽에 `GridFontSizeProvider` 추가)
- Test: `frontend/src/test/GridFontSize.test.tsx`

**Interfaces:**
- Produces:
  - `export const GRID_FONT_SIZES = [11, 12, 14, 16] as const`
  - `export function GridFontSizeProvider({ children }: { children: ReactNode })`
  - `export const useGridFontSize: () => { size: number; increase: () => void; decrease: () => void; canIncrease: boolean; canDecrease: boolean }`
  - 문서 루트 스타일 `--grid-font-size: <size>px`

- [ ] **Step 1: 실패하는 테스트 작성** (`GridFontSize.test.tsx`)
  - `기본값은 12px 이고 루트 변수에 반영한다`: localStorage 비움 -> `size === 12`, `document.documentElement.style.getPropertyValue("--grid-font-size") === "12px"`
  - `저장된 14 를 복원한다`: `grid_font_size="14"` -> `size === 14`
  - `잘못된 저장 값은 12 로 시작한다`: `"abc"`, `"13"`, `"0"`, `""` 각각 -> 12
  - `increase 는 다음 단계로 가고 저장한다`: 12 -> 14, localStorage `"14"`
  - `끝 단계에서 더 가지 않는다`: 16 에서 `increase()` 뒤 16, `canIncrease === false`. 11 에서 `canDecrease === false`
  - `CSS: index.css 의 AG Grid 글자 크기는 변수를 따른다`: `fs` 로 `src/index.css` 를 읽어 `--ag-font-size: var(--grid-font-size, 12px)` 포함, 그리고 `--ag-font-size: 12px` 가 남아 있지 않음(다크 테마 블록 포함)
- [ ] **Step 2: 실행해 실패 확인** - Run: `npx vitest run src/test/GridFontSize.test.tsx` / Expected: 모듈 없음으로 FAIL
- [ ] **Step 3: 구현** - `ThemeContext.tsx` 와 같은 형태. 초기값은 localStorage 값을 `Number` 로 바꿔 `GRID_FONT_SIZES` 에 있을 때만 사용. `useEffect` 로 `document.documentElement.style.setProperty` 와 localStorage 저장. `index.css` 의 `--ag-font-size: 12px` 를 `var(--grid-font-size, 12px)` 로 변경. `main.tsx` 에 Provider 추가
- [ ] **Step 4: 실행해 통과 확인** - 같은 명령 / Expected: PASS. 이어서 `npx vitest run src/test/cssTokens.test.ts` 도 PASS
- [ ] **Step 5: 커밋** - `git add` 위 파일들, `git commit -m "feat: 표 글자 크기 컨텍스트와 CSS 변수 (SYM-n)"`

### Task 2: 헤더 버튼

**Files:**
- Modify: `frontend/src/components/Header.tsx` (다크모드 버튼 앞, `styles.themeBtn` 재사용)
- Modify: `frontend/src/i18n/ko/header.json`, `frontend/src/i18n/en/header.json`
- Test: `frontend/src/test/Header.test.tsx`

**Interfaces:**
- Consumes: `useGridFontSize()` (Task 1)
- Produces: i18n 키 `header:fontSmaller`, `header:fontLarger` (보간 `{{size}}`)
  - ko: `"표 글자 작게 (현재 {{size}}px)"`, `"표 글자 크게 (현재 {{size}}px)"`
  - en: `"Smaller table text (now {{size}}px)"`, `"Larger table text (now {{size}}px)"`

- [ ] **Step 1: 실패하는 테스트 작성** - `renderHeader` 를 `GridFontSizeProvider` 로 감싸는 변형을 추가하고:
  - `글자 크기 버튼 두 개가 현재 크기를 이름에 담는다`: `getByRole("button", { name: "표 글자 크게 (현재 12px)" })`, 작게도 동일
  - `크게를 누르면 이름이 14px 로 바뀌고 저장된다`: 클릭 -> 이름 `"표 글자 크게 (현재 14px)"`, localStorage `"14"`
  - `16px 에서 크게 버튼은 비활성화된다`: `grid_font_size="16"` 저장 후 렌더 -> 크게 버튼 `toBeDisabled()`
- [ ] **Step 2: 실행해 실패 확인** - `npx vitest run src/test/Header.test.tsx` / Expected: 버튼 없음으로 FAIL
- [ ] **Step 3: 구현** - 버튼 글자는 `i18n.language === "ko" ? "가-" : "A-"` 식. `title` 과 `aria-label` 에 위 i18n 문자열. 비활성 시 `opacity: 0.4`, `cursor: "default"`
- [ ] **Step 4: 실행해 통과 확인** - 같은 명령 / Expected: PASS (기존 Header 테스트 포함)
- [ ] **Step 5: 커밋**

### Task 3: 표 안의 고정 글자 크기 정리

> 정정(구현 중 확인): `resetRowHeights()` 는 autoHeight 를 쓰는 표에서 동작하지 않아(AG Grid 35) 이 작업의 코드는 넣지 않았다. 행 높이는 AG Grid 의 ResizeObserver 가 다시 잰다. 대신 `.ag-cell`, `.md-cell`, 수행 표 Result 선택 상자와 첨부파일 이름이 `--grid-font-size` 를 따르게 했다.

**Files:**
- Modify: `frontend/src/index.css` (`.ag-cell`, `.md-cell` 의 font-size)
- Modify: `frontend/src/components/TestRunManager.tsx` (Result 선택 상자, 첨부파일 이름과 삭제 표시)
- Test: `frontend/src/test/gridFontSizeCss.test.ts`, `frontend/e2e/grid-font-size.spec.ts`

- [ ] **Step 1: 구현** - 고정 px 를 `var(--grid-font-size, 12px)` 또는 `inherit` 로 바꾼다. 행 높이 동작 확인은 Task 4 E2E 가 맡는다
- [ ] **Step 2: 타입 체크와 기존 테스트** - Run: `npx tsc -b && npx vitest run` / Expected: 오류 0, 전부 PASS
- [ ] **Step 3: 커밋**

### Task 4: E2E, 매뉴얼, 회귀 체크리스트

**Files:**
- Create: `frontend/e2e/grid-font-size.spec.ts`
- Modify: `frontend/src/pages/UserManualPage.tsx` 와 매뉴얼 i18n (헤더 표에 행 추가, 테마 절 옆에 설명 한 단락)
- Modify: `TC_Manager_Full_Regression_Checklist.xlsx` 체크리스트 시트, `TC_Manager_Regression_Checklist_v2_merged.xlsx` 프론트엔드 시트 (TC 2건: 크기 변경과 유지, 끝 단계 비활성)

- [ ] **Step 1: E2E 작성** - `tc-management.spec.ts` 의 `login` 과 생성 흐름을 따라 프로젝트·시트·행 1개를 만들고 Steps 칸에 여러 줄 텍스트 입력. 그다음:
  - 첫 셀의 `getComputedStyle(...).fontSize` 가 `"12px"`, 행 높이 `h12` 기록
  - `[가+]` 두 번 -> 셀 `"16px"`, 행 높이 `> h12`
  - 새로고침 -> 여전히 `"16px"`, `[가+]` 비활성
  - 끝에서 `[가-]` 로 12px 복구(테스트 데이터 원복 규칙)
- [ ] **Step 2: 실행** - 로컬 서버는 `python scripts/devctl.py up`. Run: `npx playwright test e2e/grid-font-size.spec.ts` / Expected: PASS. 끝나면 `python scripts/devctl.py down`
- [ ] **Step 3: 매뉴얼과 스크린샷** - 헤더 표 행: 영역 "표 글자 크기", 기능 "가- / 가+", 설명 "TC 표와 수행 표의 글자를 11/12/14/16px 중에서 고름. 브라우저에 저장됨". 스크린샷은 기존 capture 스펙 방식으로 16px 상태 한 장
- [ ] **Step 4: 회귀 체크리스트 엑셀** - 기존 행 형식과 ID 규칙(`rules/tc_writing_guide.md`)을 따른다. openpyxl 사용 시 `OPENPYXL_LXML=False`, 저장 뒤 셀 대조
- [ ] **Step 5: 커밋**

### 릴리즈 (QA 2인 통과 뒤)

- 버전: 기존 기능에 옵션 추가라 C 자리. System 2.3.4.1 -> 2.3.5.0, Frontend 1.14.3.1 -> 1.14.4.0
- 순서: 이슈(issuelog, Linear) -> `Release_note.md` -> 이슈 로그 -> 커밋·푸시 -> CI 확인 -> 이슈 종결
