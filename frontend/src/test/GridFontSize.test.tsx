import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, it, expect, beforeEach } from "vitest";
import { GridFontSizeProvider, useGridFontSize, GRID_FONT_SIZES } from "../contexts/GridFontSizeContext";

const KEY = "grid_font_size";
const wrapper = ({ children }: { children: ReactNode }) => <GridFontSizeProvider>{children}</GridFontSizeProvider>;
const rootVar = () => document.documentElement.style.getPropertyValue("--grid-font-size");

beforeEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty("--grid-font-size");
});

describe("표 글자 크기 설정", () => {
  it("단계는 11, 12, 14, 16 이다", () => {
    expect([...GRID_FONT_SIZES]).toEqual([11, 12, 14, 16]);
  });

  it("기본값은 12px 이고 루트 변수에 반영한다", () => {
    const { result } = renderHook(() => useGridFontSize(), { wrapper });
    expect(result.current.size).toBe(12);
    expect(rootVar()).toBe("12px");
  });

  it("저장된 14 를 복원한다", () => {
    localStorage.setItem(KEY, "14");
    const { result } = renderHook(() => useGridFontSize(), { wrapper });
    expect(result.current.size).toBe(14);
    expect(rootVar()).toBe("14px");
  });

  it.each(["abc", "13", "0", "", "14.5", "-12"])("잘못된 저장 값 %j 은 12 로 시작한다", (bad) => {
    localStorage.setItem(KEY, bad);
    const { result } = renderHook(() => useGridFontSize(), { wrapper });
    expect(result.current.size).toBe(12);
  });

  it("increase 는 다음 단계로 가고 저장한다", () => {
    const { result } = renderHook(() => useGridFontSize(), { wrapper });
    act(() => result.current.increase());
    expect(result.current.size).toBe(14);
    expect(localStorage.getItem(KEY)).toBe("14");
    expect(rootVar()).toBe("14px");
  });

  it("decrease 는 이전 단계로 간다", () => {
    const { result } = renderHook(() => useGridFontSize(), { wrapper });
    act(() => result.current.decrease());
    expect(result.current.size).toBe(11);
    expect(localStorage.getItem(KEY)).toBe("11");
  });

  it("16 에서 더 커지지 않고 canIncrease 가 false 다", () => {
    localStorage.setItem(KEY, "16");
    const { result } = renderHook(() => useGridFontSize(), { wrapper });
    expect(result.current.canIncrease).toBe(false);
    act(() => result.current.increase());
    expect(result.current.size).toBe(16);
  });

  it("11 에서 더 작아지지 않고 canDecrease 가 false 다", () => {
    localStorage.setItem(KEY, "11");
    const { result } = renderHook(() => useGridFontSize(), { wrapper });
    expect(result.current.canDecrease).toBe(false);
    act(() => result.current.decrease());
    expect(result.current.size).toBe(11);
  });
});

