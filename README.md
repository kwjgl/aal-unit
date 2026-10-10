# 설명하는 글 구조 평가 앱: 진단·형성·총괄 (Google Apps Script 웹앱)

5학년 1학기 4단원 ‘설명하는 글의 구조’ 한 단원을 평가 목적에 따라 진단·형성·총괄로 나누어 평가하는 앱이다. 읽기 9문항 → 쓰기 → 말하기(AI 친구 ‘궁금이’) 순서로 진행한다. 원본 시안은 `aal-unit.html`이고, 이식 명세는 `SPEC.md`에 있다.

| 평가 목적 | 해당 부분 | 결과를 쓰는 곳 |
|---|---|---|
| 진단 | 읽기 세트 A(1~4번) 단일 속성 문항, 5~9번의 첫 시도와 고른 오답 | 속성 4개의 숙달 여부(Q행렬 비모수 분류), 세트 C의 도움 결정 |
| 형성 | 오답별 피드백과 재시도, 근거 찾기, 정리 틀, 확신도 예측과 돌아보기, 세트 C 적응 | 그 자리에서 다음 행동 조정 |
| 총괄 | 단원 마무리의 9번 통합 문항, 쓰기, 말하기, 최종 돌아보기 | 단원 도달 정도 요약. 성적은 내지 않는다 |

화면마다 어떤 목적을 맡는지는 앱의 설계 노트 맨 위 ‘평가 목적’ 줄에 나온다.

## 파일

| 파일 | 내용 |
|---|---|
| `Code.gs` | `doGet`, 참여 코드, 시트 기록(`submitAll`), 말하기(`talkReply`, `talkEval`), `callLLM`, 관리용 `setup`·`generateCodes` |
| `Index.html` | 화면 뼈대. `Styles`, `App`을 불러온다 |
| `Styles.html` | 시안의 `<style>` (+ 참여 코드 입력칸 스타일) |
| `App.html` | 시안의 `<script>` (+ 참여 코드, 저장, 시간 재기, 서버 호출) |
| `appsscript.json` | 매니페스트. 권한은 시트와 외부 요청 두 가지만 |
| `.claspignore` | `aal-unit.html`, `SPEC.md`, `README.md`는 올리지 않는다 |

## 1. 설치

1. https://script.google.com/home/usersettings 에서 **Google Apps Script API**를 켠다.
2. clasp를 설치하고 로그인한다. Windows PowerShell에서 ‘스크립트를 실행할 수 없으므로’ 오류가 나면 실행 정책을 바꾸지 말고 `npm.cmd`, `clasp.cmd`처럼 `.cmd`를 붙여 실행한다.
   ```bash
   npm install -g @google/clasp
   ```
   ```bash
   clasp login
   ```
3. 이 폴더에서 프로젝트를 만들고 올린다. `clasp create`가 `appsscript.json`을 덮어쓰면, 이 저장소의 것으로 되돌린 뒤 올린다.
   ```bash
   clasp create --type standalone --title "설명하는 글 구조 평가"
   ```
   ```bash
   clasp push
   ```
4. 기록용 구글 시트를 새로 만들고, 주소의 `/d/` 뒤에 있는 ID를 복사한다.
5. Apps Script 편집기 → 프로젝트 설정 → **스크립트 속성**에 아래 값을 넣는다.
6. 편집기에서 `setup`을 한 번 실행한다(처음 실행할 때 권한 허용). `codes`, `sessions`, `items`, `writing`, `talk` 탭과 머리글이 생긴다.

### 스크립트 속성

| 이름 | 예 | 설명 |
|---|---|---|
| `SHEET_ID` | (응답 시트 ID) | 기록을 쌓을 구글 시트 |
| `AI_PROVIDER` | `gemini` / `off` | AI 제공자. 비어 있으면 `off`. 학생 대상이면 `off` 또는 미성년자 사용이 허용되는 제공자 |
| `GEMINI_API_KEY` | (AI Studio에서 발급) | 코드와 화면에 절대 넣지 않는다 |
| `GEMINI_MODEL` | `gemini-3.8-flash` | 2026-10-08 기준 AI Studio 문서에서 새 프로젝트에 권하는 Flash 모델이며 무료 등급이 있다. 바뀌면 https://ai.google.dev/gemini-api/docs/models 에서 다시 확인한다 |
| `SAVE_TRANSCRIPT` | `false` | 말하기 원문 저장 여부. 비어 있으면 `false` |
| `SHOW_NOTES` | `true` | 설계 노트 버튼 표시 여부. 학생 운영 때는 `false` |

