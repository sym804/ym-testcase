import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";

/** 표(AG Grid) 글자 크기 단계(px). 12 가 기본값이자 이 기능 이전의 고정값이다. */
export const GRID_FONT_SIZES = [11, 12, 14, 16] as const;
const DEFAULT_SIZE = 12;
const STORAGE_KEY = "grid_font_size";

interface GridFontSizeContextType {
  size: number;
  increase: () => void;
  decrease: () => void;
  canIncrease: boolean;
  canDecrease: boolean;
}

const GridFontSizeContext = createContext<GridFontSizeContextType>({
  size: DEFAULT_SIZE,
  increase: () => {},
  decrease: () => {},
  canIncrease: true,
  canDecrease: true,
});

/** 저장 값이 단계 목록에 있는 정수일 때만 쓰고, 그 밖(빈 값, 13, 14.5 등)은 기본값으로 둔다. */
function readStored(): number {
  const raw = localStorage.getItem(STORAGE_KEY);
  const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
  return (GRID_FONT_SIZES as readonly number[]).includes(n) ? n : DEFAULT_SIZE;
}

export function GridFontSizeProvider({ children }: { children: ReactNode }) {
  const [size, setSize] = useState<number>(readStored);

  // 첫 페인트 전에 변수를 넣어 12px 로 그렸다가 바뀌는 깜빡임을 막는다.
  // autoHeight 행 높이는 AG Grid 가 셀 크기 변화를 감시(ResizeObserver)해 다시 잰다.
  // gridApi.resetRowHeights() 는 autoHeight 를 쓰면 경고만 내고 아무것도 하지 않는다(AG Grid 35).
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--grid-font-size", `${size}px`);
    localStorage.setItem(STORAGE_KEY, String(size));
  }, [size]);

  const idx = (GRID_FONT_SIZES as readonly number[]).indexOf(size);
  const canIncrease = idx < GRID_FONT_SIZES.length - 1;
  const canDecrease = idx > 0;

  const increase = () =>
    setSize((s) => {
      const i = (GRID_FONT_SIZES as readonly number[]).indexOf(s);
      return i < GRID_FONT_SIZES.length - 1 ? GRID_FONT_SIZES[i + 1] : s;
    });
  const decrease = () =>
    setSize((s) => {
      const i = (GRID_FONT_SIZES as readonly number[]).indexOf(s);
      return i > 0 ? GRID_FONT_SIZES[i - 1] : s;
    });

  return (
    <GridFontSizeContext.Provider value={{ size, increase, decrease, canIncrease, canDecrease }}>
      {children}
    </GridFontSizeContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export const useGridFontSize = () => useContext(GridFontSizeContext);
