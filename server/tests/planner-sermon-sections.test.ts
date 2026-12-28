import test from 'node:test'
import assert from 'node:assert/strict'
import core from '../packages/service-core/index.js'
import { createTemplateDraft, insertionPoint } from '../src/components/plannerTemplates'
import { preparePlannerPresentation } from '../src/components/plannerPresentation'
import { groupSermonSections } from '../src/components/plannerSermonSections'
import { plannerSlides } from '../src/components/plannerSlides'
import { changePlannerSelection, plannerClickSelection } from '../src/components/plannerSelection'
import { addReadingTitle } from '../src/components/plannerPresentation'
import { appendBlankSlide } from '../src/components/plannerReadingGroups'

function fixture() {
  let p=core.createServiceProject({id:'sermons',title:'Sunday',serviceDate:'2026-09-23',preferredProfileId:'main-sanctuary',presetPack:{id:'main-sanctuary',version:1,sha256:null},
    channels:[{id:'english',label:'English',language:'en'},{id:'russian',label:'Russian',language:'ru'}]})
  p=createTemplateDraft(p,{id:'title',template:'title',selectedId:null})
  p=createTemplateDraft(p,{id:'point',template:'point',selectedId:'title'})
  p=core.addBibleItem(p,{id:'sermon-verse',title:'John 8:31',presetId:'wotbc-sermon-scripture',
    range:{bookId:'John',start:{chapter:8,verse:31},end:{chapter:8,verse:31}},
    passagesByChannel:{english:{translationId:'BSB',reference:'John 8:31',attribution:'Credit',verses:[{number:31,text:'Exact verse'}]}}})
  p=core.addProjectItem(p,{id:'blank',kind:'blank',title:'Blank',channelIds:p.channelIds,presetId:'blank-black'})
  return JSON.parse(JSON.stringify(p))
}
const numbered=(p:any)=>plannerSlides(p).filter(row=>row.cue)
const output=(p:any)=>numbered(p).map(row=>({id:row.itemId,channels:row.cue!.channels}))
function reading(p:any) {
  return core.addProjectItem(p,{...p.items['sermon-verse'],id:'regular-reading',presetId:'wotbc-reading'})
}

test('title is the sermon parent; points, sermon Scripture and blank belong until normal reading',()=>{
  let p=reading(fixture())
  p=createTemplateDraft(p,{id:'outside-quote',template:'quote',selectedId:'regular-reading'})
  const before=numbered(p).map(row=>row.itemId), fixed=preparePlannerPresentation(p).project
  assert.deepEqual(numbered(fixed).map(row=>row.itemId),before)
  const rows=plannerSlides(fixed), title=rows[0]
  assert.equal(title.sermonTitle,true)
  assert.equal(title.depth,0)
  assert.deepEqual(plannerClickSelection(rows,title),rows.slice(0,4).map(row=>row.id))
  assert.ok(rows.slice(1,4).every(row=>row.depth===1))
  assert.equal(rows[4].depth,0)
  assert.deepEqual(numbered(changePlannerSelection(fixed,plannerClickSelection(rows,title),'delete').project).map(row=>row.itemId),['regular-reading','outside-quote'])
  const only=changePlannerSelection(fixed,plannerClickSelection(rows,title,[],{ctrlKey:true}),'delete').project
  assert.deepEqual(numbered(only).map(row=>row.itemId),before.slice(1))
  assert.equal(preparePlannerPresentation(fixed).changed,false)
})

test('another title starts a second sermon; duplicate and move retain complete sections',()=>{
  let p=createTemplateDraft(fixture(),{id:'second-title',template:'title',selectedId:'blank'})
  p=createTemplateDraft(p,{id:'second-point',template:'point',selectedId:'second-title'})
  p=preparePlannerPresentation(p).project
  assert.equal(p.rootItemIds.length,2)
  const rows=plannerSlides(p), first=rows[0], second=rows[4]
  assert.equal(second.sermonTitle,true)
  const ids=plannerClickSelection(rows,first)
  assert.equal(ids.length,4)
  const duplicate=changePlannerSelection(p,ids,'duplicate').project
  assert.equal(numbered(duplicate).length,10)
  const moved=changePlannerSelection(p,ids,'move',3).project
  assert.deepEqual(numbered(moved).map(row=>row.itemId),['second-title','second-point','title','point','sermon-verse','blank'])
})

