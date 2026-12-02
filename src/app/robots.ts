import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site-url';

/**
 * /robots.txt
 *
 * API 경로는 막는다. 색인해서 쓸모가 없는데 크롤러가 훑으면 그때마다 DB 를
 * 두드리고(지역 하나에 수만 행) 크롤링 예산도 거기서 소진된다.
 *
 * ── 유입 없이 긁기만 하는 크롤러는 막는다 ───────────────────────────────
 * 사이트맵의 단지 페이지 약 10,000곳은 크롤러가 긁을 때마다 오래된 것이 다시 만들어지고,
 * 그게 Vercel 의 ISR 쓰기로 잡힌다. 이 쓰기가 Hobby 한도를 넘겨 사이트가 멈췄다(2026-11).
 * 실측으로 평소(11/19~27) 요청의 약 80% 가 봇이었고 대부분 단지 페이지를 긁었다.
 *
 * 막는 기준은 "긁어 가는 양에 비해 이 사이트로 사람을 보내 주는가"다.
 *
 *  · AI 학습 크롤러(AI_TRAINING) — 학습용으로 통째로 긁어 가고 검색 결과에 이 사이트를
 *    띄워 주지 않는다.
 *  · meta-webindexer — 메타 AI 검색 색인용이다. 하루 평균 1,126건, 많은 날은 8,571건을
 *    긁었다(11/24). 메타 AI 가 한국 아파트 실거래가 질문에 이 사이트로 사람을 보낼 일은
 *    드물다 — 긁는 양에 비해 돌아오는 게 없다.
 *  · SEO 분석 도구(SEO_TOOLS) — 다른 사이트 운영자의 경쟁 분석용 데이터를 모은다. 이
 *    사이트에는 아무 이득이 없다. semrush 가 하루 평균 1,211건, 많은 날은 5,234건(11/25).
 *
 * 막지 않는 것:
 *  · 검색엔진(Googlebot, Yeti=네이버, Bingbot, Daum) — 유입의 본체다.
 *  · `Google-Extended` 는 막지만 **Googlebot 과 별개다.** 제미나이 학습 여부만 정하는
 *    토큰이라 구글 검색 노출에는 영향이 없다. `Applebot-Extended` 도 같은 구조다.
 *  · OAI-SearchBot · ChatGPT-User · PerplexityBot — ChatGPT·퍼플렉시티 검색은 답하면서
 *    출처로 링크를 건다. 유입을 만들 수 있어 열어 둔다(oai-searchbot 하루 평균 642건).
 *
 * robots.txt 는 **지키는 크롤러에게만** 통한다. 무시하는 크롤러(Bytespider 가
 * 대표적이다)까지 막으려면 Vercel 방화벽 규칙을 써야 한다. 크롤러가 바뀐 robots.txt 를
 * 읽기까지 몇 시간이 걸릴 수 있다.
 */
const AI_TRAINING = [
  'GPTBot',
  'ClaudeBot',
  'anthropic-ai',
  'CCBot',
  'Google-Extended',
  'Applebot-Extended',
  'Bytespider',
  'meta-externalagent',
  'Amazonbot',
  'cohere-ai',
  'Diffbot',
];

/** 메타 AI 검색 색인 — 위 주석의 측정값 참고 */
const AI_INDEXERS_BLOCKED = ['meta-webindexer'];

/**
 * SEO 분석 도구. semrush 는 크롤러마다 이름이 다르다 — 주 크롤러(SemrushBot)와
 * 사이트 감사용(SiteAuditBot)을 함께 막는다.
 */
const SEO_TOOLS = ['SemrushBot', 'SiteAuditBot'];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: [...AI_TRAINING, ...AI_INDEXERS_BLOCKED, ...SEO_TOOLS], disallow: '/' },
      { userAgent: '*', allow: '/', disallow: ['/api/'] },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
