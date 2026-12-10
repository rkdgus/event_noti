# 제주 행사 모아보기

제주도의 축제·공연·전시·마켓·체험·스포츠 대회(마라톤·철인3종·트레일·수영 등) 행사를 한곳에서 보여주는 사이트입니다. Cloudflare Workers(Hono) + D1 + KV + Workers AI + Turnstile 로 동작하며 무료 플랜 안에서 운영합니다.

- 사이트: https://jeju-events.garmin-intervals-mcp.workers.dev
- 관리자: `/admin` (비밀번호는 `ADMIN_PASSWORD` 시크릿)

## 로컬 개발

```
npm i
cp .dev.vars.example .dev.vars   # 값을 채워 넣기 (커밋 금지)
npm run dev
npm test
```

## 시크릿

| 이름 | 설명 |
| --- | --- |
| `ADMIN_PASSWORD` | 관리자 로그인 비밀번호 |
| `SESSION_SECRET` | 관리자 세션 서명 키 |
| `TURNSTILE_SECRET` | Turnstile 서버 시크릿 |
| `TOURAPI_KEY` | 한국관광공사 TourAPI 키 (아직 미설정) |
| `ANTHROPIC_API_KEY` | (선택) Claude 추출기 사용 시 |

## TourAPI 키 추가

공공데이터포털(data.go.kr)에서 발급받은 **일반 인증키 (Decoding)** 를 사용하세요. Cloudflare 대시보드 → Workers & Pages → jeju-events → Settings → Variables and Secrets 에서 `TOURAPI_KEY` 시크릿으로 직접 추가합니다. 추가 후 `/admin` 의 "지금 TourAPI 갱신" 버튼으로 한 번 실행해 확인하세요.

## 기사 추출기를 Claude로 바꾸기

기본값은 Workers AI(`EXTRACTOR="workers-ai"`)입니다. Claude를 쓰려면:

```
npx wrangler secret put ANTHROPIC_API_KEY
```

그리고 `wrangler.jsonc` 의 `vars.EXTRACTOR` 를 `"claude"` 로 바꾸고 다시 배포합니다.

## 무료 플랜 참고

- 언론사 기사: 매시 정각에 RSS 2곳을 수집하고 최대 6건을 AI로 추출합니다(RSS 2회 + 기사 6회 = 요청 8회). 수집 대상 키워드는 공연, 행사, 마라톤, 철인3종, 울트라, 트레일, 수영, 대회, 축제, 이벤트 등이며, 우승·입상·완주 같은 결과 기사는 제외합니다. 대회류는 '스포츠·대회' 분류로 저장됩니다.
- TourAPI: 매일 03:00 KST(cron `0 18 * * *`)에 갱신합니다.
- Workers AI 무료 한도는 하루 10,000 neurons 입니다. 모델: `@cf/meta/llama-3.1-8b-instruct-fp8`.
- 7개 언론사의 RSS 주소는 첫 수집 실행 전까지 검증되지 않았습니다. `/admin` 에서 "지금 기사 수집"을 누른 뒤 `/admin/news` 에서 오류가 난 곳을 확인하고 비활성화하세요.
