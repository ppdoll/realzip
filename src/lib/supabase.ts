import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';

/**
 * 서버 전용 Supabase 클라이언트.
 *
 * supabase-js 2.109 는 전역 WebSocket 이 없으면 **createClient 단계에서 예외를 던진다.**
 * 이 앱은 Realtime 을 전혀 쓰지 않는데도 클라이언트 생성 자체가 막히므로,
 * 전역 WebSocket 이 없는 런타임(Node 20 이하)에서만 ws 를 transport 로 넣어준다.
 * Node 22+ 와 엣지 런타임은 native WebSocket 이 있어 그대로 쓴다.
 *
 * service_role(secret) 키를 쓰므로 서버에서만 import 할 것 — 클라이언트 컴포넌트에서
 * 부르면 키가 브라우저로 나간다.
 */

const hasNativeWebSocket = typeof (globalThis as { WebSocket?: unknown }).WebSocket !== 'undefined';

let cached: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/** 환경변수가 없으면 던진다 — 호출 전에 isSupabaseConfigured() 로 확인할 것. */
export function serverClient(): SupabaseClient {
  if (cached) return cached;

  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 설정되지 않았습니다.');
  }

  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(hasNativeWebSocket ? {} : { realtime: { transport: ws as never } }),
  });
  return cached;
}

export type KeyKind = 'secret' | 'publishable' | 'anon-jwt' | 'unknown';

export const KEY_LABEL: Record<KeyKind, string> = {
  secret: 'secret 키',
  publishable: 'publishable (공개용) 키',
  'anon-jwt': 'anon (공개용) 키',
  unknown: '알 수 없는 형식의 키',
};

/**
 * 키 종류 판별.
 *  · 새 형식: sb_secret_... / sb_publishable_...
 *  · 옛 형식: JWT — payload 의 role 이 service_role 인지 anon 인지로 구분
 */
export function classifyKey(key: string): KeyKind {
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';

  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (payload.role === 'service_role') return 'secret';
      if (payload.role === 'anon') return 'anon-jwt';
    } catch {
      // JWT 로 안 읽히면 unknown
    }
  }
  return 'unknown';
}

/** 페이지 정렬 한 열 */
export type PageOrder = { column: string; ascending?: boolean };

/**
 * 자주 쓰는 페이지 정렬. **그 쿼리 조건이 타는 인덱스와 같은 순서**여야 한다.
 *
 * 순서가 인덱스와 어긋나면 Postgres 가 정렬을 위해 기본키 인덱스를 처음부터 훑는 계획을
 * 고를 수 있고, 그러면 한 페이지에 수 초가 걸리거나 statement timeout 으로 끊긴다.
 * 실측(2026-11): apt_rent 지역 하나를 `id` 순으로 읽으면 11.6초(한 페이지 5.7초)였는데
 * `deal_date desc, id` 로 바꾸니 0.57초였다. apt_rent 의 id 는 동 이름으로 시작해서
 * 한 지역의 행이 id 순서상 흩어져 있기 때문이다.
 *
 * 마지막 열은 항상 유일한 열(id·기본키)이다 — 앞 열이 같은 행끼리도 순서가 정해져야
 * 페이지 경계에서 빠지거나 겹치지 않는다.
 */
export const PAGE_ORDER = {
  /**
   * apt_trade · apt_rent 를 **지역 하나(lawd_cd =) 또는 단지 하나(apt_seq =)** 로 거를 때.
   * `(lawd_cd, deal_date desc)` · `(apt_seq, deal_date desc)` 인덱스를 그대로 탄다.
   */
  dealDate: [{ column: 'deal_date', ascending: false }, { column: 'id' }],
  /** apt_trade 를 **여러 지역(lawd_cd in)** 으로 거를 때. `(lawd_cd, deal_date desc)` 인덱스. */
  regionDealDate: [{ column: 'lawd_cd' }, { column: 'deal_date', ascending: false }, { column: 'id' }],
  /** 기본키가 (lawd_cd, deal_ym) 인 작은 테이블 — ingest_log · rent_ingest_log · region_index */
  logKey: [{ column: 'lawd_cd' }, { column: 'deal_ym' }],
} as const satisfies Record<string, readonly PageOrder[]>;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };
type PageQuery<T> = PromiseLike<PageResult<T>> & {
  order(column: string, options?: { ascending?: boolean }): PageQuery<T>;
  range(from: number, to: number): PageQuery<T>;
  limit(count: number): PageQuery<T>;
  gt(column: string, value: string | number): PageQuery<T>;
};

