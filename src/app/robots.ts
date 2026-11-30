import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site-url';

/**
 * /robots.txt
 *
 * API 경로는 막는다. 색인해서 쓸모가 없는데 크롤러가 훑으면 그때마다 DB 를
 * 두드리고(지역 하나에 수만 행) 크롤링 예산도 거기서 소진된다.
 *
 * ── AI 학습용 크롤러는 막는다 (2026-11) ─────────────────────────────────
 * 사이트맵의 단지 페이지 10,405곳은 크롤러가 긁을 때마다 오래된 것이 다시 만들어지고,
 * 그게 Vercel 의 ISR 쓰기로 잡힌다. 이 쓰기가 Hobby 한도를 넘겨 사이트가 멈췄다.
 *
 * 학습용 크롤러는 사이트를 통째로 긁어 가지만 **검색 결과에 이 사이트를 띄워 주지
 * 않는다** — 비용만 있고 유입이 없다. 그래서 막는다.
 *
 * 막지 않는 것:
 *  · 검색엔진(Googlebot, Yeti=네이버, Bingbot, Daum) — 유입의 본체다.
 *  · `Google-Extended` 는 막지만 **Googlebot 과 별개다.** 제미나이 학습 여부만 정하는
 *    토큰이라 구글 검색 노출에는 영향이 없다. `Applebot-Extended` 도 같은 구조다.
 *  · 답을 하면서 출처를 링크하는 AI 검색(OAI-SearchBot, ChatGPT-User, PerplexityBot)은
 *    유입을 만들 수 있어 열어 둔다.
 *
 * robots.txt 는 **지키는 크롤러에게만** 통한다. 무시하는 크롤러(Bytespider 가
 * 대표적이다)까지 막으려면 Vercel 방화벽의 AI Bots 규칙을 써야 한다.
 */
const AI_TRAINING_CRAWLERS = [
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

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: AI_TRAINING_CRAWLERS, disallow: '/' },
      { userAgent: '*', allow: '/', disallow: ['/api/'] },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
