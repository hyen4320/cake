/* Supabase 접속 정보
 *
 * Supabase 대시보드 → Project Settings → API 에서 복사해 넣으세요.
 *
 * anon key는 브라우저에 그대로 노출됩니다. 이건 정상이고 숨길 수 없습니다.
 * 대신 모든 테이블에 RLS가 켜져 있어야 합니다 (기획서의 danger 콜아웃 참고).
 * service_role key는 절대 여기에 넣지 마세요. 그건 RLS를 통째로 무시합니다.
 */

export const SUPABASE_URL = 'https://lzjanckxyjssufsfpzap.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_62SI8mfaRxJNVpVgMqsdnQ_tERx091a';
