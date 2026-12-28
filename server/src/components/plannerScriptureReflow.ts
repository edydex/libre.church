import { isScripturePageGroup } from './plannerScriptureGroups'
import core from '../../packages/service-core/index.js'
import formatting from '../../packages/service-core/node/services/project/SlideFormatting.js'
import { scripturePages } from './plannerPresentation'
import { scriptureTranslationScope } from './plannerScriptureTranslations'
import { isReadingGroup } from './plannerReadingGroups'
import { continuesPassage, verseChapters, versesRange, versesReference } from './plannerPassageChapters'

type Project = Record<string, any>
const clone = (value:any) => JSON.parse(JSON.stringify(value))
const numbers = (item:any):number[] => (Object.values(item.passagesByChannel)[0] as any).verses.map((verse:any)=>verse.number)
const reference = (passage:any,chapter:number,verses:number[]) => versesReference(passage.reference.replace(/\s+\d+:.*$/,''),chapter,verses)
/** Where the item's verses are; a list of chosen verses is only kept within one chapter. */
function place(item:any,chapter:number,verses:number[]) {
  item.range=versesRange(item.range.bookId,chapter,verses)
  if(item.range.end.chapter===chapter)item.verseNumbers=verses
  else delete item.verseNumbers
}
function edited(item:any) {
  return Object.values(item.passagesByChannel).some((passage:any)=>passage.displayText!==undefined)
}
function compatible(previous:any, item:any) {
  // An authored excerpt, cue, duration or other page-specific instruction is a
  // deliberate boundary. Never silently move it to an earlier verse.
  return !edited(previous) && !edited(item) && !item.translationCues && item.plannedDurationSeconds===undefined
    && previous.presetId===item.presetId && previous.operatorNotes===item.operatorNotes
    && JSON.stringify(previous.textStyle)===JSON.stringify(item.textStyle)
    && continuesPassage(previous,item)
    && JSON.stringify(Object.keys(previous.passagesByChannel))===JSON.stringify(Object.keys(item.passagesByChannel))
    && Object.keys(previous.passagesByChannel).every(channel=>{
      const a=previous.passagesByChannel[channel],b=item.passagesByChannel[channel]
      return a.translationId===b.translationId && a.attribution===b.attribution
    })
}
function combine(items:any[]) {
  const merged=clone(items[0])
  for (const channel of Object.keys(merged.passagesByChannel)) {
    const verses:any[]=[],spans:any[]=[]
    for(const item of items) {
      const passage=item.passagesByChannel[channel]
      const offset=verses.length ? formatting.scriptureFlowText(verses).length+1 : 0
      spans.push(...(passage.spans||[]).map((span:any)=>({...span,start:span.start+offset,end:span.end+offset})))
      verses.push(...passage.verses)
    }
    const passage=merged.passagesByChannel[channel]
    delete passage.contentSha256
    passage.verses=verses
    passage.spans=spans
    passage.reference=reference(passage,merged.range.start.chapter,verses.map(v=>v.number))
    if (items.some(item=>item.passagesByChannel[channel].displayReference !== undefined)) {
      passage.displayReference=items[0].passagesByChannel[channel].displayReference ?? passage.reference
    }
  }
  place(merged,merged.range.start.chapter,numbers(merged))
  return merged
}
/** `start`: where the page begins in the passage (verse numbers repeat across chapters). */
function pageFrom(merged:any,verses:number[],id:string,start:number) {
  const page=clone(merged),first=start===0,chapter=verseChapters(merged.range.start.chapter,numbers(merged))[start]
  page.id=id;place(page,chapter,verses)
  for (const passage of Object.values(page.passagesByChannel) as any[]) {
    const offset=start ? formatting.scriptureFlowText(passage.verses.slice(0,start)).length+1 : 0
    passage.verses=passage.verses.slice(start,start+verses.length)
    const length=formatting.scriptureFlowText(passage.verses).length
    passage.spans=(passage.spans||[]).filter((s:any)=>s.end>offset&&s.start<offset+length)
      .map((s:any)=>({...s,start:Math.max(0,s.start-offset),end:Math.min(length,s.end-offset)}))
    passage.reference=reference(passage,chapter,verses)
    if (passage.displayReference !== undefined) passage.displayReference=first ? passage.displayReference : ''
    delete passage.contentSha256
  }
  page.title=(Object.values(page.passagesByChannel)[0] as any).reference
  if(!first){delete page.translationCues;delete page.translationCueSettings;delete page.plannedDurationSeconds}
  return page
}

