/* Supabase 연동 계층
 *
 * DB 스키마(stores/regions/suggestions)와 화면이 쓰는 데이터 모양은 서로 다릅니다.
 * 이 파일이 그 사이를 번역합니다. 화면 코드는 DB 컬럼 이름을 몰라도 되고,
 * DB는 화면 사정을 몰라도 됩니다.
 *
 *   DB                          →  화면
 *   sgg_code + regions 조인     →  prov / city
 *   hours (jsonb)               →  hours (한 줄 문자열)
 *   is_seasonal + in_season     →  season ('season'|'off'|'always')
 *   total_score                 →  score
 *   lng                         →  lon
 */

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js';

/* ---------- 클라이언트 ---------- */

export const configured =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(SUPABASE_URL) &&
  typeof SUPABASE_ANON_KEY === 'string' &&
  SUPABASE_ANON_KEY.length > 40;

export const sb = configured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null;

function need() {
  if (!sb) throw new Error('Supabase가 설정되지 않았습니다. supabase-config.js를 확인하세요.');
  return sb;
}

/* ---------- 변환 헬퍼 ---------- */

const DAY_KO = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };

/** hours jsonb → "11:00-20:00 (월 휴무) · 딸기 소진 시 조기 마감" */
export function formatHours(h) {
  if (!h || typeof h !== 'object') return '영업시간 미확인';
  const days = Object.keys(DAY_KO).filter((k) => h[k]);
  if (!days.length) return h.note || '영업시간 미확인';

  const closed = days.filter((k) => /휴무|휴점|closed/i.test(h[k]));
  const open = days.filter((k) => !closed.includes(k));

  let out;
  if (!open.length) {
    out = '휴무';
  } else {
    const count = {};
    open.forEach((k) => (count[h[k]] = (count[h[k]] || 0) + 1));
    const main = Object.entries(count).sort((a, b) => b[1] - a[1])[0][0];
    const diff = open.filter((k) => h[k] !== main).map((k) => `${DAY_KO[k]} ${h[k]}`);
    out = main + (diff.length ? ` (${diff.join(', ')})` : '');
  }
  if (closed.length) out += ` (${closed.map((k) => DAY_KO[k]).join('·')} 휴무)`;
  if (h.note) out += ` · ${h.note}`;
  return out;
}

/** 화면의 3분류로 접기. in_season은 DB 뷰가 지금 월 기준으로 계산해 내려줍니다. */
function toSeason(row) {
  if (!row.is_seasonal) return 'always';
  return row.in_season ? 'season' : 'off';
}

function adapt(row, regionMap) {
  const r = regionMap.get(row.sgg_code) || {};
  return {
    id: String(row.id),
    name: row.name,
    prov: r.sido || '기타',
    city: r.sigungu || '',
    addr: row.road_address || '',
    hours: formatHours(row.hours),
    insta: row.instagram ? '@' + String(row.instagram).replace(/^@/, '') : '',
    price: row.cake_price,               // null 가능
    season: toSeason(row),
    cream: row.cream_richness,           // null 가능
    sheet: row.sheet_softness,           // null 가능
    berry: row.strawberry_quality,       // null 가능
    score: row.total_score,              // null 가능 (미평가)
    note: row.review || '',
    lat: row.lat,
    lon: row.lng,                        // 화면은 lon, DB는 lng
    cover: row.cover_photo || null,
    raw: row,
  };
}

/* ---------- 읽기 ---------- */

/**
 * 가게 목록을 화면용 모양으로 반환.
 *
 * regions를 조인하지 않고 따로 받아 JS에서 합칩니다.
 * stores_public이 뷰라서 PostgREST의 관계 추론이 불안정하기 때문입니다.
 * 지역 수는 수백 개 수준이라 따로 받아도 비용이 없습니다.
 */
export async function loadStores() {
  const c = need();
  const [storesRes, regionsRes] = await Promise.all([
    c.from('stores_public').select('*'),
    c.from('regions').select('sgg_code, sido, sigungu'),
  ]);
  if (storesRes.error) throw storesRes.error;
  if (regionsRes.error) throw regionsRes.error;

  const regionMap = new Map((regionsRes.data || []).map((r) => [r.sgg_code, r]));
  return (storesRes.data || []).map((row) => adapt(row, regionMap));
}

/** 사진 경로 → 공개 URL */
export function photoUrl(path) {
  if (!path || !sb) return null;
  return sb.storage.from('store-photos').getPublicUrl(path).data.publicUrl;
}

/* ---------- 건의 (익명 쓰기) ---------- */

const KIND_MAP = {
  '정보 수정 (주소 · 영업시간 · 가격)': 'fix',
  '시즌 상태 변경': 'fix',
  '폐업 / 사라짐': 'closed',
  '새로운 가게 제보': 'new',
  '기타': 'etc',
};

/**
 * 익명 insert. RLS 정책상 select는 막혀 있으므로 넣기만 하고 확인은 못 합니다.
 * hp는 허니팟 — 사람에게는 안 보이는 입력칸이라 값이 차 있으면 봇입니다.
 */
export async function submitSuggestion({ kindLabel, storeName, loc, body, contact, hp }) {
  const c = need();
  const text = (body || '').trim();
  if (text.length < 5) throw new Error('내용을 5자 이상 적어주세요.');

  const composed = [
    storeName && `가게: ${storeName}`,
    loc && `지역: ${loc}`,
    kindLabel && `유형: ${kindLabel}`,
    '',
    text,
  ]
    .filter((v) => v !== undefined && v !== null && v !== false)
    .join('\n')
    .slice(0, 1000);

  const { error } = await c.from('suggestions').insert({
    kind: KIND_MAP[kindLabel] || 'etc',
    body: composed,
    contact: (contact || '').trim() || null,
    hp: hp || null,
  });
  if (error) throw error;
  return true;
}

/* ---------- 로그인 (본인 쓰기용) ---------- */

export async function signIn(email, password) {
  const c = need();
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user;
}

export async function signOut() {
  const c = need();
  await c.auth.signOut();
}

export async function currentUser() {
  if (!sb) return null;
  const { data } = await sb.auth.getUser();
  return data?.user || null;
}

export function onAuthChange(cb) {
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((_e, session) => cb(session?.user || null));
  return () => data.subscription.unsubscribe();
}

/* ---------- 평가 저장 (로그인 필요) ---------- */

/**
 * RLS상 authenticated만 통과합니다. 비로그인 상태면 에러가 아니라
 * "0행 수정됨"으로 조용히 지나가므로, 갱신된 행을 돌려받아 직접 확인합니다.
 */
export async function saveRating(id, patch) {
  const c = need();
  const payload = {
    cream_richness: patch.cream,
    sheet_softness: patch.sheet,
    strawberry_quality: patch.berry,
    total_score: patch.score,
    review: patch.note,
    is_seasonal: !!patch.isSeasonal,
    season_start_month: patch.isSeasonal ? patch.seasonStart : null,
    season_end_month: patch.isSeasonal ? patch.seasonEnd : null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await c.from('stores').update(payload).eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) {
    throw new Error('저장되지 않았습니다. 로그인 상태인지 확인하세요. (RLS가 막았을 가능성이 큽니다)');
  }
  return data[0];
}
