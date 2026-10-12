# 설명하는 글 구조 평가 앱(진단·형성·총괄) — Apps Script 이식 명세

이 문서는 Claude Code에게 주는 작업 명세다. 같은 폴더의 `aal-unit.html`(Claude 아티팩트로 만든 시안)을 Google Apps Script 웹앱으로 옮긴다. 화면, 문항, 진단 로직, 문구는 시안을 그대로 유지하고, 아래에 적은 것만 바꾼다.

## 0. 먼저 지킬 것

- 시안의 문항·지문·피드백 문구·Q행렬·진단 규칙(`diagnose`, `computeRules`)을 임의로 고치지 않는다. 고칠 필요가 보이면 먼저 물어본다.
- 작업은 아래 단계 순서대로 하고, 단계마다 끝나면 무엇을 확인했는지 짧게 보고한 뒤 다음 단계로 간다.
- API 키, 시트 ID 같은 비밀값은 코드에 쓰지 않는다. 모두 스크립트 속성(Script Properties)에 둔다.

## 1. 사용 목적과 AI 제공자에 관한 제약

- 1차 목적은 대학원 과제 시연이다. 체험하는 사람은 성인(연구자, 교수, 동료)이다.
- Gemini API 추가 약관은 만 18세 미만이 쓰거나 쓸 가능성이 높은 앱에서의 사용을 금지한다. 무료 등급은 입력·응답이 구글 제품 개선에 쓰이고 사람이 검토할 수 있다. 따라서:
  - 시연 단계에서는 Gemini 무료 등급을 쓴다. 시연 중에 실제 학생 정보나 개인정보를 입력하지 않는다.
  - 실제 초등학생 대상으로 운영하려면 미성년자 사용이 허용되는 서비스와 계약 조건으로 바꿔야 한다. 이를 위해 AI 호출은 `callLLM()` 하나로 감싸 제공자를 바꿀 수 있게 만든다.
  - 스크립트 속성 `AI_PROVIDER`가 `off`이면 AI를 부르지 않고, 말하기는 기록만 하며 판정은 시안의 `localEval()`(낱말 찾기)로 대신한다. 학생 대상 예비 테스트는 이 모드로 한다.

## 2. 파일 구조

```
/ (clasp 프로젝트 루트)
├─ appsscript.json
├─ Code.gs          # doGet, 시트 기록, 참여 코드, callLLM
├─ Index.html       # 화면 뼈대 (시안의 <header>, <main>, <aside>)
├─ Styles.html      # 시안의 <style> 내용
├─ App.html         # 시안의 <script> 내용 (아래 변경 반영)
├─ SPEC.md          # 이 문서
└─ aal-unit.html    # 원본 시안 (참고용, 배포하지 않음 → .claspignore에 추가)
```

- `Index.html`은 `<?!= include('Styles') ?>`, `<?!= include('App') ?>`로 나머지를 불러온다.
- `doGet`은 `HtmlService.createTemplateFromFile('Index').evaluate()`에 제목, `addMetaTag('viewport','width=device-width, initial-scale=1, viewport-fit=cover')`를 붙인다.
- 구글 폰트 링크는 그대로 둔다.

## 3. 시안에서 바꿀 것

### 3.1 AI 호출 (말하기)

시안은 `window.claude.use("sample")`로 Claude 앱의 기능을 쓴다. Apps Script에는 이 객체가 없으므로 다음으로 바꾼다.

- 클라이언트: `SAMPLE(conv, opts)` 대신 `google.script.run.withSuccessHandler(...).withFailureHandler(...).talkReply(payload)`를 부른다. `SAMPLE.json(...)` 대신 `talkEval(payload)`를 부른다.
- 스트리밍은 없다. 대답이 올 때까지 시안의 "생각하는 중…" 말풍선을 그대로 보여 준다.
- 서버 `talkReply({code, essay, turns})`: 시안의 `talkRules()` 문구를 시스템 지시로, 인사말과 대화 기록을 대화로 만들어 `callLLM()`에 넘긴다. 대화 기록은 최근 8턴까지만 보낸다.
- 서버 `talkEval({code, said})`: 시안의 판정 프롬프트를 그대로 쓰고 JSON으로 받는다. JSON 파싱에 실패하면 서버에서 `localEval`과 같은 낱말 찾기 결과를 돌려준다.
- `callLLM({system, turns, json})`
  - `AI_PROVIDER=gemini`: `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`에 POST. 헤더 `x-goog-api-key: GEMINI_API_KEY`. 본문은 `systemInstruction`, `contents`(역할은 `user`/`model`), JSON이 필요하면 `generationConfig.responseMimeType: "application/json"`.
  - `AI_PROVIDER=off`: 호출하지 않고 `null`을 돌려준다.
  - 다른 제공자는 나중에 같은 함수 안에 분기를 추가한다.
  - `UrlFetchApp`에 `muteHttpExceptions: true`를 주고, 실패하면 오류 코드를 클라이언트에 넘겨 시안의 오류 문구("궁금이가 대답하지 못했어요…")를 보여 준다.
  - 같은 참여 코드에서 대답 요청은 1분에 6회까지만 받는다(`CacheService`로 셈). 넘으면 시안의 `rate_limited` 문구를 보여 준다.
- 모델 이름은 코드에 박지 않고 `GEMINI_MODEL` 속성에서 읽는다. 기본값은 무료 등급에 있는 빠른 Flash 계열 모델로 하되, 정확한 이름은 Google AI Studio 문서에서 확인해 설정한다.

### 3.2 마이크