`setup`은 비어 있는 `AI_PROVIDER`, `SAVE_TRANSCRIPT`, `SHOW_NOTES`만 기본값(`off`, `false`, `true`)으로 채운다. 키와 모델 이름은 직접 넣는다.

## 2. 배포

1. 편집기 → 배포 → **새 배포** → 유형 ‘웹 앱’. 매니페스트대로 ‘나로 실행’, 액세스는 ‘모든 사용자(익명 포함)’로 설정된다. 학생은 구글 계정 없이 들어온다.
2. 학생과 시연자에게는 **`/exec`로 끝나는 주소만** 준다. `/dev` 주소는 편집 권한이 있는 사람만 열 수 있다.
3. 코드를 고친 뒤에는 `clasp push`만으로 `/exec`에 반영되지 않는다. 배포 관리 → 기존 배포 편집 → 버전 ‘새 버전’으로 다시 배포해야 같은 주소에 반영된다.
4. 스크립트 속성 값은 다시 배포하지 않아도 바로 반영된다(새로고침하면 적용됨).

## 3. 참여 코드

- 편집기에서 `generateCodes`를 실행하면 6자리 코드 30개가 `codes` 탭에 생긴다(헷갈리는 0·O·1·I는 뺐다). 수나 반 이름을 바꾸려면 편집기에서 다음과 같은 함수를 하나 만들어 실행한다.
  ```js
  function makeCodes51() { generateCodes(28, '5-1'); }
  ```
- 코드는 대소문자를 가리지 않는다. 학생이 돌아보기 화면까지 가서 기록이 저장되면 그 코드는 `used=TRUE`가 되어 다시 들어올 수 없다. 다시 쓰게 하려면 `codes` 탭에서 `used`를 `FALSE`로 고친다.
- 새로고침하면 참여 코드 화면부터 다시 시작한다. 진행 중에 나가려 하면 브라우저가 경고한다.

## 4. 미리 보기 (`DEMO`)

- 코드 `DEMO`는 몇 번이든 쓸 수 있고, 기록에 `test=TRUE`가 붙는다.
- 시작 화면의 ‘미리 보기(예시 학생 1~4, 쓰기·말하기부터)’ 버튼은 `DEMO`일 때만 보인다.
- 미리 보기 버튼을 누르거나 돌아보기에서 ‘처음부터 다시’를 누르면 새 풀이(`sid`)로 기록된다. 일반 코드에서 ‘처음부터 다시’를 누르면 참여 코드 화면으로 돌아간다.

## 5. 기록

기록은 두 번 보낸다. 세트 C 예측 화면에 들어갈 때 중간 저장(`stage=mid`)을 하고, 돌아보기 화면에 들어갈 때 최종 저장(`stage=final`)을 한다. 돌아보기에서 ‘이 결과가 내가 생각한 나와 비슷한가요?’에 답하면 한 번 더 저장한다. 같은 풀이는 `sid`로 묶여 같은 줄을 고쳐 쓰므로 한 사람의 한 번 풀이는 탭마다 한 줄이다(`items`는 9줄). 최종 저장에 실패하면 화면에 ‘다시 저장’ 버튼이 뜬다.

| 탭 | 한 행 | 열 |
|---|---|---|
| `codes` | 참여 코드 1개 | code, group, used, used_at |
| `sessions` | 한 번 풀이 | code, test, started_at, finished_at, predB, predC, agree, rule_all, rule_a4, rule_a1, rule_over, A1~A4, amb, dist, stage, sid |
| `items` | 읽기 문항 1개 | code, item, set, first_ok, tries, mis_code, hits_n, misses_n, skipped, swap, count, first_ms, total_ms, sid |
| `writing` | 한 번 풀이 | code, frame_tries, place_checks, place_final(JSON), blank_checks, blanks_final(JSON), sid |
| `talk` | 한 번 풀이 | code, turns_n, same, diff, signals, eval_source(ai/local), transcript, sid |

열 설명:

