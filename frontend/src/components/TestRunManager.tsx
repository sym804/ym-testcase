import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgGridReact } from "ag-grid-react";
import {
  AllCommunityModule,
  ModuleRegistry,
  type ColDef,
  type CellClassParams,
  type CellStyle,
  type GridApi,
  type GridReadyEvent,
  type CellKeyDownEvent,
  type CellClickedEvent,
  type CellValueChangedEvent,
} from "ag-grid-community";
import { useTranslation } from "react-i18next";
import { API_BASE_URL } from "../api/client";
import { testRunsApi, testCasesApi, attachmentsApi } from "../api";
import type { TestRun, TestResult } from "../types";
import { TestRunStatus } from "../types";
import { AG_GRID_LOCALE_KO } from "../agGridLocaleKo";
import { AG_GRID_LOCALE_EN } from "../agGridLocaleEn";
import toast from "react-hot-toast";
import MarkdownCell from "./MarkdownCell";
import HighlightCell from "./HighlightCell";
import IssueLinkCell from "./IssueLinkCell";
import { priorityCellStyle, priorityDisplayMap } from "../utils/priority";
import RunTreePanel from "./RunTreePanel";
import PreconditionCell from "./PreconditionCell";
import ResultImportModal from "./ResultImportModal";
import { useTestTimer } from "../hooks/useTestTimer";
import { useAttachments } from "../hooks/useAttachments";
import { useResultFilters } from "../hooks/useResultFilters";
import { LARGE_TEXT_EDITOR_PARAMS } from "../utils/gridEditors";
import { translateError } from "../utils/errorMessage";

ModuleRegistry.registerModules([AllCommunityModule]);

interface Props {
  projectId: number;
  project: import("../types").Project;
  /** 열자마자 고를 수행(메인 화면 링크의 ?run=). 고른 뒤 onRunOpened 를 부른다 */
  openRunId?: number | null;
  onRunOpened?: () => void;
}

const RESULT_OPTIONS = ["", "PASS", "FAIL", "BLOCK", "N/A"];

const resultColors: Record<string, { bg: string; fg: string }> = {
  PASS: { bg: "rgba(26, 127, 55, 0.15)", fg: "var(--color-pass)" },
  FAIL: { bg: "rgba(207, 34, 46, 0.15)", fg: "var(--color-fail)" },
  BLOCK: { bg: "rgba(191, 135, 0, 0.15)", fg: "var(--color-block)" },
  "N/A": { bg: "rgba(107, 114, 128, 0.15)", fg: "var(--text-secondary)" },
};

function resultCellStyle(params: CellClassParams) {
  const val = params.value as string;
  const c = resultColors[val];
  const base: CellStyle = { textAlign: "center", display: "flex", alignItems: "center", justifyContent: "center" };
  if (c) return { ...base, backgroundColor: c.bg, color: c.fg, fontWeight: 600 };
  return base;
}

