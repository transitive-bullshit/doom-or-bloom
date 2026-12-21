import { getTranslations } from 'next-intl/server'
import { defaultLocale, localeOptions, localizedPath } from '@/i18n/config'
import { publicPages, siteUrl } from '@/lib/site'
import { blogPosts } from '@/lib/blog/posts'
import { pdoomDownloadPath } from '@/lib/p-doom/copy'

import { loadExamples } from '@/components/landing/data'

// Profiles and posts change only with a deployment.
export const dynamic = 'error'
export const revalidate = false

// Stays English. Route handlers have no root params, so pass the locale.
export async function GET() {
  const [people, t] = await Promise.all([
    loadExamples(false),
    getTranslations({ locale: defaultLocale, namespace: 'Pages' })
  ])

  const personaPages = people.map((person) => ({
    path: `/users/${person.slug}`,
    title: person.name
  }))

  const text = [
    '# Doom or Bloom',
    '',
    '> Map your AI worldview, and see how it compares with others. Explore expected benefits, harms, and how much AI could change the world.',
    '',
    'The assessment adapts to your answers and produces a worldview map, estimated P(doom), and details about your views and demonstrated reasoning.',
    '',
    'Simulated user pages show simulated assessments grounded in public sources, with questions, simulated answers, and source links. These are simulations, not answers submitted by the named people.',
    '',
    'The assessment and interpretation ranges are experimental, not validated measurements or calibrated probabilities. Map coordinates describe beliefs; they are not predictions of event probability.',
    '',
    'Submitted answers and results are persisted in PostgreSQL as immutable snapshots. Assessments are private by default. Anonymous ownership uses a browser session; optional X sign-in makes assessments recoverable across browsers. Unsubmitted typing stays in the browser.',
    '',
    'The start link /assessments?start=1 opens a new draft for a first-time visitor or the existing library. /assessments lists the current owner’s assessments; /assessments/<id> is the private detail route. Drafts are saved only after the first submitted answer. Library statuses are In progress, Ready to publish, and Published. Published assessments are frozen; continuing creates a separate private fork.',
    '',
    'Publishing exposes the answers and inferred results at /public/assessments/<id>. These pages are server-rendered and indexable. The /data subroute provides the published resource, and /social-image.png provides a 1200×630 preview. Unpublishing removes the page, data and preview image; third-party copies may persist. Public access is checked independently of the URL prefix.',
    '',
    '## Pages',
    '',
    ...publicPages.map(
      ({ key, path }) =>
        `- [${t(`${key}.title`)}](${siteUrl}${path}): ${t(`${key}.description`)}`
    ),
    '',
    'The P(doom) page explains the term, lists the P(doom) that prominent thought leaders have stated in public and the reasons some refuse to give one, describes six scenarios for how advanced AI could end in catastrophe, and closes with numbered sources and a reading list. The directory of simulated users shows a rough P(doom) inferred from each simulation.',
    '',
    `- [Public P(doom) statements (CSV)](${siteUrl}${pdoomDownloadPath}): The curated table with source URLs and dates, outcomes, horizons and conditions. Ranges remain text; no-number responses are marked separately. These are public statements, not simulated estimates or a representative survey. Cite the /p-doom page and the original source; the numbers are not directly comparable.`,
    '',
    '## Blog',
    '',
    `Posts are written in English, and some are translated. RSS: ${siteUrl}/blog/rss.xml`,
    '',
    ...blogPosts().map(
      ({ slug, title, description }) =>
        `- [${title}](${siteUrl}/blog/${slug}): ${description}`
    ),
    '',
    '## Languages',
    '',
    'English pages have unprefixed URLs; other languages add a prefix. The site, the assessment interface and its questions, results, About and Privacy are translated (authored assessment text is machine-translated, with native review of the root question, recovery copy and result claims). Simulated answers and participant answers stay as written, so simulated-user and published assessment pages are indexed in English only. The P(doom) explainer is written in English and also indexed in English only. Blog posts are written in English; translated posts are indexed in every language.',
    '',
    ...localeOptions.map(
      ({ code, tag, endonym }) =>
        `- [${endonym}](${siteUrl}${localizedPath('/', code)}) (${tag})`
    ),
    '',
    '## Simulated users',
    '',
    ...personaPages.map(({ path, title }) => `- [${title}](${siteUrl}${path})`),
    ''
  ].join('\n')

  return new Response(text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8'
    }
  })
}
