import test from 'node:test'
import assert from 'node:assert/strict'
import core from '../packages/service-core/index.js'
import { addPassageToProject } from '../src/components/plannerActions'
import { passageChapters } from '../src/components/plannerPassageChapters'
import { preparePlannerPresentation, scripturePages } from '../src/components/plannerPresentation'
import { reflowScripture } from '../src/components/plannerScriptureReflow'
import { replaceScriptureTranslation, scriptureTranslationRequests, scriptureTranslationScope } from '../src/components/plannerScriptureTranslations'
import { isScripturePageGroup } from '../src/components/plannerScriptureGroups'
import formatting from '../packages/service-core/node/services/project/SlideFormatting.js'
import typography from '../packages/service-core/node/services/project/SlideTypography.js'
import { plannerSlides } from '../src/components/plannerSlides'
import { passageSelectionChoices } from '../packages/bible-reference/range.js'

const spanOf=(text:string)=>passageChapters(passageSelectionChoices(text)[0])
const service=()=>core.createServiceProject({id:'chapters',title:'Sunday',serviceDate:'2026-09-23',preferredProfileId:'main-sanctuary',presetPack:{id:'main-sanctuary',version:1,sha256:null},
  channels:[{id:'english',label:'English',language:'en'},{id:'russian',label:'Russian',language:'ru'},{id:'media',label:'Stage',language:'und'}]})
/** What the church server answers for one chapter's verses. */
const lookedUp=(book:string,bookId:string,{chapter,startVerse,endVerse}:any,words=5)=>{
  const reference=`${book} ${chapter}:${startVerse}${endVerse===startVerse?'':`-${endVerse}`}`
  const passage=(translationId:string)=>({reference,translationId,attribution:`${translationId} credit`,
    verses:Array.from({length:endVerse-startVerse+1},(_,i)=>({number:startVerse+i,text:`${translationId} ${chapter}:${startVerse+i} ${'word '.repeat(words)}`.trim()}))})
  return {schemaVersion:1,title:reference,range:{schemaVersion:1,bookId,start:{chapter,verse:startVerse},end:{chapter,verse:endVerse}},
    passagesByChannel:{english:passage('LSB'),russian:passage('SYNO-W'),media:passage('SYNO-W')},sources:{english:'https://en.example',russian:'https://ru.example'}}
}
const add=(project:any,text:string,options={},words?:number)=>{
  const {chapters}=spanOf(text)
  const added=addPassageToProject(project,chapters.map(part=>lookedUp('Romans','Rom',part,words)),{selectedId:project.rootItemIds.at(-1) || null,uuid:()=>'r',sermonPassage:false,
    translationNames:{english:'Legacy Standard Bible',russian:'SYNO-W'},...options})
  return {...added,project:preparePlannerPresentation(added.project,{paginateItemIds:new Set(Object.keys(added.project.items).filter(id=>!project.items[id]))}).project}
}
const verses=(p:any,channel='english')=>plannerSlides(p).filter(row=>row.kind==='bible').map(row=>{
  const passage=p.items[row.itemId].passagesByChannel[channel]; return `${passage.reference}|${passage.verses.map((v:any)=>v.number).join(',')}`})

test('a passage across chapters is the rest of the first, whole chapters between, and the start of the last',()=>{
  assert.deepEqual(spanOf('rom 11:33-12:2').chapters,[{chapter:11,startVerse:33,endVerse:36},{chapter:12,startVerse:1,endVerse:2}])
  assert.deepEqual(spanOf('Matt 5:1-7:29').chapters.map(part=>[part.chapter,part.startVerse,part.endVerse]),[[5,1,48],[6,1,34],[7,1,29]])
  assert.deepEqual(spanOf('John 3:16-18'),{chapters:[{chapter:3,startVerse:16,endVerse:18}],problem:''})
  assert.equal(spanOf('rom 11:40-12:2').problem,'Romans 11 has 36 verses.')
  assert.equal(spanOf('rom 11:33-12:22').problem,'Romans 12 has 21 verses.')
  assert.match(spanOf('Gen 1:1-20:1').problem,/up to 200 verses/)
  assert.match(passageChapters({book:'Romans',startChapter:12,startVerse:1,endChapter:11,endVerse:2}).problem,/must follow the start/)
})