test('adding a regular reading or song exits a sermon, while a sermon slide stays inside',()=>{
  const p=preparePlannerPresentation(fixture()).project, owner=p.rootItemIds[0]
  assert.deepEqual(insertionPoint(p,'point'),{parentId:owner,index:2})
  assert.deepEqual(insertionPoint(p,'point',false,true),{parentId:null,index:1})
  assert.deepEqual(insertionPoint(p,'title',false,true),{parentId:null,index:1})
})

test('a reading moved inside a sermon ends it; following slides retain order outside',()=>{
  const p=JSON.parse(JSON.stringify(preparePlannerPresentation(reading(fixture())).project))
  const group=p.items[p.rootItemIds[0]]
  p.rootItemIds.pop()
  group.childIds.splice(2,0,'regular-reading')
  const before=numbered(p).map(row=>row.itemId)
  assert.equal(groupSermonSections(p),true)
  assert.deepEqual(numbered(p).map(row=>row.itemId),before)
  assert.deepEqual(group.childIds,['title','point'])
  assert.deepEqual(p.rootItemIds.slice(1),['regular-reading','sermon-verse','blank'])
  assert.equal(groupSermonSections(p),false)
})

test('song and its trailing blank end the sermon without capturing the next quote',()=>{
  const p=fixture()
  const resource=core.addSongResource(p,core.parseSongDocument('---\nid: example\ntitle: Example\nlanguage: en\n---\n\n^1\nOriginal test words',{fileName:'song.md'}))
  let next=core.addProjectItem(resource.project,{id:'song',kind:'song',title:'Example',primaryChannelId:'english',
    variants:{english:{mode:'content',resourceId:resource.resourceId},russian:{mode:'inherit',from:'english'}},arrangement:[{id:'first',sectionId:'verse-1'}]})
  next=createTemplateDraft(next,{id:'after-song',template:'quote',selectedId:'song'})
  const fixed=preparePlannerPresentation(next).project
  assert.deepEqual(fixed.rootItemIds,['title-sermon','song','after-song'])
})

test('a section divider after a sermon ends it, so the slides after it stay outside; one inside a sermon stays',()=>{
  const prepared=preparePlannerPresentation(fixture()).project, owner=prepared.rootItemIds[0]
  const divider={id:'group-announcements',kind:'group',groupKind:'section',title:'Announcements',operatorNotes:'',childIds:[]}
  let p=core.addProjectItem(prepared,divider,{index:1})
  p=JSON.parse(JSON.stringify(core.addProjectItem(p,{id:'later',kind:'blank',title:'Later',channelIds:p.channelIds,presetId:'blank-black'})))
  assert.equal(groupSermonSections(p),false)
  assert.deepEqual(p.rootItemIds,[owner,'group-announcements','later'])
  assert.deepEqual(p.items[owner].childIds,['title','point','sermon-verse','blank'])
  // Moved into the sermon by hand, it is part of the sermon.
  const inside=JSON.parse(JSON.stringify(prepared))
  inside.items['group-part']={...divider,id:'group-part',title:'Part two'}
  inside.items[owner].childIds.splice(2,0,'group-part')
  assert.equal(groupSermonSections(inside),false)
  assert.deepEqual(inside.items[owner].childIds,['title','point','group-part','sermon-verse','blank'])
})


/** A reading as the planner adds it (title, verses, blank), whose title slide was then deleted. */
function untitledReading() {
  let p=core.createServiceProject({id:'untitled',title:'Sunday',serviceDate:'2026-09-23',preferredProfileId:'main-sanctuary',presetPack:{id:'main-sanctuary',version:1,sha256:null},
    channels:[{id:'english',label:'English',language:'en'}]})
  p=core.addBibleItem(p,{id:'romans',title:'Romans 12:1-2 · LSB / SYNO-W',presetId:'wotbc-reading',range:{bookId:'Rom',start:{chapter:12,verse:1},end:{chapter:12,verse:2}},
    passagesByChannel:{english:{translationId:'LSB',reference:'Romans 12:1-2',attribution:'Credit',verses:[{number:1,text:'First'},{number:2,text:'Second'}]}}})
  p=appendBlankSlide(addReadingTitle(p,'romans',{english:'LSB'}),'romans-reading')
  return changePlannerSelection(preparePlannerPresentation(p).project,[plannerSlides(p)[0].id],'delete').project
}

