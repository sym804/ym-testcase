import { describe, it, expect, afterEach } from "vitest";
import i18n from "../i18n";
import { splitItems, parseRef, hasRef, resolveItems, resolveRef } from "../utils/precondition";

// 회원가입·로그인·장바구니를 가정한 예시 사전조건 문구
const USR_01 = [
  "1. 회원 관리 화면에 접근할 수 있는 관리자 계정이 있다.",
  "2. 이메일 인증을 켠 회원가입 설정이 저장돼 있다.",
  "3. 활성 상태의 일반 회원 계정 1개가 있다.",
  "4. 로그인 실패 잠금 기준이 5회로 설정돼 있다.",
  "5. 세션 만료 시간을 확인해 둔다.",
].join("\n");

const LGN_01 = [
  "1. USR-01 의 사전조건 1~4 참조",
  "2. 로그인 API 응답을 늦추는 테스트용 프록시가 연결돼 있다 (지연 3초 / 오류 500 중 고를 수 있다).",
  "3. 자동 로그인을 끈 브라우저를 준비한다.",
].join("\n");

const LGN_02 = ["1. LGN-01 의 사전조건 1~5 참조", "2. 자동 로그인 = Off 로 설정한다."].join("\n");
const LGN_04 = "LGN-02 의 사전조건 참조";
const CRT_01 = [
  "1. 장바구니 API 를 직접 호출할 수 있는 환경이 준비돼 있다.",
  "2. 판매 중 상태의 상품 3개가 등록돼 있다.",
  "3. 최소 주문 금액을 1만 원으로 둔 할인 쿠폰을 준비한다.",
].join("\n");
const CRT_02 = "CRT-01 의 사전조건 1~2 참조";

const index = new Map<string, string>([
  ["USR-01", USR_01],
  ["LGN-01", LGN_01],
  ["LGN-02", LGN_02],
  ["LGN-04", LGN_04],
  ["CRT-01", CRT_01],
  ["CRT-02", CRT_02],
]);

describe("splitItems", () => {
  it("번호 항목 단위로 쪼갠다", () => {
    expect(splitItems(LGN_02)).toEqual([
      "LGN-01 의 사전조건 1~5 참조",
      "자동 로그인 = Off 로 설정한다.",
    ]);
  });

  it("번호 없는 한 줄은 항목 1개로 본다", () => {
    expect(splitItems(LGN_04)).toEqual(["LGN-02 의 사전조건 참조"]);
  });

  it("번호로 시작하지 않는 줄은 앞 항목에 이어 붙인다", () => {
    const raw = "1. 테스트 계정으로 로그인해\n   accessToken 을 확보한다.\n2. 대상 id 를 확보한다.";
    expect(splitItems(raw)).toEqual([
      "테스트 계정으로 로그인해\n   accessToken 을 확보한다.",
      "대상 id 를 확보한다.",
    ]);
  });

  it("빈 값은 빈 목록", () => {
    expect(splitItems("")).toEqual([]);
  });
});

describe("parseRef", () => {
  it("범위 있는 참조를 읽는다", () => {
    expect(parseRef("USR-01 의 사전조건 1~4 참조")).toEqual({
      targetId: "USR-01",
      upto: 4,
      text: "USR-01 의 사전조건 1~4 참조",
    });
  });

  it("범위 없는 참조는 upto 가 undefined", () => {
    expect(parseRef("CRT-09 의 사전조건 참조")?.upto).toBeUndefined();
  });

  it("참조가 아닌 항목은 null", () => {
    expect(parseRef("활성 상태의 일반 회원 계정 1개가 있다.")).toBeNull();
  });

  it("hasRef 는 참조 포함 여부를 알려준다", () => {
    expect(hasRef(LGN_02)).toBe(true);
    expect(hasRef(USR_01)).toBe(false);
  });
});

describe("resolveItems", () => {
  it("앵커는 그대로 돌려준다", () => {
    expect(resolveItems("USR-01", index)).toHaveLength(5);
  });

  it("범위 참조는 앞 N개만 가져온다", () => {
    const items = resolveItems("LGN-01", index);
    expect(items).toHaveLength(6); // 베이스 4 + 프록시 + 자동 로그인 끔
    expect(items[3]).toBe("로그인 실패 잠금 기준이 5회로 설정돼 있다.");
    expect(items[4]).toContain("테스트용 프록시");
    // 5번(세션 만료 시간)은 1~4 범위 밖이라 들어오면 안 된다
    expect(items.some((i) => i.includes("세션 만료 시간"))).toBe(false);
  });

  it("3단 체인(LGN-04 -> LGN-02 -> LGN-01 -> USR-01)을 끝까지 펼친다", () => {
    const items = resolveItems("LGN-04", index);
    expect(items).toEqual([
      "회원 관리 화면에 접근할 수 있는 관리자 계정이 있다.",
      "이메일 인증을 켠 회원가입 설정이 저장돼 있다.",
      "활성 상태의 일반 회원 계정 1개가 있다.",
      "로그인 실패 잠금 기준이 5회로 설정돼 있다.",
      "로그인 API 응답을 늦추는 테스트용 프록시가 연결돼 있다 (지연 3초 / 오류 500 중 고를 수 있다).",
      "자동 로그인 = Off 로 설정한다.",
    ]);
  });

  it("없는 대상은 안내 문구를 돌려준다", () => {
    expect(resolveItems("없는TC", index)[0]).toContain("찾을 수 없음");
  });

  it("순환 참조에서 무한 재귀하지 않는다", () => {
    const loop = new Map<string, string>([
      ["A-1", "B-1 의 사전조건 참조"],
      ["B-1", "A-1 의 사전조건 참조"],
    ]);
    expect(resolveItems("A-1", loop)[0]).toContain("순환 참조");
  });
});

describe("resolveRef", () => {
  it("범위 참조는 제목에 범위를 적고 항목을 잘라 준다", () => {
    const ref = parseRef("CRT-01 의 사전조건 1~2 참조")!;
    const { title, items } = resolveRef(ref, index);
    expect(title).toBe("CRT-01 사전조건 1~2");
    expect(items).toHaveLength(2);
    expect(items.some((i) => i.includes("할인 쿠폰"))).toBe(false);
  });

  it("범위 없는 참조는 대상 전체를 준다", () => {
    const { title, items } = resolveRef(parseRef("CRT-01 의 사전조건 참조")!, index);
    expect(title).toBe("CRT-01 사전조건");
    expect(items).toHaveLength(3);
  });
});

describe("화면에 나가는 문구", () => {
  afterEach(async () => {
    await i18n.changeLanguage("ko");
  });

  it("영어로 변경하면 참조 안내도 영어로 나온다", async () => {
    // ★이 문구들은 그리드 셀과 호버 팝업에 그대로 찍힌다. 한글로 고정돼 있으면
    //   영어 화면에서만 한글이 섞인다.
    await i18n.changeLanguage("en");

    const loop = new Map([["A-1", "1. A-1 의 사전조건 참조"]]);
    expect(resolveItems("A-1", loop)[0]).not.toContain("순환 참조");

    const missing = new Map<string, string>();
    expect(resolveItems("없음", missing)[0]).not.toContain("찾을 수 없음");

    const { title } = resolveRef(parseRef("CRT-01 의 사전조건 1~2 참조")!, index);
    expect(title).not.toContain("사전조건");
  });
});
