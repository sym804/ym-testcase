# -*- coding: utf-8 -*-
"""사전조건 참조 해석기 테스트. 문구는 회원가입·로그인을 가정한 예시다."""

from services.precondition_service import (
    split_items, parse_ref, has_ref, resolve_items, expand_text,
)

USR_01 = "\n".join([
    "1. 회원 관리 화면에 접근할 수 있는 관리자 계정이 있다.",
    "2. 이메일 인증을 켠 회원가입 설정이 저장돼 있다.",
    "3. 활성 상태의 일반 회원 계정 1개가 있다.",
    "4. 로그인 실패 잠금 기준이 5회로 설정돼 있다.",
    "5. 세션 만료 시간을 확인해 둔다.",
])
LGN_01 = "\n".join([
    "1. USR-01 의 사전조건 1~4 참조",
    "2. 로그인 API 응답을 늦추는 테스트용 프록시가 연결돼 있다 (지연 3초 / 오류 500 중 고를 수 있다).",
    "3. 자동 로그인을 끈 브라우저를 준비한다.",
])
LGN_02 = "1. LGN-01 의 사전조건 1~5 참조\n2. 자동 로그인 = Off 로 설정한다."
LGN_04 = "LGN-02 의 사전조건 참조"

INDEX = {"USR-01": USR_01, "LGN-01": LGN_01, "LGN-02": LGN_02, "LGN-04": LGN_04}


def test_split_items_번호_단위로_쪼갠다():
    assert split_items(LGN_02) == [
        "LGN-01 의 사전조건 1~5 참조",
        "자동 로그인 = Off 로 설정한다.",
    ]


def test_split_items_번호_없는_한줄은_항목_하나():
    assert split_items(LGN_04) == ["LGN-02 의 사전조건 참조"]


def test_split_items_이어지는_줄은_앞_항목에_붙는다():
    raw = "1. 테스트 계정으로 로그인해\n   accessToken 을 확보한다.\n2. 대상 id 를 확보한다."
    assert split_items(raw) == [
        "테스트 계정으로 로그인해\n   accessToken 을 확보한다.",
        "대상 id 를 확보한다.",
    ]


def test_split_items_빈값():
    assert split_items("") == []
    assert split_items(None) == []


def test_parse_ref():
    assert parse_ref("USR-01 의 사전조건 1~4 참조") == ("USR-01", 4)
    assert parse_ref("CRT-09 의 사전조건 참조") == ("CRT-09", None)
    assert parse_ref("활성 상태의 일반 회원 계정 1개가 있다.") is None


def test_has_ref():
    assert has_ref(LGN_02) is True
    assert has_ref(USR_01) is False


def test_범위_참조는_앞_N개만_가져온다():
    items = resolve_items("LGN-01", INDEX)
    assert len(items) == 6
    assert items[3] == "로그인 실패 잠금 기준이 5회로 설정돼 있다."
    # 5번(세션 만료 시간)은 1~4 범위 밖이라 들어오면 안 된다
    assert not any("세션 만료 시간" in i for i in items)


def test_3단_체인을_끝까지_펼친다():
    assert resolve_items("LGN-04", INDEX) == [
        "회원 관리 화면에 접근할 수 있는 관리자 계정이 있다.",
        "이메일 인증을 켠 회원가입 설정이 저장돼 있다.",
        "활성 상태의 일반 회원 계정 1개가 있다.",
        "로그인 실패 잠금 기준이 5회로 설정돼 있다.",
        "로그인 API 응답을 늦추는 테스트용 프록시가 연결돼 있다 (지연 3초 / 오류 500 중 고를 수 있다).",
        "자동 로그인 = Off 로 설정한다.",
    ]


def test_없는_대상():
    assert "찾을 수 없음" in resolve_items("없는TC", INDEX)[0]


def test_순환_참조에서_멈춘다():
    loop = {"A-1": "B-1 의 사전조건 참조", "B-1": "A-1 의 사전조건 참조"}
    assert "순환 참조" in resolve_items("A-1", loop)[0]


def test_expand_text_는_번호를_다시_매긴다():
    out = expand_text("LGN-04", INDEX)
    assert out.startswith("1. 회원 관리 화면")
    assert out.endswith("6. 자동 로그인 = Off 로 설정한다.")


def test_참조가_없는_앵커는_원문_그대로():
    assert expand_text("USR-01", INDEX) == USR_01
