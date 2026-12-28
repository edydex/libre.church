// Adding a library song or a Bible passage to a service: the same steps for the workspace's
// planner and the church app's Show editor, so a service is built the same way in both.
import serviceCore from '../../packages/service-core/index.js'
import { insertionPoint } from './plannerTemplates'
import { addReadingTitle } from './plannerPresentation'
import { joinChapters } from './plannerPassageChapters'
import { appendBlankSlide } from './plannerReadingGroups'
import { applySongSectionLanguages, songDocumentSectionLanguages } from './plannerSongLanguages'
import { parsePlannerLibrarySongDocument } from './serviceDocumentPlannerModel'
import { setReadingTemplate } from './readingTemplates'

const CHANNEL_IDS = ['english', 'russian', 'media'] as const
type ChannelId = typeof CHANNEL_IDS[number]
const cloneProject = (project: any) => JSON.parse(JSON.stringify(project))

/**
 * Pins a song from the church's library (GET library/songs/:syncId → item) after the selected
 * item: every reviewed language, aligned where the arrangements match, singers following, and a
 * blank slide after it. `unaligned` says a translation could not follow the primary arrangement.
 */
export function addLibrarySongToProject(draft: any, librarySong: any, { selectedId, uuid }: { selectedId: string | null; uuid: () => string }) {
  const documents = (librarySong.syncDocuments || []).map((value: any) => ({
    ...value,
    ...parsePlannerLibrarySongDocument(value.source, {
      fileName: `${value.id}.md`,
    }),
  }))
  if (!documents.length) throw new Error('This song has no reviewed document to pin.')

  let project = cloneProject(draft)
  const pinned = documents.map((value: any) => {
    const result = (serviceCore.addSongResource as any)(project, value.document, {
      provider: 'heritage-community',
      providerId: 'song-library',
      itemId: librarySong.syncId,
      revision: value.revision,
    })
    project = result.project
    return { ...value, resourceId: result.resourceId }
  })
  const english = pinned.find((value: any) => value.document.language === 'en')
  const russian = pinned.find((value: any) => value.document.language === 'ru')
  const primary = (librarySong.defaultSongLanguage === 'en' ? english : russian) || english || russian || pinned[0]
  const compatible = (candidate: any) => (
    !candidate
    || candidate.resourceId === primary.resourceId
    || serviceCore.compareSongTranslations(primary.document, candidate.document).compatible
  )
  const alignedEnglish = compatible(english) ? english : null
  const alignedRussian = compatible(russian) ? russian : null
  const resourceByChannel = {
    english: alignedEnglish?.resourceId || primary.resourceId,
    russian: alignedRussian?.resourceId || primary.resourceId,
    media: alignedRussian?.resourceId || alignedEnglish?.resourceId || primary.resourceId,
  }
  const primaryChannelId = resourceByChannel.english === primary.resourceId
    ? 'english'
    : resourceByChannel.russian === primary.resourceId
      ? 'russian'
      : 'media'
  const arrangementSource = [primary, alignedEnglish, alignedRussian]
    .filter(Boolean)
    .sort((left: any, right: any) => (
      right.arrangementSectionIds.length - left.arrangementSectionIds.length
    ))[0]
  const itemId = `song-${uuid()}`
  project = serviceCore.addProjectItem(project, {
    id: itemId,
    kind: 'song',
    ...(librarySong.projectionStyle ? {textStyle:librarySong.projectionStyle} : {}),
    title: [librarySong.title, librarySong.russianTitle]
      .filter(Boolean)
      .filter((value: string, index: number, values: string[]) => values.indexOf(value) === index)
      .join(' / '),
    operatorNotes: `From Community song ${librarySong.syncId} v${librarySong.syncVersion}.`,
    variants: Object.fromEntries(CHANNEL_IDS.map(channelId => [channelId, {
      mode: 'content',
      resourceId: resourceByChannel[channelId],
      titleCardMode: 'simple',
    }])),
    arrangement: arrangementSource.arrangementSectionIds.map((sectionId: string) => ({
      id: `arr-${uuid()}`,
      sectionId,
    })),
    primaryChannelId,
    songPresentation: { stackedTranslation: Boolean(alignedEnglish && alignedRussian && alignedEnglish.resourceId !== alignedRussian.resourceId), primaryChannelId,
      secondaryChannelId: alignedEnglish && alignedRussian ? (primaryChannelId === 'english' ? 'russian' : 'english') : null,
      credits: [...new Set(pinned.flatMap((value:any) => [...(value.document.authors || []), ...(value.document.composers || []), ...(value.document.translators || [])]))].join(' / ').slice(0,500) },
    titlePresetId: 'wotbc-song-title',
    lyricsPresetId: alignedEnglish && alignedRussian ? 'wotbc-song-stacked' : 'wotbc-song-lyrics',
  }, {
    ...insertionPoint(draft, selectedId, false, true),
    now: new Date().toISOString(),
  })
  const singersSourceChannelId = primaryChannelId
  project = serviceCore.setSongChannelTreatment(project, {
    itemId,
    channelId: 'media',
    mode: 'derive-next-text',
    sourceChannelId: singersSourceChannelId,
    now: new Date().toISOString(),
  })
  project = applySongSectionLanguages(project, itemId, librarySong.sectionPrimaryLanguages || songDocumentSectionLanguages(documents))
  project = appendBlankSlide(project, itemId)
  const unaligned = Boolean((english && !alignedEnglish) || (russian && !alignedRussian))
  return { project, itemId, unaligned }
}

