/**
 * organizationSchema.mjs — 検索・AI 向けの WebSite / Organization 構造化データの単一源（画面には出ない）
 *
 * 名称の似た別サービスと混同されないよう、正式名・別表記・運営元・公式 URL・連絡先を全ページで同じ値にする。
 * 運営元と連絡先は /legal/・特定商取引法に基づく表記の公開値と同じにする（organizationSchema.test.mjs が検査）。
 */
import { SITE_BRAND, SITE_BRAND_JA } from './pageTitle.mjs';

export const SITE_URL = 'https://analytics.keiba.link';
export const OPERATOR_NAME = 'TIROL DATA LABO';
export const CONTACT_EMAIL = 'analytics@tirol.link';
export const TOKUSHOHO_URL = 'https://analytics.tirol.link/tokushoho/';

const ORG_ID = `${SITE_URL}/#organization`;

export const buildOrganizationSchema = () => ({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': ORG_ID,
  name: SITE_BRAND,
  alternateName: [SITE_BRAND_JA, '南関アナリティクス'],
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/apple-touch-icon.png`,
  description: `${SITE_BRAND}（${SITE_BRAND_JA}）は、中央競馬（JRA）と南関競馬（大井・川崎・船橋・浦和）のAI予想サービス。`,
  disambiguatingDescription: `運営は ${OPERATOR_NAME}。公式サイトは ${SITE_URL}/`,
  parentOrganization: { '@type': 'Organization', name: OPERATOR_NAME, url: TOKUSHOHO_URL },
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer support',
    email: CONTACT_EMAIL,
    url: `${SITE_URL}/contact/`,
    availableLanguage: 'ja',
  },
});

export const buildWebSiteSchema = (description) => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': `${SITE_URL}/#website`,
  name: SITE_BRAND,
  alternateName: SITE_BRAND_JA,
  description,
  url: SITE_URL,
  inLanguage: 'ja-JP',
  publisher: { '@id': ORG_ID },
});