/** Reflow only this passage, greedily moving whole verses. Saved pages stay
 * untouched until a size is committed; Undo restores the complete old layout. */
export function reflowScripture(project:Project,selectedId:string,bodySize:number) {
  const scope=scriptureTranslationScope(project,selectedId)
  if(!scope)throw new Error('Select a Scripture slide to change its size.')
  const next=clone(project),original=next.items[selectedId]
  const parent=(Object.values(next.items) as any[]).find(item=>item.kind==='group'&&item.childIds.includes(selectedId))
  let siblings:string[]=parent ? parent.childIds : next.rootItemIds
  let selected=selectedId,protectedPages=0
  const segments:string[][]=[]
  for(const id of scope.itemIds) {
    const item=next.items[id]
    item.textStyle={...item.textStyle,bodySize}
    const last=segments.at(-1),previous=last?.at(-1)
    if(previous && siblings.indexOf(id)===siblings.indexOf(previous)+1 && compatible(next.items[previous],item))last!.push(id)
    else segments.push([id])
  }
  for(const ids of segments) {
    const items=ids.map(id=>next.items[id])
    if(items.some(edited)){protectedPages+=items.length;continue}
    const merged=combine(items),pages=scripturePages(merged)
    const index=siblings.indexOf(ids[0])
    // A formerly single page needs a standard pagination group so its pages
    // stay one passage for subsequent size/edition changes and SyncShow.
    const existingPageGroup=parent && (isReadingGroup(next,parent)
      || isScripturePageGroup(next,parent))
    const wrap=scope.itemIds.length===1 && pages.length>1 && !existingPageGroup
    let prefix=wrap ? original.id : (parent && parent.childIds.every((id:string)=>next.items[id]?.kind==='bible') ? parent.id : ids[0].replace(/-v\d+-\d+$/,''))
    if(wrap) {
      next.items[original.id]={id:original.id,kind:'group',groupKind:'section',title:original.title,
        operatorNotes:'',createdAt:original.createdAt,updatedAt:original.updatedAt,childIds:[]}
      siblings=next.items[original.id].childIds
    } else ids.forEach(id=>delete next.items[id])
    // The page that now holds the selected slide's first verse stays selected.
    const at=ids.includes(selectedId) ? items.slice(0,ids.indexOf(selectedId)).reduce((sum,item)=>sum+numbers(item).length,0) : -1
    let start=0
    const newIds=pages.map((verses,i)=>{
      let id=!wrap && ids[i] ? ids[i] : `${prefix.slice(0,100)}-v${verses[0]}-${verses.at(-1)}`
      const base=id;let suffix=2
      while(next.items[id])id=`${base}-${suffix++}`
      next.items[id]=pageFrom(merged,verses,id,start)
      if(at>=start&&at<start+verses.length)selected=id
      start+=verses.length
      return id
    })
    if(wrap)siblings.push(...newIds)
    else siblings.splice(index,ids.length,...newIds)
  }
  // Keep existing sermon-link provenance and update only its page counters.
  const links=new Map<string,any[]>()
  const visit=(id:string)=>{const item=next.items[id];if(item.kind==='group')return item.childIds.forEach(visit)
    if(item.sermonReading){const key=`${item.sermonReading.sermonResourceId}:${item.sermonReading.referenceId}`;const entries=links.get(key)||[];entries.push(item);links.set(key,entries)}}
  next.rootItemIds.forEach(visit)
  links.forEach(items=>items.forEach((item,index)=>{item.sermonReading={...item.sermonReading,chunkIndex:index,chunkCount:items.length}}))
  return {project:core.normalizeServiceProject(next),selectedId:selected,protectedPages}
}