/**
 * Adds a looked-up Bible passage (POST library/bible-passage → passage). A reading gets its title
 * slide and a blank after it; a passage inside the sermon is a single sermon-scripture item.
 * A passage across chapters is given as one looked-up passage for each chapter, in order (see
 * passageChapters), and becomes one passage: its slides run on from one chapter into the next.
 */
export function addPassageToProject(draft: any, found: any, options: {
  selectedId: string | null; uuid: () => string; sermonPassage: boolean
  translationNames: { english: string; russian: string }; readingTemplate?: string
}) {
  const { selectedId, uuid, sermonPassage } = options
  const itemId = `bible-${uuid()}`
  const place = insertionPoint(draft, selectedId, false, !sermonPassage)
  const passage = joinChapters(Array.isArray(found) ? found : [found])
  const item = {
    id: itemId,
    title: `${passage.title} · ${passage.passagesByChannel.english.translationId} / ${passage.passagesByChannel.russian.translationId}`,
    range: passage.range,
    ...(passage.verseNumbers ? {verseNumbers: passage.verseNumbers} : {}),
    passagesByChannel: passage.passagesByChannel,
    presetId: sermonPassage ? 'wotbc-sermon-scripture' : 'wotbc-reading',
    operatorNotes: `Exact Bible text and attribution pinned from the selected editions.\nEnglish source: ${passage.sources.english}\nRussian source: ${passage.sources.russian}`,
  }
  const at = { parentId: place.parentId, index: place.index, now: new Date().toISOString() }
  // addBibleItem checks the verses of one chapter; joinChapters has checked a longer passage's.
  let project = passage.range.start.chapter === passage.range.end.chapter ? serviceCore.addBibleItem(draft, { ...item, ...at })
    : serviceCore.addProjectItem(draft, { ...item, kind: 'bible' }, at)
  if (!sermonPassage) project = addReadingTitle(project, itemId, options.translationNames)
  if (!sermonPassage && options.readingTemplate === 'pre-sermon') project = setReadingTemplate(project, `${itemId}-title`, 'pre-sermon')
  if (!sermonPassage) project = appendBlankSlide(project, `${itemId}-reading`)
  return { project, itemId, selectId: sermonPassage ? itemId : `${itemId}-title` }
}