test('a reading across chapters runs straight on: the end of one chapter and the start of the next share a slide',()=>{
  const {project,selectId}=add(service(),'rom 11:33-12:2')
  assert.equal(project.rootItemIds.length,1)
  const group=project.items[project.rootItemIds[0]]
  assert.deepEqual(group.childIds.map((id:string)=>project.items[id].kind),['notice','bible','blank'])
  assert.equal(group.title,'Romans 11:33-12:2 · LSB / SYNO-W')
  assert.equal(group.childIds[0],selectId)
  assert.equal(project.items[selectId].textByChannel.english,'Romans 11:33-12:2\nLegacy Standard Bible')
  assert.equal(project.items[selectId].textByChannel.russian,'Римлянам 11:33-12:2\nСинодальный перевод')
  assert.deepEqual(verses(project),['Romans 11:33-12:2|33,34,35,36,1,2'])
  const slide=project.items[group.childIds[1]]
  assert.match(formatting.scriptureFlowText(slide.passagesByChannel.english.verses),/³⁶\u2060LSB 11:36 .* ¹\u2060LSB 12:1 /)
  // Saved, opened again and shown, as on other computers and in the versions already installed.
  const saved=core.serializeHeritageServiceDocument(core.createHeritageServiceDocument({...project,revision:1}))
  const opened=core.parseHeritageServiceDocumentSource(saved).project
  assert.deepEqual(opened.items[slide.id].range,{bookId:'Rom',start:{chapter:11,verse:33},end:{chapter:12,verse:2}})
  assert.equal(preparePlannerPresentation(opened,{paginateItemIds:new Set()}).changed,false)
})

test('the title is written with the dash its verses use',()=>{
  const title=(passages:any[])=>addPassageToProject(service(),passages,{selectedId:null,uuid:()=>'r',sermonPassage:false,translationNames:{english:'LSB',russian:'SYNO-W'}}).project.items['bible-r-title'].textByChannel.english.split('\n')[0]
  assert.equal(title(spanOf('rom 11:36-12:1').chapters.map(part=>lookedUp('Romans','Rom',part))),'Romans 11:36-12:1')
  const dashed=JSON.parse(JSON.stringify(spanOf('rom 11:33-12:2').chapters.map(part=>lookedUp('Romans','Rom',part))).replace(/(\d)-(\d)/g,'$1–$2'))
  assert.equal(title(dashed),'Romans 11:33–12:2')
})

test('a chapter that comes back short is refused, and nothing is added',()=>{
  const parts=spanOf('rom 11:33-12:2').chapters.map(part=>lookedUp('Romans','Rom',part))
  parts[0].passagesByChannel.russian.verses.pop()
  assert.throws(()=>addPassageToProject(service(),parts,{selectedId:null,uuid:()=>'r',sermonPassage:false,translationNames:{english:'LSB',russian:'SYNO-W'}}),/every selected verse/)
})

const words=(p:any,ids:string[],channel='russian')=>ids.flatMap(id=>p.items[id].passagesByChannel[channel].verses.map((v:any)=>v.text.split(' ')[1]))
const everyVerse=[...Array.from({length:36},(_,i)=>`11:${i+1}`),...Array.from({length:21},(_,i)=>`12:${i+1}`),'13:1','13:2','13:3']

test('a long passage fills its slides without a break at a chapter, and every verse is there once, in order',()=>{
  const {project}=add(service(),'rom 11:1-13:3',{},14)
  assert.equal(project.rootItemIds.length,1)
  const group=project.items[project.rootItemIds[0]], pages=group.childIds.slice(1,-1)
  assert.ok(pages.length>4 && pages.every((id:string)=>project.items[id].kind==='bible'))
  assert.deepEqual(words(project,pages),everyVerse)
  const over=pages.filter((id:string)=>project.items[id].range.start.chapter!==project.items[id].range.end.chapter)
  assert.ok(over.length>0)
  for(const id of over){const {range,passagesByChannel}=project.items[id],{start,end}=range
    assert.equal(passagesByChannel.english.reference,`Romans ${start.chapter}:${start.verse}–${end.chapter}:${end.verse}`)}
  // A slide ends only where the next verse no longer fits, at a chapter as anywhere else.
  pages.slice(1).forEach((id:string,index:number)=>{
    const before=JSON.parse(JSON.stringify(project.items[pages[index]]))
    for(const channel of Object.keys(before.passagesByChannel))before.passagesByChannel[channel].verses.push(project.items[id].passagesByChannel[channel].verses[0])
    assert.equal(scripturePages(before).length,2)
  })
  assert.equal(preparePlannerPresentation(project,{paginateItemIds:new Set()}).changed,false)
  // A new size moves verses between slides, over the chapters too, and back again.
  const chosen=pages.at(-1), first=words(project,[chosen])[0]
  const larger=reflowScripture(project,chosen,110), after=larger.project.items[group.id].childIds.slice(1,-1)
  assert.deepEqual(words(larger.project,after),everyVerse)
  assert.ok(after.length>pages.length)
  assert.ok(words(larger.project,[larger.selectedId]).includes(first))
  const size=project.items[pages[0]].textStyle?.bodySize || typography.textPreset('wotbc-reading').bodySize
  const back=reflowScripture(larger.project,larger.selectedId,size).project
  assert.deepEqual(back.items[group.id].childIds.slice(1,-1).map((id:string)=>words(back,[id])),pages.map((id:string)=>words(project,[id])))
})