- Apps Script 웹앱은 구글이 감싼 프레임 안에서 열려 브라우저 음성 인식(Web Speech API)이 막힐 수 있다. 시안의 `toggleMic()`과 막혔을 때의 안내("태블릿 키보드의 마이크 버튼…")는 그대로 둔다.
- 4단계 테스트에서 학교 태블릿(크롬, 사파리)으로 실제로 되는지 확인하고 결과를 보고한다. 안 되면 마이크 버튼을 누를 때 바로 키보드 음성 입력 안내로 넘어가도록 단순화한다.

### 3.3 기록 저장

- 시작 화면 앞에 참여 코드 입력 화면을 추가한다. 참여자가 글자나 숫자 5개로 코드를 직접 정하고, 기록은 그 코드로 저장된다(같은 코드로 다시 하면 새 줄). 관리자 코드(`ADMIN_CODE`, 기본 `DEMO`)는 몇 번이든 쓸 수 있고 기록에 `test=TRUE`가 붙는다.
- 시안의 미리 보기 버튼(예시 학생 1~5), 설계 노트, 교사·설계자 보기, 우리 반 리포트는 관리자 코드일 때만 보인다. 리포트는 시트를 바로 읽어(`classReport`) 진단·형성·총괄 결과를 그린다.
- 기록은 돌아보기 화면에 들어갈 때 한 번에 `submitAll(payload)`로 보낸다. 실패하면 "다시 저장" 버튼을 보여 준다. 세트 C 예측 화면에 들어갈 때도 중간 저장을 한 번 한다(중간 이탈 대비).
- 응답 시트(스크립트 속성 `SHEET_ID`) 탭 구성:

| 탭 | 한 행 | 열 |
|---|---|---|
| `sessions` | 한 사람의 한 번 풀이 | code, test, started_at, finished_at, predB, predC, agree, rules(all/a4/a1/over), alpha(A1~A4), amb, dist |
| `items` | 읽기 문항 1개 | code, item, set, first_ok, tries(쉼표 구분), mis_code, hits_n, misses_n, skipped, swap, count, first_ms, total_ms |
| `writing` | 한 사람 | code, frame_tries, place_checks, place_final(JSON), blank_checks, blanks_final(JSON) |
| `talk` | 한 사람 | code, turns_n, same, diff, signals, eval_source(ai/local), transcript |

- `first_ms`(문항 화면에 들어와 첫 응답까지)와 `total_ms`(그 문항에 머문 시간)는 클라이언트에서 재서 보낸다. 다른 탭에 가 있던 시간은 뺀다(`visibilitychange`).
- `transcript`(말하기 원문)는 스크립트 속성 `SAVE_TRANSCRIPT`가 `true`일 때만 저장한다. 기본값은 `false`.
- 브라우저 정보(user agent)는 저장하지 않는다.
- `setup()` 함수를 만들어 실행하면 위 탭과 머리글이 생기게 한다.

### 3.4 그 밖에

- 시안의 설계 노트 서랍은 그대로 두되, 스크립트 속성 `SHOW_NOTES`가 `false`이면 버튼을 숨긴다(학생 운영용).
- 새로고침하면 처음부터 다시 시작한다. 나가려 할 때 `beforeunload` 경고를 띄운다.
- 정답은 클라이언트에 있다. 이 앱은 성적을 내지 않는 진단·형성 중심 평가라 즉시 피드백을 우선한다. 이 점을 README에 적는다.

## 4. 작업 단계와 확인 기준

1. **뼈대**: clasp 프로젝트 생성, 파일 분리, `doGet` 배포. → 시안과 같은 화면이 웹앱 URL에서 뜨고, 콘솔 오류가 없다.
2. **기록**: 참여 코드, `setup`, `submitAll`, 중간 저장. → `DEMO`로 끝까지 풀면 다섯 탭에 한 줄씩 들어가고 `test=TRUE`가 붙는다. 같은 참여자 코드로 다시 하면 새 줄이 생긴다.
3. **AI**: `callLLM`, `talkReply`, `talkEval`, 횟수 제한. → `AI_PROVIDER=gemini`에서 궁금이가 대답하고 판정이 JSON으로 온다. `off`에서는 기록만 되고 판정은 낱말 찾기로 나온다. 키가 틀리면 오류 문구가 뜨고 화면이 멈추지 않는다.
4. **기기 테스트**: 학교 태블릿 가로·세로, 휴대폰에서 끌어다 놓기, 누르고 놓기, 마이크, 지문 스크롤 유지를 확인하고 표로 보고한다.
5. **README**: 설치(스크립트 속성 목록 포함), 배포(`/exec` 주소만 쓸 것, 고친 뒤 새 버전으로 재배포), 참여 코드, 관리자 화면, 제약(1절)을 적는다.

## 5. 스크립트 속성 목록

| 이름 | 예 | 설명 |
|---|---|---|
| `SHEET_ID` | (응답 시트 ID) | 기록을 쌓을 구글 시트 |
| `AI_PROVIDER` | `gemini` / `off` | AI 제공자. 학생 대상이면 `off` 또는 허용되는 제공자 |
| `GEMINI_API_KEY` | (AI Studio에서 발급) | 코드와 화면에 절대 넣지 않는다 |
| `GEMINI_MODEL` | (무료 Flash 계열 모델 이름) | AI Studio 문서에서 확인 |
| `SAVE_TRANSCRIPT` | `false` | 말하기 원문 저장 여부 |
| `SHOW_NOTES` | `true` | 설계 노트 버튼 표시 여부 |
