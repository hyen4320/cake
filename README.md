# 딸기생크림케이크 지도 — Supabase 연동

```
index.html            화면 (D3 지도 + 목록 + 건의)
supabase-config.js    접속 정보  ← 여기만 채우면 됩니다
supabase-data.js      DB ↔ 화면 변환 계층
vercel.json           정적 배포 설정

favicon.svg           탭 아이콘
apple-touch-icon.svg  ─┐ 원본. 아래 PNG를 다시 만들 때만 씁니다
og-image.svg          ─┘
apple-touch-icon.png  iOS 홈화면 아이콘 (180×180)
og-image.png          공유 미리보기 이미지 (1200×630)
```

빌드 단계가 없습니다. 이 파일들이 그대로 서빙됩니다.

---

## 1. 반드시 웹서버로 열 것

`supabase-data.js`가 ES 모듈이라 **`file://`로 열면 동작하지 않습니다.** 파일을 더블클릭하면 샘플 데이터만 뜹니다.

```bash
cd D:\STCake
python -m http.server 5500
```

→ http://localhost:5500

VS Code라면 Live Server 확장으로 열어도 됩니다.

---

## 2. 키 넣기

Supabase 대시보드 → **Project Settings → API**에서 복사해 `supabase-config.js`에 붙여넣으세요.

```js
export const SUPABASE_URL = 'https://xxxxxxxx.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_...';   // 또는 legacy anon JWT (eyJhbGciOi...)
```

두 가지 형식이 다 동작합니다. 새로 만든 프로젝트라면 **Publishable key**(`sb_publishable_…`)가 기본입니다.

`service_role` / `secret` key는 절대 넣지 마세요. 그건 RLS를 통째로 무시합니다.

---

## 3. GRANT 실행

"Automatically expose new tables"를 껐다면 **테이블과 뷰에 직접 권한을 줘야 합니다.** 이걸 빼먹으면 화면에 "DB를 불러오지 못해 샘플로 대체했습니다"가 뜹니다.

```sql
grant usage on schema public to anon, authenticated;

-- 읽기
grant select on public.stores_public, public.top_stores, public.regions
  to anon, authenticated;

-- 건의: 익명은 넣기만
grant insert on public.suggestions to anon;
grant select, update on public.suggestions to authenticated;

-- 평가 수정: 로그인한 본인만
grant select, insert, update, delete on public.stores, public.store_photos
  to authenticated;
grant select on public.stores, public.store_photos to anon;
grant execute on function public.is_in_season(boolean, smallint, smallint, smallint)
  to anon, authenticated;
```

> 뷰(`stores_public`, `top_stores`)를 빠뜨리기 쉽습니다. 화면이 읽는 건 테이블이 아니라 이 뷰입니다.

---

## 4. 관리자 계정 만들기

평가 쓰기는 로그인한 사람만 가능합니다(RLS `authenticated` 정책).

1. Authentication → **Providers → Email → 회원가입(Sign up) 끄기**
   회원가입을 열어두면 아무나 가입해서 평가를 고칠 수 있습니다. 반드시 끄세요.
2. Authentication → Users → **Add user → Create new user**
   이메일·비밀번호를 넣고 **Auto Confirm User를 체크**하세요.
   안 하면 로그인할 때 `Email not confirmed`로 막힙니다.

페이지에는 회원가입이 없습니다. 계정은 대시보드에서만 만듭니다.

**로그인 위치** — 화면 우측 상단, 「건의」 탭 오른쪽의 **○ 버튼**입니다.
로그인하면 ●로 바뀌고 가게 카드에 "평가 남기기"가 나타납니다. 다시 누르면 로그아웃.

○가 아예 안 보이면 `supabase-config.js`의 키를 못 읽은 것입니다.

---

## 5. 확인