/**
 * 페이지네이션된 전체 조회.
 *
 * PostgREST 는 요청당 기본 1,000행에서 **조용히 잘린다.** 이 프로젝트에서 같은 실수를
 * 세 번 했다 — 전월세 조회에서 최근 6개월이 사라졌고, ingest_log 커버리지 리포트가
 * 지역이 늘자 "누락된 달"을 거짓으로 보고했다. 그래서 전체 조회는 이 헬퍼만 쓴다.
 *
 * 짧은 페이지가 오면 끝이고, 안전 상한에 닿으면 **던진다** — 잘린 결과를 돌려주는 것보다
 * 시끄럽게 실패하는 편이 낫다.
 *
 * ── 정렬은 필수다 (2026-11) ─────────────────────────────────────────────
 * 전에는 정렬 없이 `range()` 로 잘라 읽었다. 정렬이 없으면 Postgres 는 행 순서를 보장하지
 * 않고, 큰 테이블에서는 동시 순차 스캔을 맞추느라 **쿼리마다 시작 위치가 달라진다.** 그래서
 * 페이지 사이에 행이 빠지고 그 자리를 다른 페이지의 행이 채웠다. 실측: apt_trade 1년치
 * 248,309행을 읽으면 받은 행 수는 맞는데 고유한 행은 177,961~180,838 — **매번 26~28% 가
 * 빠지고 중복으로 채워졌다.** 지역 페이지·회전율·전세가율·사이트맵이 모두 이걸로 읽었다.
 *
 * 그래서 `order` 를 필수로 받는다. 두 방식이 있다:
 *
 *  · `order: 'id'` (열 이름 하나) — **키셋.** `id > 마지막 id` 로 다음 페이지를 잡는다.
 *    페이지가 몇 번째든 비용이 같아서 전국 단위 큰 읽기에 쓴다. 그 열을 **select 에
 *    넣어야** 한다(마지막 값을 읽어야 하므로). 전국 1년 248,309행: 38초, 빠짐·중복 0.
 *    지역으로 거르는 쿼리에는 쓰지 않는다 — 흩어진 지역을 `.in()` 으로 묶으니 기본키를
 *    훑다가 statement timeout 이 났다.
 *
 *  · `order: PAGE_ORDER.xxx` (열 배열) — **offset + 정렬.** 지역·단지로 거른 쿼리용.
 *    결과가 수천~수만 행이라 offset 이 깊어지지 않는다. 같은 방식을 전국 단위에 쓰면
 *    뒤 페이지에서 앞 행을 전부 세고 넘어가느라 statement timeout 이 난다(실측).
 */
export async function fetchAllPaged<T>(
  makeQuery: () => PageQuery<T>,
  opts: { order: string | readonly PageOrder[]; page?: number; hardLimit?: number; label?: string },
): Promise<T[]> {
  const page = opts.page ?? 1000;
  const hardLimit = opts.hardLimit ?? 500_000;
  const label = opts.label ?? '조회';
  const out: T[] = [];

  const take = async (q: PageQuery<T>): Promise<T[] | null> => {
    const { data, error } = await q;
    if (error) throw new Error(`${label} 실패: ${error.message}`);
    if (!data || data.length === 0) return null;
    out.push(...data);
    return data.length < page ? null : data;
  };

  if (typeof opts.order === 'string') {
    const key = opts.order;
    let last: string | number | null = null;
    while (out.length < hardLimit) {
      let q = makeQuery().order(key, { ascending: true }).limit(page);
      if (last !== null) q = q.gt(key, last);
      const full = await take(q);
      if (!full) return out;
      const v = (full[full.length - 1] as Record<string, unknown>)[key];
      if (typeof v !== 'string' && typeof v !== 'number') {
        // 키셋 열을 select 에 안 넣으면 여기서 멈춘다 — 조용히 첫 페이지만 돌려주지 않는다
        throw new Error(`${label}: 키셋 열 '${key}' 가 결과에 없습니다. select 에 넣어야 합니다.`);
      }
      last = v;
    }
  } else {
    for (let offset = 0; offset < hardLimit; offset += page) {
      let q = makeQuery();
      for (const o of opts.order) q = q.order(o.column, { ascending: o.ascending ?? true });
      if (!(await take(q.range(offset, offset + page - 1)))) return out;
    }
  }
  throw new Error(
    `${label}가 안전 상한(${hardLimit.toLocaleString('ko-KR')}행)에 닿았습니다. ` +
      '조용히 자르지 않기 위해 실패로 처리합니다 — 조건을 좁히거나 상한을 올리세요.',
  );
}