export default function TestRunManager({ projectId, project, openRunId, onRunOpened }: Props) {
  const { t, i18n } = useTranslation("testrun");
  const { t: tcT } = useTranslation("testcase");
  const priorityDisplay = useMemo(() => priorityDisplayMap(tcT), [tcT]);
  const gridLocale = i18n.language === "ko" ? AG_GRID_LOCALE_KO : AG_GRID_LOCALE_EN;
  const canManageRun = project.my_role === "admin" || project.my_role === "tester";
  const canDeleteRun = project.my_role === "admin";
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<TestRun | null>(null);
  const [results, setResults] = useState<TestResult[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(true);
  // 수행 목록을 한 번이라도 받았는지(조회 실패와 "수행 없음" 을 가른다)
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [loadingResults, setLoadingResults] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [form, setForm] = useState({ name: "", version: "", environment: "", round: 1 });
  const [creating, setCreating] = useState(false);
  // 새 런에 담을 시트. 모달을 열 때 전체 선택으로 시작하고 체크를 풀어 줄인다.
  const [newRunSheets, setNewRunSheets] = useState<Set<string>>(new Set());
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [countTick, setCountTick] = useState(0);
  const gridApiRef = useRef<GridApi | null>(null);

  // ── 시트 탭 ──
  type SheetNodeLite = { name: string; tc_count: number; is_folder?: boolean; children?: SheetNodeLite[] };
  const [sheets, setSheets] = useState<SheetNodeLite[]>([]);
  const [activeSheet, setActiveSheet] = useState<string | null>(null);
  const sheetInitRef = useRef(false);
  // 선택된 런에 실제로 들어 있는 시트별 결과 수.
  // 탭 배지를 TC 라이브러리(sheets[].tc_count)가 아니라 이 값으로 표시해야
  // 완료된 런처럼 스냅샷이 고정된 경우에도 배지와 그리드 행 수가 어긋나지 않는다.
  const [runSheetCounts, setRunSheetCounts] = useState<Record<string, number> | null>(null);

  // 런에 담을 수 있는 시트. 목록은 트리로 오므로 펴서 쓴다.
  // 폴더와 TC 가 없는 시트는 담을 것이 없어 뺀다.
  const selectableSheets = useMemo(() => {
    const out: { name: string; tc_count: number }[] = [];
    const walk = (nodes: SheetNodeLite[]) => {
      for (const n of nodes) {
        if (!n.is_folder && (n.tc_count ?? 0) > 0) out.push({ name: n.name, tc_count: n.tc_count });
        if (n.children?.length) walk(n.children);
      }
    };
    walk(sheets);
    return out;
  }, [sheets]);

  // 탭 바에 보여 줄 시트. 시트를 골라 만든 런은 그 범위만 보여 준다.
  // 담기지 않은 시트를 0 짜리 탭으로 남겨 두면 비어 있는 것인지 제외된 것인지 알 수 없다.
  // ★고를 때와 같은 목록(펴 놓은 잎 시트)을 쓴다. 트리 루트만 보면 폴더 밑에 있는
  //   시트로 범위를 잡은 런에서 탭이 하나도 안 나온다.
  const visibleSheets = useMemo(() => {
    const scope = selectedRun?.sheet_names;
    // 범위가 없는(null) 수행은 프로젝트 전체다. 빈 목록은 담은 시트가 없다는 뜻이라
    // 전체로 되돌리지 않는다.
    if (!scope) return selectableSheets;
    return selectableSheets.filter((s) => scope.includes(s.name));
  }, [selectableSheets, selectedRun]);

  // ── Undo 스택 ──
  // ★한 번의 조작(단축키, 드롭다운, 일괄 입력, Shift+클릭 채우기, Ctrl+D, 셀 편집)을 한 묶음으로
  //   기록한다. 단축키와 셀 편집만 기록하던 때는 드롭다운으로 바꾼 직후 Ctrl+Z 를 누르면
  //   그 행이 아니라 한참 전에 단축키로 입력한 다른 행의 결과가 지워진 채 저장됐다.
  type UndoEntry = { rowId: number; field: string; oldValue: string };
  const undoStackRef = useRef<UndoEntry[][]>([]);
  const recordUndo = (entries: UndoEntry[]) => {
    if (entries.length === 0) return;
    undoStackRef.current.push(entries);
    if (undoStackRef.current.length > 50) undoStackRef.current.shift();
  };

  // ★보기 전용: viewer 이거나 완료된 수행. 버튼만 숨기고 결과 드롭다운, 셀 편집, 단축키,
  //   일괄 입력, 첨부, 타이머를 열어 두면 바꾼 뒤 서버가 거절하고 화면이 다시 읽힌다.
  //   완료된 수행을 타이머가 켜진 채 열면 행을 옮길 때마다 오류가 났다.
  const readOnly = !canManageRun || selectedRun?.status === TestRunStatus.COMPLETED;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  // ── 커스텀 훅 ──
  // ★타이머가 잰 시간은 stopTimer 시점에만 확정되므로 그 자리에서 저장까지 해야
  //   한다. 저장 함수는 아래에서 정의되어 여기서는 아직 없으므로 ref 로 잇는다.
  const saveOneResultRef = useRef<((row: TestResult) => Promise<void>) | null>(null);
  // 타이머 시간 저장이 끝났는지. 완료 요청은 이것을 기다린다(먼저 완료되면 늦은 저장이 거절된다).
  const timerSaveRef = useRef<Promise<void> | null>(null);
  const handleTimerElapsed = useCallback((row: { id: number; duration_sec: number }) => {
    timerSaveRef.current = saveOneResultRef.current?.(row as unknown as TestResult) ?? null;
  }, []);

  const {
    timerEnabled, timerRowId, timerDisplay,
    startTimer, stopTimer, toggleTimer,
  } = useTestTimer(gridApiRef, handleTimerElapsed);

  const {
    attachmentsMap, previewImage, setPreviewImage, fileInputRef,
    resetAttachments, seedAttachments, loadAttachmentFor, handleFileUpload,
    handleDeleteAttachment, triggerUpload, handleDropUpload,
  } = useAttachments(gridApiRef, t);

  const {
    filterText, setFilterText,
    filterResult, setFilterResult,
    filterCategory, setFilterCategory,
    filterPriorities, togglePriority,
    categoryOptions, priorityOptions,
    isExternalFilterPresent, doesExternalFilterPass,
    clearFilters,
  } = useResultFilters(gridApiRef, results, t);

  // ── 여러 행 일괄 저장 ──
  // 저장 실패 처리에서 쓰려면 loadRunDetail 보다 앞에 있어야 해서 ref 로 잇는다.
  const selectedRunRef = useRef<TestRun | null>(null);
  const loadRunDetailRef = useRef<((run: TestRun) => void) | null>(null);

  // 저장이 거부되면 서버가 이유를 준다. "저장 실패" 로 뭉개면 무엇이 막혔는지 알 수 없고,
  // 화면 값은 이미 변경된 채로 남아 저장된 것처럼 보인다(SYM-35 와 같은 유형).
  // 이유를 그대로 띄우고 서버 값으로 되돌린다.
  const handleSaveError = useCallback((err: unknown) => {
    const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
    toast.error(detail ? translateError(detail) : t("saveFailed"));
    // 서버 값으로 다시 읽으므로 되돌리기 기록은 더 이상 화면과 맞지 않는다. 남기면 Ctrl+Z 가
    // 실패한 조작 이전 값을 새 토큰으로 저장해, 그 사이 다른 사람이 저장한 값을 덮는다.
    undoStackRef.current = [];
    const run = selectedRunRef.current;
    if (run) loadRunDetailRef.current?.(run);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveManyResults = useCallback(async (rows: TestResult[]) => {
    if (!selectedRun || rows.length === 0) return;
    const payload = rows.map((r) => ({
      test_case_id: r.test_case_id,
      result: r.result === "" ? "NS" : r.result === "N/A" ? "NA" : r.result,
      actual_result: r.actual_result || undefined,
      issue_link: r.issue_link || undefined,
      remarks: r.remarks || undefined,
      duration_sec: r.duration_sec ?? undefined,
      expected_executed_at: resultTokenRef.current[r.test_case_id] ?? undefined,
    }));
    try {
      const saved = await testRunsApi.submitResults(projectId, selectedRun.id, payload);
      rememberTokens(saved);
    } catch (err) {
      handleSaveError(err);
    }
  }, [projectId, selectedRun, handleSaveError]);

  // ── Shift+Click 범위 채우기용 앵커 ──
  const fillAnchorRef = useRef<{ rowIndex: number; field: string; value: string } | null>(null);

  const onCellClicked = useCallback((event: CellClickedEvent) => {
    const field = event.column?.getColId();
    if (!field || field !== "result") return;
    if (readOnlyRef.current) return;

    const browserEvent = event.event as MouseEvent;
    const api = gridApiRef.current;
    if (!api || event.rowIndex == null) return;

    // 일반 클릭은 Shift+클릭 범위 채우기의 앵커만 저장한다.
    // ★Result 열은 편집기를 쓰지 않는다. editable:false 에 커스텀 select 렌더러라
    //   값 변경은 그 select 의 onChange 가 처리한다. 그래서 그리드의 편집 진입
    //   방식(더블클릭이든 단일 클릭이든)과 이 로직은 무관하다.
    //   예전 주석은 "singleClickEdit 에 맡긴다" 고 적혀 있었으나 그 옵션은
    //   Result 열에 적용된 적이 없고, 지금은 그리드에서 아예 제거됐다.
    if (!browserEvent?.shiftKey) {
      fillAnchorRef.current = {
        rowIndex: event.rowIndex,
        field,
        value: event.value as string,
      };
      return;
    }

    if (fillAnchorRef.current && fillAnchorRef.current.field === field) {
      // Shift+Click: 앵커부터 현재 행까지 같은 값으로 채우기
      const anchor = fillAnchorRef.current;
      const startIdx = Math.min(anchor.rowIndex, event.rowIndex);
      const endIdx = Math.max(anchor.rowIndex, event.rowIndex);
      const changed: TestResult[] = [];
      const undo: UndoEntry[] = [];

      api.forEachNodeAfterFilterAndSort((node) => {
        if (node.rowIndex != null && node.rowIndex >= startIdx && node.rowIndex <= endIdx && node.data) {
          undo.push({ rowId: node.data.id, field, oldValue: node.data[field] ?? "" });
          node.data[field] = anchor.value;
          changed.push(node.data);
        }
      });

      if (changed.length > 0) {
        recordUndo(undo);
        api.refreshCells({ force: true });
        setCountTick((t) => t + 1);
        toast.success(t("fillResult", { count: changed.length, value: anchor.value }));
        saveManyResults(changed);
      }
      fillAnchorRef.current = null;
    }
  }, [saveManyResults]);

  const loadRuns = useCallback(async () => {
    setLoadingRuns(true);
    // 목록을 다시 받는 동안에는 수행 링크를 판정하지 않는다
    setRunsLoaded(false);
    try {
      const data = await testRunsApi.list(projectId);
      setRuns(data);
      setRunsLoaded(true);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoadingRuns(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  // ── 시트 목록 로드 ──
  useEffect(() => {
    testCasesApi.listSheets(projectId).then(setSheets).catch(() => {});
  }, [projectId]);

  // ★기본 탭은 트리 루트가 아니라 펴 놓은 잎에서 고른다. 루트 첫 칸이 폴더면
  //   폴더 이름으로 걸러 그리드가 빈 채로 열리고, 아래 보정이 뒤늦게 잎으로
  //   옮기면서 상세를 두 번 받는다. 시트를 폴더 하나에 모아 둔 프로젝트는 루트가
  //   하나라 기본 탭이 전체가 돼, 같은 화면인데 프로젝트 모양에 따라 기본 탭이
  //   갈렸다. 시트 목록이 런보다 늦게 와도 여기서 탭이 정해지며 상세를 다시 받는다.
  useEffect(() => {
    if (sheetInitRef.current) return;
    if (selectableSheets.length > 1) {
      sheetInitRef.current = true;
      setActiveSheet(selectableSheets[0].name);
    }
  }, [selectableSheets]);

  // 고른 시트 밖의 탭이 활성인 채로 그 런을 열면 그리드가 빈 채로 보인다.
  // 범위 안의 첫 시트로 옮긴다.
  useEffect(() => {
    if (!selectedRun) return;
    if (activeSheet && visibleSheets.some((s) => s.name === activeSheet)) return;
    // 시트가 둘 이상이면 "전체" 탭을 그대로 둔다. 하나뿐이면 전체 탭이 없으므로
    // 그 시트를 활성으로 만들어 어느 탭을 보고 있는지 드러낸다.
    if (!activeSheet && visibleSheets.length > 1) return;
    setActiveSheet(visibleSheets[0]?.name ?? null);
  }, [selectedRun, activeSheet, visibleSheets]);

  // 시트 변경 시 선택된 런 다시 로드
  useEffect(() => {
    if (selectedRun) loadRunDetail(selectedRun);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSheet]);

  // ★런 상세는 런 선택과 시트 탭 전환 양쪽에서 다시 부른다. 앞 요청이 늦게 도착하면
  //   이전 런의 결과와 첨부가 지금 보고 있는 런 위에 그려진다. 세대 번호를 붙여
  //   최신 요청만 화면에 반영한다.
  const runDetailSeqRef = useRef(0);
  // 첨부를 이미 통째로 받아 둔 런. 시트 탭만 변경할 때는 다시 받지 않는다.
  const seededRunIdRef = useRef<number | null>(null);

  const loadRunDetail = useCallback(
    async (run: TestRun) => {
      const seq = ++runDetailSeqRef.current;
      const isStale = () => seq !== runDetailSeqRef.current;
      const sameRun = seededRunIdRef.current === run.id;
      setSelectedRun(run);
      setLoadingResults(true);
      if (!sameRun) resetAttachments(); // 다른 런으로 옮길 때만 첨부 캐시를 비운다
      // 되돌리기 기록은 그 수행의 행을 가리킨다. 다른 수행으로 옮기면 비운다.
      if (!sameRun) undoStackRef.current = [];
      try {
        const detail = await testRunsApi.getOne(projectId, run.id);
        if (isStale()) return;
        // 백엔드 값 → 표시 값 변환 (NS→"", NA→"N/A")
        const mapped = (detail.results || []).map((r: TestResult) => ({
          ...r,
          result: r.result === "NS" ? "" : r.result === "NA" ? "N/A" : r.result,
        }));
        resultTokenRef.current = {};
        rememberTokens(mapped);
        // 시트 탭 배지용: 이 런이 실제로 담고 있는 시트별 결과 수
        const counts: Record<string, number> = {};
        for (const r of mapped) {
          const name = r.test_case?.sheet_name || "기본";
          counts[name] = (counts[name] || 0) + 1;
        }
        setRunSheetCounts(counts);
        // 첨부는 런 단위로 한 번에 받아 둔다.
        // 행 포커스 때 하나씩 받으면 그 행을 눌러 보기 전까지 첨부가 없는 것처럼 보인다.
        // 실패해도 결과 표시는 막지 않는다. 이 경우 기존 lazy 로더가 그대로 받아 준다.
        if (!sameRun) {
          try {
            const atts = await attachmentsApi.listByRun(run.id);
            if (isStale()) return;
            seedAttachments(mapped.map((r) => r.id), atts);
            seededRunIdRef.current = run.id;
          } catch { /* 실패하면 표시만 놓친다. 다음 진입에서 다시 받는다 */ }
        }
        if (isStale()) return;
        // ★No 는 저장된 값이 아니라 지금 보고 있는 목록의 순번이다(매뉴얼 규약).
        //   재번호가 전체 탭에만 있었는데, 시트가 둘 이상이면 기본 탭이 첫 시트고
        //   시트를 골라 만든 수행은 전체 탭 자체가 없다. 그래서 실제로 보게 되는
        //   화면은 대부분 재번호가 없는 쪽이었다.
        //   ★시트 순서는 펴 놓은 잎 시트에서 가져온다. 트리 루트만 보면 시트를
        //     폴더 하나에 모아 둔 프로젝트에서 순서도 재번호도 어긋난다.
        const order = selectableSheets.map((s) => s.name);
        const rank = (name?: string | null) => {
          const i = order.indexOf(name || "기본");
          return i === -1 ? order.length : i; // 목록에 없는 시트는 뒤로 보낸다
        };
        // 결과 행은 런에 편입된 순서로 오므로, 런 생성 이후 추가된 TC 는 뒤에 붙는다.
        const view = (
          activeSheet
            ? mapped.filter((r) => r.test_case?.sheet_name === activeSheet)
            : [...mapped]
        ).sort((a, b) => {
          const d = rank(a.test_case?.sheet_name) - rank(b.test_case?.sheet_name);
          return d !== 0 ? d : (a.test_case?.no || 0) - (b.test_case?.no || 0);
        });
        // 이름을 seq 로 두지 않는다. 이 함수의 경합 방어가 걸린 세대 번호가 seq 다.
        let rowSeq = 1;
        setResults(
          view.map((r) => (r.test_case ? { ...r, test_case: { ...r.test_case, no: rowSeq++ } } : r))
        );
      } catch {
        if (!isStale()) toast.error(t("resultLoadFailed"));
      } finally {
        if (!isStale()) setLoadingResults(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, activeSheet, selectableSheets, seedAttachments]
  );

  useEffect(() => { loadRunDetailRef.current = loadRunDetail; }, [loadRunDetail]);
  useEffect(() => { selectedRunRef.current = selectedRun; }, [selectedRun]);

  // ★메인 화면의 수행 링크(?run=<id>)로 들어오면 그 수행을 연다(SYM-225). 주소는 ProjectPage 가
  //   읽어 넘기고, 연 뒤 onRunOpened 로 지운다. 남겨 두면 다른 수행을 골랐다가 새로고침했을 때
  //   링크의 수행으로 되돌아간다.
  //   ★목록을 받은 뒤에만 판정한다. 조회가 실패했을 때 빈 목록으로 판정하면 있는 수행도 "없음" 으로
  //   안내하고 링크를 지운다. 실패하면 링크를 남겨 새로고침으로 다시 열 수 있게 둔다.
  useEffect(() => {
    if (openRunId == null || !runsLoaded) return;
    const target = runs.find((r) => r.id === openRunId);
    if (target) loadRunDetail(target);
    else toast.error(t("runNotFound"));
    onRunOpened?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 수행 목록이 온 뒤 한 번만
  }, [openRunId, runs, runsLoaded]);

  // countTick을 의존성에 넣어 그리드 변경 시 재계산
  const getGridRows = useCallback(() => {
    const rows: TestResult[] = [];
    gridApiRef.current?.forEachNode((node) => { if (node.data) rows.push(node.data); });
    return rows.length > 0 ? rows : results;
  }, [results]);

  const completionRate = useMemo(() => {
    void countTick;
    const rows = getGridRows();
    if (rows.length === 0) return 0;
    const done = rows.filter((r) => r.result && r.result !== "").length;
    return Math.round((done / rows.length) * 100);
  }, [countTick, getGridRows]);

  // 행 포커스 변경 시 타이머 전환 + 첨부파일 lazy 로드
  const onRowFocused = useCallback((rowId: number | null) => {
    if (!rowId) return;
    loadAttachmentFor(rowId);
    if (readOnlyRef.current || !timerEnabled || rowId === timerRowId) return;
    startTimer(rowId);
  }, [timerEnabled, timerRowId, startTimer, loadAttachmentFor]);

  // ── 셀 편집 시 즉시 저장 ──
  //
  // ★타이머는 행마다 따로 둔다. 하나로 두면 0.3초 안에 다른 행을 편집할 때
  //   앞 행의 저장이 통째로 취소되고, 에러도 토스트도 없이 입력이 사라진다.
  //   붙여넣기 뒤 Enter 로 다음 행에 바로 넘어가는 조작에서 물린다.
  //   TC 관리 그리드(TestCaseGrid)는 처음부터 행별 키였고 이쪽만 전역이었다.
  const saveResultRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // 대기 중인 저장을 지금 보내는 함수. 화면을 떠날 때 버리지 않고 보낸다.
  const pendingSaveRef = useRef<Record<string, () => void>>({});
  // 행마다 마지막으로 읽거나 저장한 executed_at. 저장 때 같이 보내 다른 사용자의 저장을 덮지
  // 않게 한다(낙관적 잠금). 그리드 행 데이터를 건드리지 않으려고 ref 에 둔다.
  const resultTokenRef = useRef<Record<number, string | null>>({});
  const rememberTokens = (rows: { test_case_id: number; executed_at: string | null }[]) => {
    for (const r of rows) resultTokenRef.current[r.test_case_id] = r.executed_at ?? null;
  };

  const saveOneResult = useCallback(async (row: TestResult) => {
    if (!selectedRun) return;
    const mapped = {
      test_case_id: row.test_case_id,
      result: row.result === "" ? "NS" : row.result === "N/A" ? "NA" : row.result,
      actual_result: row.actual_result || undefined,
      issue_link: row.issue_link || undefined,
      remarks: row.remarks || undefined,
      // 타이머가 잰 시간. 백엔드는 값이 있을 때만 갱신한다.
      duration_sec: row.duration_sec ?? undefined,
      expected_executed_at: resultTokenRef.current[row.test_case_id] ?? undefined,
    };
    try {
      const saved = await testRunsApi.submitResults(projectId, selectedRun.id, [mapped]);
      rememberTokens(saved);
    } catch (err) {
      handleSaveError(err);
    }
  }, [projectId, selectedRun, handleSaveError]);

  // 타이머가 잰 시간을 저장할 수 있도록 ref 에 최신 함수를 걸어 둔다.
  useEffect(() => {
    saveOneResultRef.current = saveOneResult;
  }, [saveOneResult]);

  // ★언마운트되면 대기 중인 저장 타이머를 거두고 그 저장은 바로 보낸다. 타이머를 남겨 두면
  //   화면을 떠난 뒤 발화해 파괴된 그리드 API 를 만진다. 그렇다고 버리면 셀을 고치고 0.3초 안에
  //   다른 탭으로 옮긴 편집이 알림 없이 사라진다(저장 요청 자체가 나가지 않는다).
  useEffect(() => {
    const timers = saveResultRef.current;
    const pending = pendingSaveRef.current;
    return () => {
      Object.values(timers).forEach((t) => clearTimeout(t));
      Object.values(pending).forEach((flush) => flush());
    };
  }, []);

  // ── 키보드 숏컷: P/F/B/N = 결과 빠른 입력, Ctrl+D = 선택 행 채우기 ──
  // Ctrl+D 로 아래 행에 퍼뜨려도 되는 열. 수행자가 손으로 적는 값만 담는다.
// 저장 본문(saveManyResults)의 화이트리스트에서 duration_sec 를 뺀 것이다.
// 소요(초)는 타이머가 잰 값이라 사람이 퍼뜨릴 값이 아니다.
const FILLABLE_FIELDS = new Set(["result", "actual_result", "issue_link", "remarks"]);

const SHORTCUT_MAP: Record<string, string> = { p: "PASS", f: "FAIL", b: "BLOCK", n: "N/A" };

  const onCellKeyDown = useCallback((event: CellKeyDownEvent) => {
    const e = event.event as KeyboardEvent;
    if (!e) return;
    const api = gridApiRef.current;
    if (!api) return;
    // 보기 전용이면 결과를 바꾸는 단축키를 받지 않는다(이동 키는 그리드가 처리한다)
    if (readOnlyRef.current) return;

    // P/F/B/N 단축키 (편집 중이 아닐 때, Ctrl/Alt 미사용)
    const key = e.key.toLowerCase();
    if (!e.ctrlKey && !e.metaKey && !e.altKey && SHORTCUT_MAP[key]) {
      const col = event.column?.getColId();
      // 편집 가능한 텍스트 셀 편집중이면 무시
      if (col && col !== "result" && col !== "actual_result" && col !== "issue_link" && col !== "remarks") {
        // read-only 컬럼이면 결과 입력
      } else if (col && col !== "result") {
        return; // 텍스트 편집 컬럼에서는 무시
      }

      e.preventDefault();
      const value = SHORTCUT_MAP[key];
      const focusedCell = api.getFocusedCell();
      if (focusedCell) {
        const node = api.getDisplayedRowAtIndex(focusedCell.rowIndex);
        if (node?.data) {
          recordUndo([{ rowId: node.data.id, field: "result", oldValue: node.data.result ?? "" }]);
          node.data.result = value;
          api.refreshCells({ rowNodes: [node], force: true });
          setCountTick((t) => t + 1);
          saveOneResult(node.data);
          // 다음 행으로 포커스 이동
          const nextIdx = focusedCell.rowIndex + 1;
          if (nextIdx < (api.getDisplayedRowCount())) {
            api.setFocusedCell(nextIdx, "result");
          }
        }
      }
      return;
    }

    // Ctrl+D: 현재 셀 값을 선택된 행에 채우기
    if (e.key === "d" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!event.column) return;
      const field = event.column.getColId();
      // ★채워도 되는 열만 통과시킨다. 그냥 두면 node.data[field] 가
      //   "test_case.precondition" 같은 점 찍힌 평평한 키를 새로 만들어, 화면 값은
      //   그대로인데 "채웠다" 토스트가 뜨고 저장 요청까지 나갔다(SYM-110).
      //
      //   ★"editable 이 false 가 아니면 통과" 로 판정하면 안 된다. 판정이 반대로
      //     걸린다. editable 을 아예 안 쓴 열(No, TC ID, Category, Depth, 절차,
      //     기대 결과, 소요)은 undefined 라 통과하고, 정작 Ctrl+D 의 주 용도인
      //     Result 는 커스텀 렌더러를 쓰느라 editable:false 라서 막힌다.
      //     소요(초)는 저장 본문 화이트리스트에도 있어 실제로 측정값이 덮어써진다.
      if (!FILLABLE_FIELDS.has(field)) return;
      const sourceValue = event.value;
      const selectedNodes = api.getSelectedNodes();
      if (selectedNodes.length === 0) return;

      const changed: TestResult[] = [];
      const undo: UndoEntry[] = [];
      selectedNodes.forEach((node) => {
        if (node.data && node !== event.node) {
          undo.push({ rowId: node.data.id, field, oldValue: node.data[field] ?? "" });
          node.data[field] = sourceValue;
          changed.push(node.data);
        }
      });
      if (changed.length > 0) {
        recordUndo(undo);
        api.refreshCells({ force: true });
        setCountTick((t) => t + 1);
        toast.success(t("fillResult", { count: changed.length, value: sourceValue }));
        saveManyResults(changed);
      }
    }

    // Ctrl+Z: Undo
    if (e.key === "z" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      // 셀 편집기 안의 Ctrl+Z 는 입력 중인 글자를 되돌리는 것이다. 가로채지 않는다.
      if (api.getEditingCells().length > 0) return;
      e.preventDefault();
      const group = undoStackRef.current.pop();
      if (!group) { toast(t("undoEmpty")); return; }
      const byId = new Map<number, UndoEntry[]>();
      for (const u of group) byId.set(u.rowId, [...(byId.get(u.rowId) || []), u]);
      const restored: TestResult[] = [];
      api.forEachNode((node) => {
        const entries = node.data ? byId.get(node.data.id) : undefined;
        if (!entries) return;
        // 같은 행이 여러 번 들어 있으면 가장 먼저 기록한 값이 조작 전 값이다
        for (const u of [...entries].reverse()) node.data[u.field] = u.oldValue;
        restored.push(node.data);
      });
      if (restored.length === 0) { toast(t("undoEmpty")); return; }
      api.refreshCells({ force: true });
      setCountTick((t) => t + 1);
      if (restored.length === 1) saveOneResult(restored[0]);
      else saveManyResults(restored);
      toast.success(t("undoDone"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveManyResults, saveOneResult]);

  // ── 선택 행 결과 일괄 입력 ──
  const handleBulkResult = (value: string) => {
    const api = gridApiRef.current;
    if (!api) return;
    const selectedNodes = api.getSelectedNodes();
    if (selectedNodes.length === 0) {
      toast.error(t("selectRowsFirst"));
      return;
    }
    const changed: TestResult[] = [];
    const undo: UndoEntry[] = [];
    selectedNodes.forEach((node) => {
      if (node.data) {
        undo.push({ rowId: node.data.id, field: "result", oldValue: node.data.result ?? "" });
        node.data.result = value;
        changed.push(node.data);
      }
    });
    recordUndo(undo);
    api.refreshCells({ force: true });
    setCountTick((t) => t + 1);
    toast.success(t("bulkResultApplied", { count: selectedNodes.length, value: value || t("bulkResultEmpty") }));
    saveManyResults(changed);
  };

  // ── 결과 일괄 드롭다운 ──
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const bulkMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (bulkMenuRef.current && !bulkMenuRef.current.contains(e.target as Node)) {
        setBulkMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // ── 우선순위 멀티 선택 드롭다운 ──
  const [priorityMenuOpen, setPriorityMenuOpen] = useState(false);
  const priorityMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (priorityMenuRef.current && !priorityMenuRef.current.contains(e.target as Node)) {
        setPriorityMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPriorityMenuOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, []);

  // 런이나 시트를 옮기면 그 아래 그리드가 통째로 변경된다. 열린 메뉴를 그대로 두면
  // 옛 화면에 띄운 것이 새 화면 위에 남는다.
  useEffect(() => {
    setPriorityMenuOpen(false);
  }, [selectedRun, activeSheet]);

  // 버튼에 적는 말. 안 고르면 "전체", 하나면 그 값, 둘 이상이면 개수다.
  // 값을 늘어놓으면 필터바 폭이 값 길이에 따라 들쭉날쭉해진다.
  const priorityLabel =
    filterPriorities.length === 0
      ? t("priorityFilter")
      : filterPriorities.length === 1
        ? t("priorityFilterSelected", { value: (filterPriorities[0] && (priorityDisplay[filterPriorities[0]] ?? filterPriorities[0])) || t("priorityUnset") })
        : t("priorityFilterCount", { count: filterPriorities.length });

  // ── 결과 카운트 ──
  const resultCounts = useMemo(() => {
    void countTick;
    const rows = getGridRows();
    const notEnteredLabel = t("notEntered");
    const counts: Record<string, number> = { PASS: 0, FAIL: 0, BLOCK: 0, "N/A": 0, [notEnteredLabel]: 0 };
    rows.forEach((r) => {
      const val = (r.result as string) || "";
      if (val === "PASS") counts["PASS"]++;
      else if (val === "FAIL") counts["FAIL"]++;
      else if (val === "BLOCK") counts["BLOCK"]++;
      else if (val === "N/A") counts["N/A"]++;
      else counts[notEnteredLabel]++;
    });
    return counts;
  }, [countTick, getGridRows]);

  // 사전조건이 다른 TC 를 참조할 때("TC-002 의 사전조건 참조") 그것을 풀 색인이다.
  // ★런에 담긴 TC 로만 만든다. 프로젝트 전체를 따로 받지 않는 이유는, 런은 기본이
  //   프로젝트 전체라 대개 이것으로 충분하고, 시트를 골라 만든 런에서 다른 시트를
  //   참조하는 경우에만 못 푸는데 그때는 resolveItems 가 안내 문구를 돌려주기 때문이다.
  //   여기서 목록을 더 받으면 수행 화면을 열 때마다 TC 전체 조회가 한 번 더 붙는다.
  const preconditionIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of results) {
      const tc = r.test_case;
      if (tc?.tc_id) map.set(tc.tc_id, tc.precondition || "");
    }
    return map;
  }, [results]);

  // 수행 화면이 TC 에서 가져오는 열은 category, depth1, depth2, priority,
  // test_type, precondition, test_steps, expected_result 여덟이다.
  //
  // ★TestCase.remarks 는 일부러 넣지 않는다. 이 그리드에는 이미 "Remarks" 열이
  //   있는데 그것은 TestResult.remarks(수행 결과 비고)다. 둘을 나란히 두면 같은
  //   이름의 열이 둘이 되어 수행자가 어느 칸에 적어야 할지 헷갈린다. TC 비고는
  //   수행에 쓰는 정보도 아니다. 필요하면 TC 관리 화면에서 본다.
  // ★custom_fields 도 넣지 않는다. 프로젝트마다 열이 달라 동적 생성이 필요한데,
  //   읽기 전용 열 하나를 더하는 이번 범위를 넘는다.
  //
  // 프로젝트의 기본 필드 설정. TC 그리드(TestCaseGrid)와 같은 규칙을 쓴다.
  // ★TC 에서 가져오는 열에만 건다. 수행 전용 열(Result, Actual Result, 첨부,
  //   소요, 그리고 TestResult.remarks)은 이 설정의 대상이 아니다. 특히 remarks 는
  //   이름만 같고 다른 값이라(여기는 TestResult, 설정은 TestCase) 섞으면 결과 비고가
  //   TC 비고 설정에 휘둘려 사라진다.
  const fc = project.field_config;
  const fieldDisplay = useCallback(
    (key: string, defaultName: string) => ({
      name: fc?.[key]?.display_name || defaultName,
      visible: fc?.[key]?.visible !== false,
    }),
    [fc],
  );

  const columnDefs = useMemo<ColDef[]>(
    () => {
      const cols: (ColDef & { _key?: string })[] = [
      {
        field: "test_case.no",
        headerName: "No",
        width: 60,
        valueGetter: (params) => params.data?.test_case?.no ?? "",
      },
      {
        _key: "tc_id", field: "test_case.tc_id",
        headerName: fieldDisplay("tc_id", "TC ID").name,
        width: 100,
        valueGetter: (params) => params.data?.test_case?.tc_id || "",
        cellRenderer: HighlightCell,
      },
      {
        _key: "category", field: "test_case.category",
        headerName: fieldDisplay("category", "Category").name,
        width: 100,
        valueGetter: (params) => params.data?.test_case?.category || "",
        cellRenderer: HighlightCell,
      },
      {
        _key: "depth1", field: "test_case.depth1",
        headerName: fieldDisplay("depth1", "Depth 1").name,
        width: 120,
        valueGetter: (params) => params.data?.test_case?.depth1 || "",
        cellRenderer: HighlightCell,
      },
      {
        _key: "depth2", field: "test_case.depth2",
        headerName: fieldDisplay("depth2", "Depth 2").name,
        width: 120,
        valueGetter: (params) => params.data?.test_case?.depth2 || "",
        cellRenderer: HighlightCell,
      },
      {
        _key: "priority", field: "test_case.priority",
        headerName: fieldDisplay("priority", "Priority").name,
        width: 80,
        valueGetter: (params) => params.data?.test_case?.priority || "",
        // TC 관리 그리드와 같은 색과 표시 이름. 값 자체(필터, 정렬)는 원문 그대로다.
        cellStyle: priorityCellStyle,
        valueFormatter: (params) => priorityDisplay[params.value] ?? params.value,
      },
      {
        _key: "test_type", field: "test_case.test_type",
        headerName: fieldDisplay("test_type", "Platform").name,
        width: 110,
        cellClass: "ag-cell-center",
        // 사전조건과 같다. TC 원문은 TC 관리 화면에서만 고친다.
        editable: false,
        valueGetter: (params) => params.data?.test_case?.test_type || "",
      },
      {
        _key: "precondition", field: "test_case.precondition",
        headerName: fieldDisplay("precondition", "Precondition").name,
        minWidth: 260, flex: 1.5,
        wrapText: true,
        autoHeight: true,
        cellClass: "ag-cell-left",
        // ★읽기 전용이다. 수행 화면에서 고치면 TC 원문이 변경되어 같은 TC 를 담은
        //   다른 런의 기준까지 흔들린다. TC 원문은 TC 관리 화면에서만 고친다.
        editable: false,
        // 참조는 셀 안에 펼치지 않고 PreconditionCell 이 띄우는 툴팁으로만 보인다.
        cellRenderer: PreconditionCell,
        valueGetter: (params) => params.data?.test_case?.precondition || "",
      },
      {
        _key: "test_steps", field: "test_case.test_steps",
        headerName: fieldDisplay("test_steps", "Test Steps").name,
        minWidth: 350, flex: 2,
        wrapText: true,
        autoHeight: true,
        cellClass: "ag-cell-left",
        cellRenderer: MarkdownCell,
        valueGetter: (params) => params.data?.test_case?.test_steps || "",
      },
      {
        _key: "expected_result", field: "test_case.expected_result",
        headerName: fieldDisplay("expected_result", "Expected").name,
        minWidth: 300, flex: 2,
        wrapText: true,
        autoHeight: true,
        cellClass: "ag-cell-left",
        cellRenderer: MarkdownCell,
        valueGetter: (params) => params.data?.test_case?.expected_result || "",
      },
      {
        field: "result",
        headerName: "Result",
        width: 100,
        editable: false,
        cellStyle: resultCellStyle,
        cellRenderer: (params: { data: TestResult; node: { rowIndex: number } }) => {
          const row = params.data;
          if (!row) return null;
          return (
            <select
              value={row.result || ""}
              disabled={readOnly}
              onChange={(e) => {
                const newVal = e.target.value;
                recordUndo([{ rowId: row.id, field: "result", oldValue: row.result ?? "" }]);
                row.result = newVal;
                gridApiRef.current?.refreshCells({ rowNodes: [gridApiRef.current.getRowNode(String(row.id))!], columns: ["result"], force: true });
                saveOneResult(row);
                setCountTick((t) => t + 1);
                // 앵커 저장 (Shift+클릭 채우기용)
                fillAnchorRef.current = {
                  rowIndex: params.node.rowIndex,
                  field: "result",
                  value: newVal,
                };
              }}
              style={{
                width: "100%",
                height: "100%",
                border: "none",
                background: "transparent",
                color: "inherit",
                // 표 글자 크기(가- / 가+)를 따른다. 고정 px 이면 16px 에서도 12px 로 남는다
                fontSize: "inherit",
                fontWeight: 600,
                cursor: readOnly ? "default" : "pointer",
                textAlign: "center",
                outline: "none",
              }}
            >
              {RESULT_OPTIONS.map((v) => (
                <option key={v} value={v}>{v === "" ? t("notEntered") : v}</option>
              ))}
            </select>
          );
        },
      },
      {
        field: "actual_result",
        headerName: "Actual Result",
        width: 200,
        wrapText: true,
        autoHeight: true,
        editable: !readOnly,
        cellEditor: "agLargeTextCellEditor",
        cellEditorParams: LARGE_TEXT_EDITOR_PARAMS,
        cellEditorPopup: true,
        cellClass: "ag-cell-left",
        cellRenderer: MarkdownCell,
      },
      {
        field: "issue_link",
        headerName: "Issue Link",
        width: 140,
        editable: !readOnly,
        // 이슈 키나 주소면 옆에 ↗ 를 붙여 이슈 관리 도구로 연다(SYM-123)
        cellRenderer: IssueLinkCell,
      },
      ...(timerEnabled ? [{
        field: "duration_sec",
        headerName: t("durationSec"),
        width: 80,
        valueFormatter: (params: { value: unknown }) => {
          const v = params.value as number;
          if (!v) return "";
          return v < 60 ? `${v.toFixed(0)}s` : `${(v / 60).toFixed(1)}m`;
        },
      }] : []),
      {
        field: "attachments",
        headerName: t("attachment"),
        width: 140,
        cellRenderer: (params: { data: TestResult }) => {
          const row = params.data;
          if (!row) return null;
          const atts = attachmentsMap[row.id] || [];
          return (
            <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", padding: "2px 0" }}>
              {atts.map((att) => (
                <span key={att.id} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                  <span
                    style={{
                      fontSize: "calc(var(--grid-font-size, 12px) - 1px)",
                      color: "#2563EB",
                      cursor: "pointer",
                      textDecoration: "underline",
                      maxWidth: 70,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      display: "inline-block",
                    }}
                    title={att.filename}
                    onClick={(e) => {
                      e.stopPropagation();
                      // ★fetch 로 blob 을 받지 않고 주소를 그대로 img 에 준다. 배포에서는 다운로드가
                      //   저장소 서명 주소로 302 되는데, fetch(credentials: include) 는 교차 출처
                      //   리다이렉트에서 CORS 에 막힌다. img 는 CORS 없이 따라간다. 실패는 img 의
                      //   onError 가 알린다.
                      setPreviewImage({ url: `${API_BASE_URL}${attachmentsApi.downloadUrl(att.id)}`, filename: att.filename });
                    }}
                  >
                    {att.filename}
                  </span>
                  {!readOnly && (
                    <span
                      style={{ fontSize: "calc(var(--grid-font-size, 12px) - 1px)", color: "var(--color-fail)", cursor: "pointer", fontWeight: 700 }}
                      title={t("common:delete")}
                      onClick={(e) => { e.stopPropagation(); handleDeleteAttachment(att.id, row.id); }}
                    >×</span>
                  )}
                </span>
              ))}
              {!readOnly && (
                <button
                  style={{
                    fontSize: 14,
                    border: "1px solid var(--border-input)",
                    borderRadius: 4,
                    backgroundColor: "var(--bg-input)",
                    color: "#64748B",
                    cursor: "pointer",
                    padding: "0 5px",
                    lineHeight: "20px",
                  }}
                  title={t("imageAttach")}
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerUpload(row.id);
                  }}
                >
                  +
                </button>
              )}
            </div>
          );
        },
      },
      {
        field: "remarks",
        headerName: "Remarks",
        minWidth: 200,
        flex: 1,
        editable: !readOnly,
        wrapText: true,
        autoHeight: true,
        // ★큰 편집기를 지정하지 않으면 기본 agTextCellEditor(<input type="text">)가
        //   열리고, HTML input 은 값 설정 단계에서 CR/LF 를 지운다. 여러 줄 메모를
        //   열었다 Enter/Tab 으로 빠져나오기만 해도 줄바꿈이 사라진다.
        //   SYM-25 를 고칠 때 TC 그리드만 손대고 이쪽이 빠졌다.
        cellEditor: "agLargeTextCellEditor",
        cellEditorParams: LARGE_TEXT_EDITOR_PARAMS,
        cellEditorPopup: true,
        cellClass: "ag-cell-left",
        cellRenderer: MarkdownCell,
      },
      ];

      // _key 가 붙은 것은 TC 에서 가져오는 열이라 프로젝트 설정을 따른다.
      // 없는 것은 수행 전용 열이라 늘 보인다.
      return cols
        .filter((c) => !c._key || fieldDisplay(c._key, "").visible)
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        .map(({ _key, ...rest }) => rest);
    },
    // ★t 를 넣는다. 빼 두면 언어를 변경해도 헤더가 옛 언어로 남는다. 첨부 맵이
    //   변경될 때(다른 런을 열 때) 우연히 갱신되는 것에 기대고 있었다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attachmentsMap, timerEnabled, t, fieldDisplay, priorityDisplay, readOnly]
  );

  const defaultColDef = useMemo<ColDef>(
    () => ({ resizable: true, sortable: true, tooltipShowDelay: 300, wrapText: true, autoHeight: true }),
    []
  );

  const onCellValueChanged = useCallback((event: CellValueChangedEvent) => {
    if (!event.data) return;
    // Undo 스택에 기록
    if (event.column && event.oldValue !== event.newValue) {
      recordUndo([{ rowId: event.data.id, field: event.column.getColId(), oldValue: event.oldValue ?? "" }]);
    }
    // 카운트 뱃지 갱신
    setCountTick((t) => t + 1);
    // debounce로 즉시 저장. 키는 행(TC)이다.
    const saveKey = String(event.data?.test_case_id ?? event.data?.id ?? "");
    if (saveResultRef.current[saveKey]) clearTimeout(saveResultRef.current[saveKey]);
    const flush = () => {
      delete saveResultRef.current[saveKey];
      delete pendingSaveRef.current[saveKey];
      saveOneResult(event.data);
    };
    pendingSaveRef.current[saveKey] = flush;
    saveResultRef.current[saveKey] = setTimeout(flush, 300);
  }, [saveOneResult]);

  const handleDelete = async () => {
    if (!selectedRun) return;
    if (!confirm(t("deleteConfirm", { name: selectedRun.name }))) return;
    try {
      await testRunsApi.delete(projectId, selectedRun.id);
      toast.success(t("deleteSuccess"));
      setSelectedRun(null);
      setResults([]);
      loadRuns();
    } catch {
      toast.error(t("deleteFailed"));
    }
  };

  const handleClone = async () => {
    if (!selectedRun) return;
    if (!confirm(t("cloneConfirm", { name: selectedRun.name }))) return;
    try {
      const cloned = await testRunsApi.clone(projectId, selectedRun.id);
      toast.success(t("cloneSuccess"));
      loadRuns();
      loadRunDetail(cloned);
    } catch {
      toast.error(t("cloneFailed"));
    }
  };

  // 다음 회차: 이름은 그대로, 회차 +1, 결과는 NS. 진행 중이면 먼저 완료 처리할지 묻는다.
  const handleNextRound = async () => {
    if (!selectedRun) return;
    const nextRound = Math.max(...runs.filter((r) => r.name === selectedRun.name).map((r) => r.round), selectedRun.round) + 1;
    if (!confirm(t("nextRoundConfirm", { name: selectedRun.name, round: nextRound }))) return;
    try {
      if (selectedRun.status !== TestRunStatus.COMPLETED && confirm(t("nextRoundCompleteFirst"))) {
        await testRunsApi.complete(projectId, selectedRun.id);
      }
      const created = await testRunsApi.clone(projectId, selectedRun.id, { next_round: true });
      toast.success(t("nextRoundSuccess", { round: created.round }));
      loadRuns();
      loadRunDetail(created);
    } catch {
      toast.error(t("nextRoundFailed"));
    }
  };

  const handleComplete = async () => {
    if (!selectedRun) return;
    // 완료하면 보기 전용이 되어 타이머 배지가 숨는다. 재는 중이던 시간은 지금 저장하고 멈춘다.
    // 그대로 두면 숨은 채 계속 돌다가 "다시 수행" 뒤 완료 기간까지 더해 저장된다.
    timerSaveRef.current = null;
    stopTimer();
    if (timerSaveRef.current) await timerSaveRef.current;
    // 전체 결과 조회 (모든 시트 포함 - 현재 화면은 시트 필터링된 상태일 수 있음)
    try {
      const fullDetail = await testRunsApi.getOne(projectId, selectedRun.id);
      const allResults = fullDetail.results || [];
      const nsCount = allResults.filter((r: TestResult) => !r.result || r.result === "NS").length;
      if (nsCount > 0) {
        const proceed = confirm(
          t("completeConfirmWithNS", { count: nsCount })
        );
        if (!proceed) return;
      } else {
        if (!confirm(t("completeConfirm"))) return;
      }
    } catch {
      if (!confirm(t("completeCheckFailed"))) return;
    }
    try {
      await testRunsApi.complete(projectId, selectedRun.id);
      toast.success(t("completeSuccess"));
      loadRuns();
      setSelectedRun((prev) =>
        prev ? { ...prev, status: TestRunStatus.COMPLETED } : null
      );
    } catch {
      toast.error(t("completeFailed"));
    }
  };

  const handleCreateRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error(t("nameRequired"));
      return;
    }
    setCreating(true);
    try {
      // 전부 고른 것은 범위를 두지 않은 것과 같다. 그때는 보내지 않아 프로젝트
      // 전체를 담는 기존 런과 같게 만든다.
      const picked = selectableSheets.filter((sh) => newRunSheets.has(sh.name)).map((sh) => sh.name);
      const scoped = picked.length > 0 && picked.length < selectableSheets.length;
      const newRun = await testRunsApi.create(projectId, {
        ...form,
        ...(scoped ? { sheet_names: picked } : {}),
      });
      toast.success(t("createSuccess"));
      setShowModal(false);
      setForm({ name: "", version: "", environment: "", round: 1 });
      loadRuns();
      loadRunDetail(newRun);
    } catch {
      toast.error(t("createFailed"));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div style={styles.wrapper}>
      {/* Left panel: Run list */}
      {!panelCollapsed && (
        <div style={styles.leftPanel}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border-color)" }}>
            <h3 style={{ ...styles.panelTitle, borderBottom: "none" }}>{t("runList")}</h3>
            <button
              style={styles.collapseBtn}
              onClick={() => setPanelCollapsed(true)}
              title={t("hidePanel")}
            >
              ◀
            </button>
          </div>
          {/* 버전 -> 수행 이름 -> 회차 트리. 예전 한 줄 목록은 수행이 늘면 회차가 흩어졌다(09-30) */}
          {loadingRuns ? (
            <div style={styles.loadingText}>{t("common:loadingData")}</div>
          ) : runs.length === 0 ? (
            <div style={styles.emptyText}>{t("noRuns")}</div>
          ) : (
            <RunTreePanel runs={runs} selectedRunId={selectedRun?.id ?? null} onSelect={loadRunDetail} />
          )}
          {canManageRun && (
            <button style={styles.newRunBtn} onClick={() => { setNewRunSheets(new Set(selectableSheets.map((sh) => sh.name))); setShowModal(true); }}>
              {t("newRun")}
            </button>
          )}
        </div>
      )}

      {/* Right panel: Run detail */}
      <div style={styles.rightPanel}>
        {!selectedRun ? (
          <div style={styles.placeholder}>
            {panelCollapsed && (
              <button
                style={{ ...styles.collapseBtn, marginRight: 12 }}
                onClick={() => setPanelCollapsed(false)}
                title={t("showPanel")}
              >
                ▶
              </button>
            )}
            {runs.length === 0 ? (
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 48, marginBottom: 16, opacity: 0.3 }}>📋</div>
                <div style={{ fontSize: 16, color: "var(--text-secondary)", marginBottom: 20 }}>
                  {t("noRuns")}
                </div>
                {canManageRun && (
                  <button
                    style={{
                      padding: "10px 24px",
                      fontSize: 15,
                      fontWeight: 600,
                      backgroundColor: "var(--accent)",
                      color: "#fff",
                      border: "none",
                      borderRadius: 6,
                      cursor: "pointer",
                    }}
                    onClick={() => { setNewRunSheets(new Set(selectableSheets.map((sh) => sh.name))); setShowModal(true); }}
                  >
                    {t("newRun")}
                  </button>
                )}
              </div>
            ) : (
              t("selectRun")
            )}
          </div>
        ) : (
          <>
            <div style={styles.runHeader}>
              {panelCollapsed && (
                <button
                  style={{ ...styles.collapseBtn, marginRight: 8 }}
                  onClick={() => setPanelCollapsed(false)}
                  title={t("showPanel")}
                >
                  ▶
                </button>
              )}
              <div>
                <h3 style={styles.runHeaderTitle}>{selectedRun.name}</h3>
                <div style={styles.runHeaderMeta}>
                  {t("version")}: {selectedRun.version || "-"} | {t("environment")}:{" "}
                  {selectedRun.environment || "-"} | {t("round")}: R{selectedRun.round}
                </div>
              </div>
              <div style={styles.runActions}>
                {canDeleteRun && (
                  <button style={styles.btnDanger} onClick={handleDelete}>
                    {t("deleteRun")}
                  </button>
                )}
                {canManageRun && (
                  <>
                    <button style={styles.btnGhost} onClick={handleNextRound} data-testid="next-round">
                      {t("nextRound")}
                    </button>
                    <button style={styles.btnGhost} onClick={handleClone}>
                      {t("cloneRun")}
                    </button>
                  </>
                )}
                <button style={styles.btnGhost} onClick={async () => {
                  if (!selectedRun) return;
                  try {
                    const blob = await testRunsApi.exportExcel(projectId, selectedRun.id);
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${selectedRun.name}_results.xlsx`;
                    a.click();
                    URL.revokeObjectURL(url);
                    toast.success(t("excelDownload"));
                  } catch { toast.error(t("excelExportFailed")); }
                }}>
                  Excel
                </button>
                {canManageRun && selectedRun.status !== TestRunStatus.COMPLETED && (
                  <button style={styles.btnGhost} onClick={() => setShowImport(true)} data-testid="import-results">
                    {t("importResults")}
                  </button>
                )}
                {canManageRun && (selectedRun.status !== TestRunStatus.COMPLETED ? (
                  <button style={styles.btnComplete} onClick={handleComplete}>
                    {t("completeRun")}
                  </button>
                ) : (
                  <button style={{ ...styles.btnComplete, backgroundColor: "#D97706" }} onClick={async () => {
                    if (!confirm(t("reopenConfirm"))) return;
                    try {
                      await testRunsApi.reopen(projectId, selectedRun.id);
                      toast.success(t("reopenSuccess"));
                      loadRuns();
                      setSelectedRun((prev) => prev ? { ...prev, status: TestRunStatus.IN_PROGRESS, completed_at: undefined } : null);
                    } catch {
                      toast.error(t("reopenFailed"));
                    }
                  }}>
                    {t("reopenRun")}
                  </button>
                ))}
              </div>
            </div>

            {/* Toolbar: bulk result + progress + counts */}
            <div style={styles.toolbar}>
              <div style={styles.toolbarLeft}>
                {!readOnly && (<>
                <div style={{ position: "relative" }} ref={bulkMenuRef}>
                  <button
                    style={styles.btnGhost}
                    onClick={() => setBulkMenuOpen((v) => !v)}
                  >
                    {t("bulkResultInput")}
                  </button>
                  {bulkMenuOpen && (
                    <div style={styles.bulkMenu}>
                      {RESULT_OPTIONS.filter((v) => v !== "NS").map((val) => (
                        <button
                          key={val}
                          style={{
                            ...styles.bulkMenuBtn,
                            backgroundColor: resultColors[val]?.bg || "#F8FAFC",
                            color: resultColors[val]?.fg || "#334155",
                          }}
                          onClick={() => { handleBulkResult(val); setBulkMenuOpen(false); }}
                        >
                          {val === "" ? t("notEntered") : val}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <span style={styles.hintText}>{t("shortcutHint")}</span>
                <button
                  style={{
                    ...styles.timerToggleBtn,
                    ...(timerEnabled ? styles.timerToggleBtnActive : {}),
                  }}
                  onClick={toggleTimer}
                  title={timerEnabled ? t("timerOff") : t("timerOn")}
                >
                  ⏱
                </button>
                {timerEnabled && timerRowId && (
                  <span style={styles.timerBadge}>
                    {timerDisplay || "0:00"}
                    <button style={styles.timerStopBtn} onClick={stopTimer} title={t("timerStop")}>■</button>
                  </span>
                )}
                </>)}
              </div>
              <div style={styles.toolbarRight}>
                <div style={styles.countBadges}>
                  {Object.entries(resultCounts).map(([key, count]) => (
                    <span
                      key={key}
                      style={{
                        ...styles.countBadge,
                        backgroundColor: resultColors[key]?.bg || (key === t("notEntered") ? "rgba(220, 38, 38, 0.1)" : "var(--bg-input)"),
                        color: resultColors[key]?.fg || (key === t("notEntered") ? "var(--color-fail)" : "var(--text-secondary)"),
                      }}
                    >
                      {key} {count}
                    </span>
                  ))}
                </div>
                <span style={styles.progressText}>{t("progressRate", { rate: completionRate })}</span>
              </div>
            </div>

            {/* Progress bar */}
            <div style={styles.progressWrapper}>
              <div style={styles.progressBg}>
                <div
                  style={{
                    ...styles.progressBar,
                    width: `${completionRate}%`,
                  }}
                />
              </div>
            </div>

            {/* Filter bar */}
            <div style={styles.filterBar}>
              <input
                style={styles.filterInput}
                type="text"
                placeholder={t("searchPlaceholder")}
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
              />
              <select style={styles.filterSelect} value={filterResult} onChange={(e) => setFilterResult(e.target.value)}>
                <option value="">{t("resultFilter")}</option>
                {["PASS", "FAIL", "BLOCK", "N/A", t("notEntered")].map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
              <select style={styles.filterSelect} value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
                <option value="">{t("categoryFilter")}</option>
                {categoryOptions.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
              <div style={{ position: "relative" }} ref={priorityMenuRef}>
                <button
                  type="button"
                  style={{
                    ...styles.filterSelect,
                    ...(filterPriorities.length > 0 ? styles.filterSelectActive : null),
                  }}
                  aria-haspopup="true"
                  aria-expanded={priorityMenuOpen}
                  onClick={() => setPriorityMenuOpen((v) => !v)}
                >
                  {priorityLabel} ▾
                </button>
                {priorityMenuOpen && (
                  <div style={styles.priorityMenu}>
                    {priorityOptions.length === 0 && (
                      <span style={styles.priorityMenuEmpty}>{t("priorityFilterEmpty")}</span>
                    )}
                    {priorityOptions.map((v) => (
                      <label key={v || "__unset__"} style={styles.priorityMenuItem}>
                        <input
                          type="checkbox"
                          checked={filterPriorities.includes(v)}
                          onChange={() => togglePriority(v)}
                        />
                        {/* 칸과 같은 표시 이름. 값(v)은 원문 그대로 필터에 쓴다 */}
                        {(v && (priorityDisplay[v] ?? v)) || t("priorityUnset")}
                      </label>
                    ))}
                  </div>
                )}
              </div>
              {(filterText || filterResult || filterCategory || filterPriorities.length > 0) && (
                <button
                  style={styles.filterClearBtn}
                  onClick={clearFilters}
                >
                  {t("common:reset")}
                </button>
              )}
            </div>

            {/* Grid */}
            <div
              className="ag-theme-alpine"
              style={{ height: "calc(100vh - 320px)", width: "100%" }}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
              onDrop={(e) => {
                e.preventDefault();
                // 보기 전용이면 끌어 놓은 이미지도 올리지 않는다(+ 버튼만 숨기면 이 길이 남는다)
                if (readOnlyRef.current) return;
                const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
                if (files.length === 0) { toast.error(t("imageDropOnly")); return; }
                const focused = gridApiRef.current?.getFocusedCell();
                if (!focused) { toast.error(t("selectGridRow")); return; }
                const node = gridApiRef.current?.getDisplayedRowAtIndex(focused.rowIndex);
                const resultId = node?.data?.id;
                if (!resultId) return;
                handleDropUpload(resultId, files);
              }}
            >
              {loadingResults ? (
                <div style={{ textAlign: "center", padding: 40, color: "var(--text-secondary)" }}>
                  {t("common:loadingData")}
                </div>
              ) : (
                <AgGridReact
                  rowData={results}
                  columnDefs={columnDefs}
                  defaultColDef={defaultColDef}
                  localeText={gridLocale}
                  rowSelection={{ mode: "multiRow", checkboxes: true, headerCheckbox: true }}
                  onGridReady={(params: GridReadyEvent) => {
                    gridApiRef.current = params.api;
                  }}
                  onCellValueChanged={onCellValueChanged}
                  onCellKeyDown={onCellKeyDown}
                  onCellClicked={onCellClicked}
                  onCellFocused={(e) => {
                    if (e.rowIndex != null) {
                      const node = gridApiRef.current?.getDisplayedRowAtIndex(e.rowIndex);
                      if (node?.data?.id) onRowFocused(node.data.id);
                    }
                  }}
                  context={{ searchKeyword: filterText, preconditionIndex, trackerUrl: project.jira_base_url, tracker: project.issue_tracker }}
                  // ★클릭 한 번에 편집기를 열지 않는다(더블클릭 · F2 · 바로 타이핑으로 연다).
                  //   절차나 기대 결과를 복사하려는데 편집기가 열려 막혔다. 읽기 전용
                  //   열이라 편집도 안 되면서 복사도 안 되는 상태였다. 두 값은 한 쌍이라
                  //   singleClickEdit 을 되살리면 아래 텍스트 선택이 사실상 무효가 된다.
                  enableCellTextSelection={true}
                  // AG Grid 가 텍스트 선택과 함께 켜라고 요구한다. 없으면 DOM 순서가
                  // 화면 순서와 달라져 여러 행에 걸친 선택 범위가 엉뚱하게 잡힌다.
                  ensureDomOrder={true}
                  stopEditingWhenCellsLoseFocus={true}
                  suppressRowClickSelection={true}
                  getRowId={(params) => String(params.data.id)}
                  isExternalFilterPresent={isExternalFilterPresent}
                  doesExternalFilterPass={doesExternalFilterPass}
                />
              )}
            </div>
          </>
        )}
        {/* ── 시트 탭 바 (그리드 하단) ── */}
        {/* results.length 조건을 두지 않는다: 결과 0건 시트를 선택했을 때 탭 바가 사라져
            다른 시트로 되돌아갈 수 없게 되는 막다른 길이 생긴다 */}
        {visibleSheets.length >= 1 && !(visibleSheets.length === 1 && visibleSheets[0].name === "기본") && selectedRun && (
          <div style={sheetTabStyles.bar}>
            {visibleSheets.map((s) => (
              <div
                key={s.name}
                style={{
                  ...sheetTabStyles.tab,
                  ...(activeSheet === s.name ? sheetTabStyles.tabActive : {}),
                }}
                onClick={() => setActiveSheet(s.name)}
              >
                {s.name}
                <span style={sheetTabStyles.badge}>
                  {runSheetCounts ? (runSheetCounts[s.name] || 0) : s.tc_count}
                </span>
              </div>
            ))}
            {visibleSheets.length > 1 && (
              <div
                style={{
                  ...sheetTabStyles.tab,
                  ...(activeSheet === null ? sheetTabStyles.tabActive : {}),
                }}
                onClick={() => setActiveSheet(null)}
              >
                {t("common:all")}
                <span style={sheetTabStyles.badge}>
                  {runSheetCounts
                    ? Object.values(runSheetCounts).reduce((a, n) => a + n, 0)
                    : visibleSheets.reduce((a, s) => a + s.tc_count, 0)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Hidden file input for image upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={handleFileUpload}
      />

      {/* Image Preview Modal */}
      {previewImage && (
        <div
          style={styles.overlay}
          onClick={() => setPreviewImage(null)}
        >
          <div
            style={{
              backgroundColor: "var(--bg-card)",
              borderRadius: 12,
              padding: 16,
              maxWidth: "90vw",
              maxHeight: "90vh",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              boxShadow: "0 8px 32px rgba(0,0,0,0.25)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              width: "100%",
              marginBottom: 12,
            }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
                {previewImage.filename}
              </span>
              <button
                style={{
                  border: "none",
                  background: "none",
                  fontSize: 20,
                  cursor: "pointer",
                  color: "var(--text-secondary)",
                  padding: "0 4px",
                }}
                onClick={() => setPreviewImage(null)}
              >
                ✕
              </button>
            </div>
            <img
              src={previewImage.url}
              alt={previewImage.filename}
              style={{
                maxWidth: "85vw",
                maxHeight: "80vh",
                objectFit: "contain",
                borderRadius: 8,
              }}
              onError={() => {
                // 권한이 없거나 저장소에 없는 파일이면 깨진 이미지 모달을 남기지 않고 닫는다.
                toast.error(t("imageLoadFailed"));
                setPreviewImage(null);
              }}
            />
          </div>
        </div>
      )}

      {/* Create Modal */}
      {showModal && (
        <div style={styles.overlay} onClick={() => setShowModal(false)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={styles.modalTitle}>{t("createTitle")}</h2>
            <form onSubmit={handleCreateRun} style={styles.modalForm}>
              <label style={styles.label}>{t("runName")}</label>
              <input
                style={styles.input}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={t("runNamePlaceholder")}
                autoFocus
              />
              <label style={styles.label}>{t("version")}</label>
              <input
                style={styles.input}
                value={form.version}
                onChange={(e) => setForm({ ...form, version: e.target.value })}
                placeholder={t("versionPlaceholder")}
              />
              <label style={styles.label}>{t("environment")}</label>
              <input
                style={styles.input}
                value={form.environment}
                onChange={(e) =>
                  setForm({ ...form, environment: e.target.value })
                }
                placeholder={t("environmentPlaceholder")}
              />
              <label style={styles.label}>{t("round")}</label>
              <select
                style={styles.input}
                value={form.round}
                onChange={(e) =>
                  setForm({ ...form, round: Number(e.target.value) })
                }
              >
                <option value={1}>R1</option>
                <option value={2}>R2</option>
                <option value={3}>R3</option>
              </select>
              {selectableSheets.length > 1 && (
                <>
                  <div style={runSheetPickStyles.head}>
                    <label style={styles.label}>{t("runSheets")}</label>
                    <div style={{ display: "flex", gap: 10 }}>
                      <button
                        type="button"
                        style={runSheetPickStyles.linkBtn}
                        onClick={() => setNewRunSheets(new Set(selectableSheets.map((sh) => sh.name)))}
                      >
                        {t("common:selectAll")}
                      </button>
                      <button
                        type="button"
                        style={runSheetPickStyles.linkBtn}
                        onClick={() => setNewRunSheets(new Set())}
                      >
                        {t("common:deselectAll")}
                      </button>
                    </div>
                  </div>
                  <div style={runSheetPickStyles.list}>
                    {selectableSheets.map((sh) => (
                      <label key={sh.name} style={runSheetPickStyles.row}>
                        <input
                          type="checkbox"
                          checked={newRunSheets.has(sh.name)}
                          onChange={(e) => {
                            const next = new Set(newRunSheets);
                            if (e.target.checked) next.add(sh.name); else next.delete(sh.name);
                            setNewRunSheets(next);
                          }}
                          style={{ width: 15, height: 15 }}
                        />
                        <span style={runSheetPickStyles.name}>{sh.name}</span>
                        <span style={runSheetPickStyles.count}>{t("tcCountShort", { count: sh.tc_count })}</span>
                      </label>
                    ))}
                  </div>
                  <div style={runSheetPickStyles.summary}>
                    {t("runSheetsSummary", {
                      count: newRunSheets.size,
                      tcCount: selectableSheets
                        .filter((sh) => newRunSheets.has(sh.name))
                        .reduce((a, sh) => a + sh.tc_count, 0),
                    })}
                  </div>
                </>
              )}
              <div style={styles.modalActions}>
                <button
                  type="button"
                  style={styles.cancelBtn}
                  onClick={() => setShowModal(false)}
                >
                  {t("common:cancel")}
                </button>
                <button
                  type="submit"
                  style={{ ...styles.submitBtn, opacity: creating || newRunSheets.size === 0 ? 0.5 : 1 }}
                  disabled={creating || newRunSheets.size === 0}
                >
                  {creating ? t("common:creating") : t("common:create")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showImport && selectedRun && (
        <ResultImportModal
          projectId={projectId}
          run={selectedRun}
          onClose={() => setShowImport(false)}
          onApplied={() => { loadRuns(); loadRunDetail(selectedRun); }}
        />
      )}

    </div>
  );
}

const runSheetPickStyles: Record<string, React.CSSProperties> = {
  head: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    marginTop: 4,
  },
  linkBtn: {
    background: "none", border: "none", padding: 0,
    color: "var(--accent)", fontSize: 12, cursor: "pointer",
  },
  list: {
    maxHeight: 168, overflowY: "auto",
    border: "1px solid var(--border-input)", borderRadius: 6,
    backgroundColor: "var(--bg-input)",
  },
  row: {
    display: "flex", alignItems: "center", gap: 8,
    padding: "7px 10px", cursor: "pointer",
    borderBottom: "1px solid var(--border-color)",
  },
  name: { flex: 1, fontSize: 13, color: "var(--text-primary)" },
  count: { fontSize: 11, color: "var(--text-secondary)" },
  summary: { fontSize: 12, color: "var(--text-secondary)", marginTop: -4 },
};

const sheetTabStyles: Record<string, React.CSSProperties> = {
  bar: {
    display: "flex", alignItems: "center", gap: 2,
    padding: "6px 12px", backgroundColor: "var(--bg-card)",
    borderTop: "1px solid var(--border-color)", overflowX: "auto",
  },
  tab: {
    display: "inline-flex", alignItems: "center", gap: 6,
    padding: "5px 14px", fontSize: 12, fontWeight: 500,
    color: "var(--text-secondary)", backgroundColor: "transparent",
    border: "1px solid var(--border-color)", borderBottom: "none",
    borderRadius: "6px 6px 0 0", cursor: "pointer",
    whiteSpace: "nowrap", transition: "all 0.15s",
  },
  tabActive: {
    color: "#fff", backgroundColor: "var(--accent)",
    borderColor: "var(--accent)", fontWeight: 700,
  },
  badge: {
    fontSize: 10, fontWeight: 600, padding: "1px 6px",
    borderRadius: 8, backgroundColor: "rgba(255,255,255,0.2)",
  },
};

const styles: Record<string, React.CSSProperties> = {
  wrapper: { display: "flex", gap: 12, height: "calc(100vh - 160px)" },
  leftPanel: {
    width: 280,
    minWidth: 280,
    backgroundColor: "var(--bg-card)",
    borderRadius: 12,
    border: "1px solid var(--border-color)",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  panelTitle: {
    padding: "12px 14px 10px",
    margin: 0,
    fontSize: 13,
    fontWeight: 700,
    color: "var(--text-primary)",
    borderBottom: "1px solid var(--border-color)",
  },
  runList: { flex: 1, overflow: "auto", padding: "8px" },
  loadingText: { textAlign: "center", color: "var(--text-secondary)", padding: 20, fontSize: 14 },
  emptyText: { textAlign: "center", color: "var(--text-secondary)", padding: 20, fontSize: 14 },
  runItem: {
    padding: "10px",
    borderRadius: 6,
    cursor: "pointer",
    marginBottom: 4,
    transition: "background-color 0.1s",
    position: "relative" as const,
  },
  runItemActive: {
    backgroundColor: "var(--bg-input)",
    border: "1px solid var(--accent)",
  },
  runName: {
    fontSize: 13, fontWeight: 600, color: "var(--text-primary)", marginBottom: 2,
    paddingRight: 56, overflow: "hidden" as const, textOverflow: "ellipsis" as const, whiteSpace: "nowrap" as const,
  },
  runMeta: { fontSize: 11, color: "var(--text-secondary)", paddingRight: 56 },
  statusBadge: {
    position: "absolute" as const,
    top: 10,
    right: 10,
    fontSize: 11,
    fontWeight: 600,
    padding: "2px 8px",
    borderRadius: 4,
  },
  collapseBtn: {
    border: "1px solid var(--border-input)",
    borderRadius: 4,
    backgroundColor: "var(--bg-input)",
    color: "var(--text-secondary)",
    fontSize: 12,
    cursor: "pointer",
    padding: "2px 8px",
    lineHeight: "22px",
    flexShrink: 0,
  },
  newRunBtn: {
    margin: 8,
    padding: "8px 0",
    borderRadius: 6,
    border: "none",
    backgroundColor: "var(--accent)",
    color: "#fff",
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
  },
  rightPanel: { flex: 1, minWidth: 0 },
  placeholder: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    height: "100%",
    color: "#94A3B8",
    fontSize: 14,
  },
  runHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  runHeaderTitle: { margin: "0 0 2px", fontSize: 15, fontWeight: 700, color: "var(--text-primary)" },
  runHeaderMeta: { fontSize: 12, color: "var(--text-secondary)" },
  runActions: { display: "flex", gap: 8 },
  btnDanger: {
    padding: "5px 14px",
    borderRadius: 5,
    border: "1px solid rgba(220, 38, 38, 0.3)",
    backgroundColor: "rgba(220, 38, 38, 0.1)",
    color: "var(--color-fail)",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  },
  btnComplete: {
    padding: "5px 14px",
    borderRadius: 5,
    border: "1px solid #3B82F6",
    backgroundColor: "#2563EB",
    color: "#fff",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  },
  toolbar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
    gap: 8,
  },
  toolbarLeft: {
    display: "flex",
    alignItems: "center",
    gap: 10,
  },
  toolbarRight: {
    display: "flex",
    alignItems: "center",
    gap: 12,
  },
  btnGhost: {
    padding: "4px 12px",
    borderRadius: 5,
    border: "1px solid var(--border-input)",
    backgroundColor: "var(--bg-card)",
    color: "var(--text-primary)",
    fontSize: 12,
    fontWeight: 500,
    cursor: "pointer",
  },
  // accent 를 글자색으로 쓰면 다크 테마에서 대비가 3.27:1 로 AA(4.5:1) 에 못 미친다.
  // --accent 는 흰 글자를 얹는 배경색 기준으로 보정된 값이다(index.css 주석, SYM-55).
  // 그래서 TC 관리 화면의 필터 버튼과 같이 배경을 채우고 흰 글자를 올린다.
  filterSelectActive: {
    borderColor: "var(--accent)",
    backgroundColor: "var(--accent)",
    color: "var(--accent-text)",
    fontWeight: 700,
  },
  priorityMenu: {
    position: "absolute" as const,
    top: "100%",
    left: 0,
    marginTop: 4,
    minWidth: 130,
    backgroundColor: "var(--bg-card)",
    border: "1px solid var(--border-color)",
    borderRadius: 8,
    boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
    padding: 6,
    zIndex: 100,
    display: "flex",
    flexDirection: "column" as const,
    gap: 2,
  },
  priorityMenuItem: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "4px 6px",
    borderRadius: 4,
    fontSize: 12,
    color: "var(--text-primary)",
    cursor: "pointer",
    whiteSpace: "nowrap" as const,
  },
  priorityMenuEmpty: {
    padding: "4px 6px",
    fontSize: 12,
    color: "var(--text-secondary)",
    whiteSpace: "nowrap" as const,
  },
  bulkMenu: {
    position: "absolute" as const,
    top: "100%",
    left: 0,
    marginTop: 4,
    backgroundColor: "var(--bg-card)",
    border: "1px solid var(--border-color)",
    borderRadius: 8,
    boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
    padding: 6,
    zIndex: 100,
    display: "flex",
    gap: 4,
  },
  bulkMenuBtn: {
    padding: "4px 14px",
    borderRadius: 4,
    border: "1px solid var(--border-color)",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  },
  hintText: {
    fontSize: 11,
    color: "#94A3B8",
  },
  timerToggleBtn: {
    padding: "2px 8px",
    borderRadius: 5,
    border: "1px solid var(--border-input)",
    backgroundColor: "var(--bg-input)",
    fontSize: 14,
    cursor: "pointer",
    lineHeight: 1,
    opacity: 0.5,
  },
  timerToggleBtnActive: {
    opacity: 1,
    borderColor: "var(--color-block)",
    backgroundColor: "rgba(234, 179, 8, 0.15)",
  },
  timerBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "2px 10px",
    borderRadius: 5,
    backgroundColor: "rgba(234, 179, 8, 0.15)",
    color: "var(--text-warning)",
    fontSize: 12,
    fontWeight: 700,
    fontVariantNumeric: "tabular-nums" as const,
  },
  timerStopBtn: {
    border: "none",
    background: "none",
    color: "#DC2626",
    fontSize: 10,
    cursor: "pointer",
    padding: "0 2px",
    lineHeight: 1,
  },
  countBadges: {
    display: "flex",
    gap: 4,
  },
  countBadge: {
    padding: "2px 8px",
    borderRadius: 4,
    fontSize: 11,
    fontWeight: 600,
  },
  progressText: {
    fontSize: 12,
    fontWeight: 700,
    color: "var(--text-primary)",
  },
  filterBar: {
    display: "flex",
    gap: 8,
    alignItems: "center",
    marginBottom: 12,
    paddingBottom: 4,
    flexWrap: "wrap" as const,
    overflow: "visible" as const,
  },
  filterInput: {
    padding: "5px 10px",
    borderRadius: 6,
    border: "1px solid var(--border-input)",
    fontSize: 12,
    width: 220,
    outline: "none",
    fontFamily: "inherit",
    backgroundColor: "var(--bg-input)",
    color: "var(--text-primary)",
  },
  filterSelect: {
    padding: "5px 8px",
    borderRadius: 6,
    border: "1px solid var(--border-input)",
    fontSize: 12,
    height: 30,
    outline: "none",
    fontFamily: "inherit",
    backgroundColor: "var(--bg-input)",
    color: "var(--text-primary)",
    cursor: "pointer",
  },
  filterClearBtn: {
    padding: "4px 10px",
    borderRadius: 5,
    border: "1px solid rgba(220, 38, 38, 0.3)",
    backgroundColor: "rgba(220, 38, 38, 0.1)",
    color: "var(--color-fail)",
    fontSize: 11,
    fontWeight: 600,
    cursor: "pointer",
  },
  progressWrapper: { marginBottom: 6 },
  progressBg: {
    height: 8,
    backgroundColor: "var(--border-color)",
    borderRadius: 4,
    overflow: "hidden",
  },
  progressBar: {
    height: "100%",
    backgroundColor: "var(--accent)",
    borderRadius: 4,
    transition: "width 0.3s",
  },
  overlay: {
    position: "fixed" as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.5)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 200,
  },
  modal: {
    backgroundColor: "var(--bg-card)",
    borderRadius: 12,
    padding: 32,
    width: 460,
    maxWidth: "90vw",
    boxShadow: "0 8px 32px rgba(0,0,0,0.15)",
  },
  modalTitle: { margin: "0 0 24px", fontSize: 20, fontWeight: 700, color: "var(--text-primary)" },
  modalForm: { display: "flex", flexDirection: "column" as const, gap: 8 },
  label: { fontSize: 14, fontWeight: 600, color: "var(--text-secondary)", marginTop: 8 },
  input: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid var(--border-input)",
    fontSize: 14,
    outline: "none",
    fontFamily: "inherit",
    backgroundColor: "var(--bg-input)",
    color: "var(--text-primary)",
  },
  modalActions: { display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 20 },
  cancelBtn: {
    padding: "10px 20px",
    borderRadius: 8,
    border: "1px solid var(--border-input)",
    backgroundColor: "var(--bg-card)",
    color: "var(--text-primary)",
    fontSize: 14,
    cursor: "pointer",
  },
  submitBtn: {
    padding: "10px 20px",
    borderRadius: 8,
    border: "none",
    backgroundColor: "var(--accent)",
    color: "#fff",
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
  },
};