| 상태 | 화면 |
|---|---|
| 키 미입력 | 상단에 "샘플 데이터로 보고 있습니다" 배너, 기존 23곳 표시 |
| 연결 성공, 데이터 0곳 | "공개된 가게가 0곳입니다" 배너 |
| GRANT 누락 | "DB를 불러오지 못해 샘플로 대체했습니다 + 에러 메시지" |
| 정상 | 배너 없음, DB의 가게만 표시 |

브라우저 콘솔(F12)에 실제 에러가 찍히니 같이 보세요.

---

## 연동하면서 바뀐 것

**id가 uuid가 됐습니다.** 기존 코드는 `+b.dataset.store`로 숫자 변환을 하고 있었는데, uuid에 `+`를 붙이면 `NaN`이 됩니다. 클릭이 조용히 아무 반응도 없는 형태로 깨지는 자리라 전부 문자열 비교로 바꿨습니다.

**시즌 입력이 바뀌었습니다.** 화면의 `시즌 중 / 시즌 종료 / 연중 판매`는 **결과**지 입력값이 아닙니다. 지금이 시즌인지는 달이 바뀌면 저절로 바뀌어야 하니까요. 그래서 평가 모달은 DB가 실제로 저장하는 값 — `시즌 한정인가` + `몇 월부터 몇 월까지` — 를 받고, 3분류는 조회할 때 계산합니다. `11월~4월`처럼 해를 넘기는 것도 됩니다.

**빈 값을 견디게 했습니다.** DB에는 아직 안 먹어본 가게(점수 `null`)가 들어갈 수 있습니다. 원래 코드는 평균 계산에서 `NaN`이 나고 정렬이 무너졌습니다. 점수 없는 가게는 `—`로 표시되고 Top 10에서는 빠집니다.

**샘플 데이터는 지우지 않았습니다.** `FALLBACK_STORES`로 남아서, 연결 전이거나 실패했을 때 화면이 빈 채로 뜨지 않게 합니다.

---

## 배포 (GitHub → Vercel)

### 0. git 폴더 정리 먼저

`D:\STCake\.git`이 이미 만들어져 있는데 잠금 파일이 남아 있습니다. 그대로 두면 `Unable to create index.lock: File exists` 에러가 납니다. **폴더째 지우고 새로 시작하는 게 가장 깔끔합니다.**

PowerShell에서:

```powershell
cd D:\STCake
Remove-Item -Recurse -Force .git
```

### 1. GitHub에 올리기

**GitHub Desktop을 쓰는 경우** (git 명령어 몰라도 됩니다)

1. File → Add local repository → `D:\STCake` 선택
2. "create a repository" 링크 클릭 → Create repository
3. 커밋 메시지 적고 Commit → **Publish repository**
4. 공개/비공개는 아무거나. 키가 공개돼도 RLS가 막습니다(아래 참고)

**git CLI를 쓰는 경우**

```powershell
cd D:\STCake
git init -b main
git add -A
git commit -m "딸기생크림케이크 지도"
git remote add origin https://github.com/<아이디>/<저장소>.git
git push -u origin main
```

### 2. Vercel 연결