test('words marked on a slide stay marked on the same words when a size change moves them past a chapter',()=>{
  const {project}=add(service(),'rom 11:33-12:2')
  const group=project.items[project.rootItemIds[0]], id=group.childIds[1], passage=project.items[id].passagesByChannel.english
  const flow=formatting.scriptureFlowText(passage.verses), start=flow.indexOf('LSB 12:1')
  passage.spans=[{start,end:start+8,weight:'700'}]; delete passage.contentSha256
  const next=reflowScripture(core.normalizeServiceProject(project),id,150).project
  const marked=next.items[group.id].childIds.slice(1,-1).flatMap((page:string)=>{const value=next.items[page].passagesByChannel.english
    return (value.spans||[]).map((span:any)=>formatting.scriptureFlowText(value.verses).slice(span.start,span.end))})
  assert.ok(next.items[group.id].childIds.length>3)
  assert.deepEqual(marked,['LSB 12:1'])
})

test('inside a sermon it is one passage after the chosen slide, with no title or blank',()=>{
  const {project,selectId}=add(service(),'rom 11:33-12:2',{sermonPassage:true})
  assert.deepEqual(project.rootItemIds,[selectId])
  assert.equal(project.items[selectId].presetId,'wotbc-sermon-scripture')
  assert.deepEqual(verses(project),['Romans 11:33-12:2|33,34,35,36,1,2'])
  // Too long for one slide: its pages are still one passage, also after one of them is deleted.
  const long=add(service(),'rom 11:1-13:3',{sermonPassage:true},14).project, pages=long.items[long.rootItemIds[0]]
  assert.deepEqual(words(long,pages.childIds),everyVerse)
  assert.equal(isScripturePageGroup(long,pages),true)
  const over=pages.childIds.findIndex((id:string)=>long.items[id].range.end.chapter===12)
  pages.childIds.splice(over,1)
  assert.equal(isScripturePageGroup(long,pages),true)
  // Two passages someone put under one divider are not one passage.
  assert.equal(isScripturePageGroup({items:{a:{kind:'bible',range:{bookId:'Rom',start:{chapter:11,verse:33},end:{chapter:11,verse:34}}},b:{kind:'bible',range:{bookId:'Rom',start:{chapter:12,verse:1},end:{chapter:12,verse:2}}}}},
    {kind:'group',groupKind:'section',title:'Readings',childIds:['a','b']}),false)
})

test('another translation is looked up for each chapter, and no verse takes the other chapter\u2019s words',()=>{
  const {project,selectId}=add(service(),'rom 11:1-12:2')
  const scope=scriptureTranslationScope(project,selectId)!, lookups=scriptureTranslationRequests(project,scope,'ESV')
  assert.deepEqual(lookups.map(lookup=>[lookup.bookId,lookup.chapter,lookup.startVerse,lookup.endVerse]),[['Rom',11,1,36],['Rom',12,1,2]])
  const passages=Object.fromEntries(lookups.map(lookup=>[lookup.chapter,{translationId:'ESV',reference:'',attribution:'ESV credit',
    verses:lookup.verseNumbers.map(number=>({number,text:`new ${lookup.chapter}:${number}`}))}]))
  const next=replaceScriptureTranslation(project,scope,{channel:'english',translationId:'ESV',translationName:'English Standard Version',passages,sourceUrl:'https://esv.example'})
  assert.deepEqual(words(next,scope.itemIds,'english'),[...everyVerse.slice(0,36),'12:1','12:2'])
  assert.deepEqual(verses(next),verses(project))
  assert.equal(next.items[selectId].textByChannel.english,'Romans 11:1-12:2\nEnglish Standard Version')
  assert.equal(next.items[next.rootItemIds[0]].title,'Romans 11:1-12:2 · ESV / SYNO-W')
  assert.throws(()=>replaceScriptureTranslation(project,scope,{channel:'english',translationId:'ESV',translationName:'ESV',passages:{11:passages[11]},sourceUrl:''}),/Nothing was changed/)
})