test('a reading whose title slide was deleted is still a finished section: a sermon or a divider goes after it',()=>{
  const p=untitledReading()
  assert.deepEqual(p.rootItemIds,['romans-reading'])
  assert.deepEqual(p.items['romans-reading'].childIds,['romans','romans-reading-blank'])
  for(const selected of ['romans','romans-reading-blank'])for(const outsideSermon of [false,true])
    assert.deepEqual(insertionPoint(p,selected,false,outsideSermon),{parentId:null,index:1})
  let next=createTemplateDraft(p,{id:'title',template:'title',selectedId:'romans-reading-blank'})
  next=createTemplateDraft(next,{id:'point',template:'point',selectedId:'title'})
  next=preparePlannerPresentation(next).project
  assert.deepEqual(next.rootItemIds,['romans-reading','title-sermon'])
  assert.deepEqual(next.items['title-sermon'].childIds,['title','point'])
})

test('a service saved with its sermon and songs inside a reading opens with them after it, in the same order',()=>{
  const p=JSON.parse(JSON.stringify(untitledReading())), reading=p.items['romans-reading']
  const at={createdAt:p.createdAt,updatedAt:p.updatedAt,operatorNotes:''}
  const slide=(id:string,extra={})=>{p.items[id]={id,kind:'blank',title:id,channelIds:['english'],presetId:'blank-black',...at,...extra};return id}
  const group=(id:string,groupKind:string,childIds:string[])=>{p.items[id]={id,kind:'group',groupKind,title:id,childIds,...at};return id}
  slide('title',{kind:'sermon',sermonTemplate:'title',presetId:'wotbc-sermon-title',textByChannel:{english:''},titlesByChannel:{english:'Sermon'},channelIds:undefined}); delete p.items.title.channelIds
  reading.childIds.push(group('title-sermon','sermon',['title',slide('sermon-end')]),group('group-prayer','section',[slide('prayer')]),slide('closing'))
  const broken=JSON.parse(JSON.stringify(core.normalizeServiceProject(p))), before=output(broken)
  const fixed=preparePlannerPresentation(broken,{paginateItemIds:new Set()})
  assert.equal(fixed.changed,true)
  assert.deepEqual(output(fixed.project),before)
  assert.deepEqual(fixed.project.rootItemIds,['romans-reading','title-sermon','group-prayer','closing'])
  assert.deepEqual(fixed.project.items['romans-reading'].childIds,['romans','romans-reading-blank'])
  assert.equal(preparePlannerPresentation(fixed.project,{paginateItemIds:new Set()}).changed,false)
})

test('a song without its title slide still ends a sermon, and keeps what comes next out of its section',()=>{
  const p=preparePlannerPresentation(fixture()).project, owner=p.rootItemIds[0]
  const song={id:'song-1',kind:'song',title:'A song',showTitle:false}
  p.items['song-1']=song
  p.items['song-1-section']={id:'song-1-section',kind:'group',groupKind:'section',title:'A song',childIds:['song-1']}
  p.rootItemIds.push('song-1-section')
  assert.equal(groupSermonSections(p),false)
  assert.deepEqual(p.rootItemIds,[owner,'song-1-section'])
  assert.deepEqual(insertionPoint(p,'song-1'),{parentId:null,index:2})
  // Renamed in its settings, it is still that song's section.
  p.items['song-1'].title='A song (new words)'
  assert.deepEqual(insertionPoint(p,'song-1'),{parentId:null,index:2})
  // A divider made by hand is a place to add to, whatever is in it.
  p.items['group-1']={id:'group-1',kind:'group',groupKind:'section',title:'Worship',childIds:['song-2']}
  p.items['song-2']={...song,id:'song-2'}
  p.rootItemIds.push('group-1')
  assert.deepEqual(insertionPoint(p,'song-2'),{parentId:'group-1',index:1})
})