- `predB`, `predC`, `agree`: 0·1·2는 각각 ‘자신 있어요·조금 헷갈려요·잘 모르겠어요’, ‘비슷해요·조금 달라요·많이 달라요’.
- `rule_*`: 세트 C에 적용된 적응 규칙(시안의 `computeRules`). `A1~A4`: 속성 분류(중간 저장은 1~7번, 최종은 1~9번 기준). `amb`: 판단 보류 속성. `dist`: 이상 응답 패턴과 다른 문항 수.
- `tries`: 고른 선택지 키를 시도 순서대로 쉼표로 잇는다. 3번(여러 개 고르기)은 고른 말을 `+`로 이어 한 칸에 둔다.
- `first_ms`: 문항 본 화면에 처음 들어와 첫 응답(제출 또는 첫 선택)까지 걸린 시간. 9번 앞의 ‘대상 세기’ 시간은 넣지 않는다.
- `total_ms`: 그 문항의 모든 화면(대상 세기·풀기·근거·정리)에 머문 시간의 합.
- 두 시간 모두 다른 탭이나 앱에 가 있던 시간은 뺀다. 예시 학생 응답으로 채운 문항은 비어 있다.
- `transcript`: `SAVE_TRANSCRIPT=true`일 때만 저장한다. 브라우저 정보(user agent)는 저장하지 않는다.
- 학생이 입력한 글이 `=`, `+`, `-`, `@`로 시작하면 수식으로 해석되지 않게 앞에 `'`를 붙여 저장한다.

## 6. AI (말하기)

- 서버의 `callLLM()` 하나로 감쌌다. 제공자를 바꾸려면 `callLLM` 안에 분기를 더하고 `AI_PROVIDER` 값을 바꾼다.
- `talkReply`: 시안의 궁금이 지시문을 시스템 지시로, 인사말과 최근 8턴을 대화로 보낸다. 같은 참여 코드에서 1분에 6번까지 받는다. 넘으면 ‘지금은 대답이 너무 많이 몰렸어요…’가 뜬다. `DEMO`는 여러 시연자가 함께 쓰므로 풀이마다 따로 센다.
- `talkEval`: 시안의 판정 프롬프트를 그대로 써서 JSON으로 받는다. API 오류나 JSON 파싱 실패 때는 시안의 `localEval`과 같은 낱말 찾기 결과를 돌려준다(`eval_source=local`).
- 키가 틀리거나 API가 실패하면 ‘궁금이가 대답하지 못했어요…’가 뜨고, 학생은 계속 말을 보낼 수 있다.
- `AI_PROVIDER=off`이면 AI를 부르지 않는다. 말한 내용만 기록하고, 판정은 낱말 찾기로 한다.

## 7. 제약 (반드시 읽을 것)

- **1차 목적은 대학원 과제 시연이며, 체험자는 성인이다.**
- Gemini API 추가 약관은 만 18세 미만이 쓰거나 쓸 가능성이 높은 앱에서 Gemini API를 쓰는 것을 금지한다. 또 무료 등급에서는 입력과 응답이 구글 제품 개선에 쓰이고 사람이 검토할 수 있다. 따라서:
  - 시연 단계에서만 Gemini 무료 등급을 쓴다. 시연 중에 실제 학생 정보나 개인정보를 입력하지 않는다.
  - **초등학생 대상 예비 테스트는 `AI_PROVIDER=off`로 한다.**
  - 실제 초등학생 대상으로 운영하려면 미성년자 사용이 허용되는 서비스와 계약 조건으로 바꾼다(`callLLM`에 분기 추가).
- **정답이 클라이언트에 있다.** 이 앱은 성적을 내지 않는 진단·형성 중심 평가라 즉시 피드백을 우선했다. 단원 마무리의 총괄도 도달 정도를 요약할 뿐 성적으로 쓰지 않는다. 개발자 도구로 정답을 볼 수 있으므로 성적 산출이나 고부담 평가에는 쓰지 않는다.
- 마이크: Apps Script 웹앱은 구글이 감싼 프레임 안에서 열려 브라우저 음성 인식이 막힐 수 있다. 막히면 화면이 태블릿 키보드의 마이크 버튼을 쓰라고 안내한다(기기별 결과는 4단계 테스트 표 참고).