1. [vercel.com](https://vercel.com) → GitHub 계정으로 로그인
2. **Add New → Project** → 방금 만든 저장소 Import
3. Framework Preset이 **Other**인지 확인. 빌드 명령은 비워둡니다
4. Deploy

빌드 단계가 없어서 몇 초면 끝납니다. `https://<프로젝트>.vercel.app` 주소가 나옵니다.

이후로는 `main`에 push할 때마다 자동 배포됩니다.

### 3. 배포 후 확인

- [ ] 페이지가 열리고 **배너가 없는지** (배너가 있으면 위 5번 표 참고)
- [ ] 가게 마커가 DB 데이터로 뜨는지
- [ ] 「건의」 폼 전송이 되는지 → Supabase 대시보드 `suggestions`에 행이 늘었는지
- [ ] ○ 버튼으로 로그인 → "평가 남기기"가 나타나는지
- [ ] Supabase → Authentication → URL Configuration → **Site URL**을 배포 주소로 변경
      (비밀번호 재설정 메일 링크가 localhost로 가는 것을 막습니다)

### 4. 내 도메인 연결 (가비아)

**Vercel 쪽 먼저**

1. 프로젝트 → **Settings → Domains → Add Domain**
2. `example.com` 입력 (www 없이). www도 같이 추가할지 물어보면 **추가**
3. 화면에 필요한 DNS 레코드가 뜹니다:
   - `example.com` → **A 레코드**, 값은 IP 주소
   - `www.example.com` → **CNAME**, 값은 `xxxxxxxx.vercel-dns-0xx.com` 형태

> [!important] 값을 여기 적힌 예시로 쓰지 마세요
> CNAME은 **프로젝트마다 다릅니다.** A 레코드 IP도 바뀔 수 있습니다.
> 반드시 Vercel 대시보드에 표시된 값을 복사하세요.

**가비아 쪽**

먼저 도메인의 네임서버가 **가비아 네임서버**로 되어 있어야 DNS 관리툴이 동작합니다.

1. My가비아 → **서비스 관리** → 도메인 → 해당 도메인 선택
2. **DNS 정보 → DNS 관리** (또는 도메인 통합관리툴 → DNS 관리)
3. **레코드 수정**에서 아래 두 개 추가:

| 타입 | 호스트 | 값 | TTL |
|---|---|---|---|
| A | `@` | Vercel이 알려준 IP | 3600 |
| CNAME | `www` | Vercel이 알려준 주소 (끝에 `.` 포함) | 3600 |

4. 기존에 있던 **가비아 파킹 페이지용 A 레코드는 삭제**하세요. 안 지우면 두 곳을 번갈아 가리킵니다.
5. 저장 → 전파까지 보통 10분~1시간 (최대 24시간)

전파되면 Vercel이 SSL 인증서를 자동 발급합니다. Domains 화면의 상태가 **Valid Configuration**으로 바뀌면 완료입니다.

> [!warning] 가비아 "웹 포워딩"은 쓰지 마세요
> 포워딩은 DNS가 아니라 가비아 서버가 리다이렉트하는 방식이라,
> Vercel이 도메인 소유를 확인하지 못해 **HTTPS 인증서가 발급되지 않습니다.**
> 반드시 위처럼 A/CNAME 레코드로 설정해야 합니다.

**연결 후**

- Supabase → Authentication → **URL Configuration → Site URL**을 새 도메인으로 변경
- Vercel Domains 화면에서 `example.com`이 **Primary**인지 확인 (www는 자동 리다이렉트)

### 키가 공개 저장소에 올라가는 것에 대해

`supabase-config.js`의 publishable key는 **원래 브라우저에 노출되는 값**입니다. 저장소를 비공개로 해도 배포된 페이지의 소스를 보면 그대로 보입니다. 숨기는 게 의미가 없고, 숨길 필요도 없습니다.

막아주는 건 키가 아니라 **RLS**입니다. 배포 전에 이것만 확인하세요:

```sql
-- 4개 테이블 모두 rowsecurity가 true여야 합니다
select tablename, rowsecurity from pg_tables
where schemaname='public' order by tablename;
```

그리고 Authentication → Sign In / Providers에서 **Allow new users to sign up**과 **Allow anonymous sign-ins**가 꺼져 있는지 다시 확인하세요. 둘 중 하나라도 켜져 있으면 아무나 `authenticated` 권한을 얻어 평가를 고칠 수 있습니다.

---

## 가게 좌표(lat/lng)는 어디서 얻는가

`stores.lat/lng`는 NOT NULL인데 데이터 출처가 전부 본인 경험이라 자동으로 채워지지 않습니다. 순서는 이렇습니다.

1. **등록할 때 한 번만 지오코딩한다.** 도로명 주소를 [VWorld 지오코더](https://www.vworld.kr/dev/v4dv_geocoderguide2_s001.do)나 Kakao 로컬 API에 한 번 넣어 나온 좌표를 `stores`에 박아둡니다.
   화면은 여전히 D3로 직접 그리므로 ADR-004(지도 API 안 씀)와 충돌하지 않습니다. **지도를 부르는 게 아니라 주소를 숫자로 바꾸는 것뿐**이고, 그 숫자는 내 DB에 남습니다.
2. **못 채웠으면 비워둬도 됩니다.** 화면이 시군구 폴리곤의 중심으로 대신 찍습니다(`coordOf`). 이 마커는 테두리가 점선으로 나오고 툴팁에 "(위치는 대략)"이 붙습니다.
   디자인 컨셉상 정확한 위치는 필요 없고 서로 겹치지만 않으면 되기 때문에, 좌표를 못 구했다고 등록을 미룰 이유는 없습니다.

> [!warning] `sgg_code`로 지도와 조인하지 마세요
> 지도 TopoJSON은 **통계청 2013 코드**를, `regions.sgg_code`는 **행정표준코드**를 씁니다. 둘 다 5자리라 조인이 비지 않고 **엉뚱한 구에 붙습니다.**
>
> | 코드 | 행정표준코드 (DB) | 통계청 2013 (지도) |
> |---|---|---|
> | `11110` | 종로구 | 노원구 |
> | `11170` | 용산구 | 구로구 |
>
> 그래서 화면은 코드가 아니라 **시도 + 시군구 이름**으로 붙입니다(`muniMatches`). 경기 수원시처럼 지도가 `수원시장안구`로 쪼개둔 곳이 있어 접두 일치까지 봅니다.

---

## 아이콘 · 공유 이미지 다시 만들기

`favicon.svg`는 그대로 쓰이고, 나머지 둘은 SVG가 원본이고 PNG가 실제로 배포되는 파일입니다. SVG를 고쳤다면 PNG를 다시 뽑아야 합니다.

로컬 서버를 띄운 상태에서 (`python -m http.server 5500`):

```bash
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
"$CHROME" --headless --disable-gpu --hide-scrollbars --virtual-time-budget=15000 \
  --window-size=1200,630 --screenshot=og-image.png       http://localhost:5500/og-image.svg
"$CHROME" --headless --disable-gpu --hide-scrollbars --virtual-time-budget=8000 \
  --window-size=180,180  --screenshot=apple-touch-icon.png http://localhost:5500/apple-touch-icon.svg
```

`file://`이 아니라 **http로 열어야** 합니다. `og-image.svg`는 제목에 Gowun Batang 웹폰트를 `@import`로 불러오는데, 이게 로컬 파일에서는 막힙니다. 인터넷도 연결돼 있어야 글꼴이 제대로 박힙니다.

> `og:url`과 `og:image`는 `index.html`에 **punycode**(`xn--ok0b96kfqq18gbyb.com`)로 적혀 있습니다. 한글 도메인을 그대로 주면 미리보기를 못 만드는 크롤러가 있습니다. 도메인이 바뀌면 이 두 줄을 같이 고치세요.

---

## 아직 안 한 것

- **사진** — `cover_photo` 경로는 받아오지만 포스트잇 카드에 이미지 자리가 없어 표시하지 않습니다. `photoUrl(path)`로 공개 URL을 만들 수 있습니다.
- **가게 등록 화면** — 지금은 Supabase 대시보드에서 직접 넣어야 합니다.
- **건의 확인 화면** — `suggestions`는 대시보드에서 읽으세요. anon에게는 select가 막혀 있습니다.
- **건의 스팸 방어** — 허니팟뿐입니다. 실제 스팸이 오면 Edge Function이 필요합니다(ADR-005의 "뒤집는 조건").
- **색인 / sitemap** — robots.txt도 sitemap.xml도 없습니다. 지금은 URL이 `/` 하나뿐이라(탭 전환이 전부 JS 상태입니다) 넣어도 색인될 게 없습니다. 가게별 주소가 생기는 시점에 같이 하는 게 맞습니다.
