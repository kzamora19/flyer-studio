import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync} from 'node:fs';
import {extname,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../site');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png',
 '.webmanifest':'application/manifest+json'};
const server=createServer((req,res)=>{
 const raw=(req.url||'/').split('?')[0];
 const dest=resolve(root,'.'+(raw==='/'?'/index.html':decodeURIComponent(raw)));
 if(!dest.startsWith(root+'/')||!existsSync(dest)){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':types[extname(dest)]||'application/octet-stream',
   'Cache-Control':'no-store'});
 res.end(readFileSync(dest));
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
let browser;
try{
 browser=await chromium.launch({headless:true,args:['--disable-web-security']});
 const page=await browser.newPage({viewport:{width:1250,height:900}});
 const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'load'});
 await page.locator('#sharedAssetLauncher').waitFor({timeout:20000});
 await page.locator('.flyer-tab-shell').waitFor();
 assert.equal(await page.locator('.flyer-tab-shell').count(),1);
 const buttons=await page.locator('.flyer-tab-shell>.toolbar>button').allTextContents();
 for(const label of ['Front','Back','Arrange rows','Arrange sections',
  '+ Add Section','+ Add Header','Manage sections',
  '✦ Studio+ Tools','○ Connect PTG','☁ Cloud','+ ADD Assets']){
  assert.ok(buttons.some(text=>text.trim()===label),'Missing tab '+label);
 }
 assert.equal(await page.locator('.flyer-tab-shell #png, .flyer-tab-shell #pdf').count(),0,
   'Export/download buttons must not be duplicated in top tabs');
 await page.locator('#studioNav [data-nav="review"]').click();
 assert.equal(await page.locator('#panel-review #png:visible').count(),1);
 assert.equal(await page.locator('#panel-review #printPdf:visible').count(),1);
 await page.locator('#studioNav [data-nav="cards"]').click();
 const tabBar=await page.locator('.flyer-tab-shell>.toolbar').evaluate(el=>({
   scrollWidth:el.scrollWidth,clientWidth:el.clientWidth,wrap:getComputedStyle(el).flexWrap
 }));
 assert.equal(tabBar.wrap,'nowrap');
 assert.ok(tabBar.scrollWidth>tabBar.clientWidth,'Tabs should overflow horizontally at desktop size');
 // Desktop has its own independently scrolling preview; tabs stay pinned at its top.
 const desktopPin=await page.evaluate(()=>{
   const stage=document.querySelector('.stage'),tabs=document.querySelector('.flyer-tab-shell');
   const max=stage.scrollHeight-stage.clientHeight;
   stage.scrollTop=Math.min(350,max);
   return {max,scrolled:stage.scrollTop,stageTop:stage.getBoundingClientRect().top,
     tabTop:tabs.getBoundingClientRect().top,position:getComputedStyle(tabs).position};
 });
 assert.ok(desktopPin.max>100&&desktopPin.scrolled>100,
   'Desktop flyer preview must be independently scrollable: '+JSON.stringify(desktopPin));
 assert.equal(desktopPin.position,'sticky','Preview tabs use sticky layout');
 assert.ok(desktopPin.tabTop>=desktopPin.stageTop-2 && desktopPin.tabTop<=desktopPin.stageTop+23,
   'Tabs stay pinned near top of desktop preview while scrolling: '+JSON.stringify(desktopPin));
 await page.evaluate(()=>document.querySelector('.stage').scrollTop=0);
 await page.locator('.flyer-tab-scroll[aria-label="Scroll tabs right"]').click();
 await page.waitForFunction(()=>document.querySelector('.flyer-tab-shell>.toolbar').scrollLeft>35);
 await page.locator('#back').click();
 assert.equal(await page.locator('#back').getAttribute('aria-pressed'),'true');
 await page.locator('#front').click();
 assert.equal(await page.locator('#front').getAttribute('aria-pressed'),'true');
 // Exercise new arrange mode in actual Chromium with a disposable project.
 const arrangementBaseline=await page.evaluate(async()=>{
  const snapshot=structuredClone(state);
  const png=document.createElement('canvas');png.width=80;png.height=80;
  const ctx=png.getContext('2d');ctx.fillStyle='#f000ef';ctx.fillRect(0,0,80,80);
  const freebie=png.toDataURL('image/png');
  const base={brand:'Test',model:'TEST-2026',regular:'',badge:'',items:'',freebieText:'',freebiePhoto:'',photo:''};
  const a={...base,sku:'CARD-A',name:'Test A',section:'front',slot:0,promo:'1000',freebieText:'TEST FREEBIE',freebiePhoto:freebie};
  const b={...base,sku:'CARD-B',name:'Test B',section:'front',slot:1,promo:'2000'};
  state.offers=[a,b];state.status='Draft';side='front';slotTarget.section='front';slotTarget.slot='1';
  setup();showTarget();
  return {snapshot,freebie};
 });
 await page.locator('#arrangeCards').click();
 assert.equal(await page.locator('#arrangeCards').getAttribute('aria-pressed'),'true');
 const frontButtons=page.locator('#slotFields .numberGrid button[title^="Front grid · Card "]');
 await frontButtons.nth(0).click();await frontButtons.nth(1).click();
 assert.equal(await page.evaluate(()=>placement(state.offers,'front').slots[1]?.sku),'CARD-A');
 assert.equal(await page.evaluate(()=>placement(state.offers,'front').slots[1]?.freebiePhoto),arrangementBaseline.freebie);
 await page.locator('#undoCards').click();
 assert.equal(await page.evaluate(()=>placement(state.offers,'front').slots[0]?.sku),'CARD-A');
 await page.locator('#redoCards').click();
 assert.equal(await page.evaluate(()=>placement(state.offers,'front').slots[1]?.sku),'CARD-A');
 await frontButtons.nth(1).click();await page.locator('#back').click();
 const backButtons=page.locator('#slotFields .numberGrid button[title^="Back grid · Card "]');
 await backButtons.nth(0).click();
 assert.equal(await page.evaluate(()=>placement(state.offers,'back').slots[0]?.sku),'CARD-A');
 assert.equal(await page.evaluate(()=>placement(state.offers,'back').slots[0]?.freebiePhoto),arrangementBaseline.freebie);
 const painted=await page.evaluate(async()=>{
  const snapshot=structuredClone(state);snapshot.status='Approved';
  const result=await render(snapshot,'back',1600);
  const {canvas,layout,dimensions:d}=result;
  const cardBox=layout.cards.find(c=>c.key==='back'&&c.index===0);
  const unit=canvas.width/d.pageWidth,scale=unit*d.width/800;
  const x=Math.floor(d.bleed*unit+cardBox.x*scale),y=Math.floor(d.bleed*unit+cardBox.y*scale);
  const w=Math.max(1,Math.floor(cardBox.width*scale)),h=Math.max(1,Math.floor(cardBox.height*scale));
  const bytes=canvas.getContext('2d').getImageData(x,y,w,h).data;
  let matching=0,left=0;
  for(let i=0;i<bytes.length;i+=4)if(bytes[i]>210&&bytes[i+1]<50&&bytes[i+2]>210){matching++;if((i/4)%w<w*.5)left++;}
  return {matching,left};
 });
 assert.ok(painted.matching>20,'Actual export renderer must paint the uploaded freebie in the moved card');
 assert.equal(painted.left,0,'Freebie pixels must remain on the right side');
 const geometry=await page.evaluate(()=>{
  const main=document.createElement('canvas');main.width=80;main.height=60;
  main.getContext('2d').fillRect(0,0,80,60);
  const free=document.createElement('canvas');free.width=60;free.height=30;
  const fc=free.getContext('2d');fc.fillStyle='#f000ef';fc.fillRect(0,0,60,30);
  const asset={image:main,frame:{x:0,y:0,width:80,height:60}},bonus={image:free,frame:{x:0,y:0,width:60,height:30}};
  const offer={sku:'TEST-GEOMETRY',name:'SHARP AIRCON SPLIT TYPE',model:'AH-X10BEF',brand:'SHARP',promo:'39598',regular:'',items:'',badge:'',freebieText:''};
  function capture(type,w,h,withFreebie,appearance){
   const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
   const ctx=canvas.getContext('2d'),images=[],texts=[];
   const draw=ctx.drawImage.bind(ctx),fill=ctx.fillText.bind(ctx);
   ctx.drawImage=(image,...args)=>{images.push({kind:image===main?'main':'freebie',args});draw(image,...args);};
   ctx.fillText=(value,...args)=>{texts.push({value,x:args[0],y:args[1],font:ctx.font});fill(value,...args);};
   card(ctx,{...offer,freebieAppearance:appearance},asset,0,0,w,h,type,null,withFreebie?bonus:null);
   const pixels=ctx.getImageData(0,0,w,h).data;let left=0,freeCount=0;
   for(let i=0;i<pixels.length;i+=4)if(pixels[i]>210&&pixels[i+1]<50&&pixels[i+2]>210){freeCount++;if((i/4)%w<w*.5)left++;}
   return {photo:images.find(i=>i.kind==='main'),price:texts.find(t=>t.value.includes('39,598')),freebie:images.find(i=>i.kind==='freebie'),left,freeCount};
  }
  return [['front',200,100],['back',170,145],['tech',220,175],['bundles',200,210]].map(([type,w,h])=>({type,before:capture(type,w,h,false),after:capture(type,w,h,true),adjusted:capture(type,w,h,true,{size:65,x:100,y:0,scale:120,fit:'fill',aspect:true,font:12})}));
 });
 for(const g of geometry){
  assert.deepEqual(g.after.photo,g.before.photo,'Main photo geometry changed: '+g.type);
  assert.deepEqual(g.after.price,g.before.price,'Price moved or resized: '+g.type);
  assert.ok(g.after.freeCount>0&&g.after.left===0,'Freebie must render on right: '+g.type);
  assert.notDeepEqual(g.adjusted.freebie,g.after.freebie,'Freebie appearance controls should change artwork: '+g.type);
 }

 // Actual canvas geometry for wide 2/3-column product cards.
 const adaptive=await page.evaluate(()=>{
  const main=document.createElement('canvas');main.width=80;main.height=60;
  const bonus=document.createElement('canvas');bonus.width=100;bonus.height=40;
  const base={sku:'WIDE',name:'SHARP SPLIT TYPE AIRCON',model:'AH-X15BEF',brand:'SHARP',promo:'39598',regular:'',items:'',badge:''};
  const asset={image:main,frame:{x:0,y:0,width:80,height:60}},gift={image:bonus,frame:{x:0,y:0,width:100,height:40}};
  function capture(w,h,text,appearance,withGift=true){
    const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),images=[],words=[];
    const draw=ctx.drawImage.bind(ctx),fill=ctx.fillText.bind(ctx);
    ctx.drawImage=(image,...args)=>{images.push({kind:image===main?'main':'freebie',args});draw(image,...args);};
    ctx.fillText=(value,x,y,...args)=>{words.push({value,x,y,font:ctx.font});fill(value,x,y,...args);};
    const area=card(ctx,{...base,freebieText:text,freebieAppearance:appearance},asset,0,0,w,h,'front',null,withGift?gift:null);
    return {area,main:images.find(v=>v.kind==='main'),gift:images.find(v=>v.kind==='freebie'),price:words.find(v=>v.value.includes('39,598')),description:words.filter(v=>v.value.includes('BONUS'))};
  }
  return [250,380].map(w=>({w,plain:capture(w,110,'',{},false),photo:capture(w,110,'',{}),auto:capture(w,110,'BONUS ITEM',{}),stack:capture(w,110,'BONUS ITEM',{layout:'stack'}),smaller:capture(w,110,'BONUS ITEM',{areaHeight:50}),right:capture(w,110,'BONUS ITEM',{layout:'side',textAlign:'right',textY:100})}));
 });
 for(const v of adaptive){
  assert.deepEqual(v.photo.main,v.plain.main,'Wide card product photo preserved');
  assert.deepEqual(v.auto.price,v.plain.price,'Wide card price preserved');
  assert.ok(v.photo.area.wide&&v.photo.area.h>27.5,'Wider card must use more than the old 25% strip');
  assert.ok(v.photo.area.x>=v.w*.5&&v.photo.area.y+v.photo.area.h<=110,'Freebie remains lower-right and inside card');
  assert.ok(v.auto.description.length&&v.auto.gift,'Both freebie photo and description render');
  assert.ok(v.smaller.area.h<v.auto.area.h,'Adjustable area height changes reserved space');
  assert.notDeepEqual(v.auto.gift,v.stack.gift,'Side-by-side and stacked artwork render differently');
  assert.notDeepEqual(v.auto.description,v.right.description,'Description position independently changes');
 }
 console.log('PASS wide 2/3-column adaptive freebies, independent description placement and unchanged main photo/price');
 await page.evaluate(()=>{const offer=placement(state.offers,'back').slots[0];offer.freebieAppearance={size:65,scale:120,x:80,y:20,fit:'fill',aspect:true,font:12};});
 const restored=await page.evaluate(()=>{const saved=validatedBackup(JSON.parse(JSON.stringify(state)));return saved.offers.find(o=>o.sku==='CARD-A').freebieAppearance;});
 assert.deepEqual(restored,{size:65,scale:120,x:80,y:20,fit:'fill',aspect:true,font:12,areaHeight:100,layout:'auto',textAlign:'left',textY:50});
 await page.locator('#arrangeCards').click();
 await page.evaluate(snapshot=>{state=snapshot;side='front';slotTarget.section='front';slotTarget.slot='1';setup();showTarget();},arrangementBaseline.snapshot);
 await page.locator('#front').click();
 console.log('PASS: live browser card swaps, undo/redo, cross-page transfer and actual freebie canvas pixels');
 // Regression: changing section layout must not put the selection toolbar inside the tab strip.
 await page.locator('#arrangeSections').click();
 await page.locator('#selectedSectionControls:visible').waitFor();
 await page.evaluate(()=>document.querySelector('.stage').scrollTop=0);
 assert.equal(await page.locator('.flyer-tab-shell #selectedSectionControls').count(),0,
   'Section actions must not become a child of the horizontal tab bar');
 assert.equal(await page.locator('.stage > #selectedSectionControls').count(),1,
   'Section actions occupy their own row underneath the tabs');
 const placement=await page.evaluate(()=>{
   const bar=document.querySelector('.flyer-tab-shell').getBoundingClientRect();
   const panel=document.querySelector('#selectedSectionControls').getBoundingClientRect();
   const help=document.querySelector('#arrangeHelp').getBoundingClientRect();
   return {tabHeight:bar.height,tabBottom:bar.bottom,panelTop:panel.top,panelBottom:panel.bottom,helpTop:help.top};
 });
 assert.ok(placement.tabHeight<65,
   'Toolbar must remain compact even when section arrangement is active: '+JSON.stringify(placement));
 assert.ok(placement.panelTop>=placement.tabBottom,
   'Selection actions appear below the tab strip: '+JSON.stringify(placement));
 assert.ok(placement.helpTop>=placement.panelBottom,
   'Arrangement guidance appears below selection actions: '+JSON.stringify(placement));
 await page.locator('#arrangeSections').click();
 assert.equal(await page.locator('#selectedSectionControls').isVisible(),false);
 assert.equal(await page.locator('#studioNav [data-sub="front"], #studioNav [data-sub="back"]').count(),0);
 const navLabels=await page.locator('#studioNav>[data-nav]').allTextContents();
 assert.deepEqual(navLabels.map(x=>x.trim()),[
   'Campaign & Branding','Edit Flyer Cards','Bulk Import','Review & Approval','Project Backup']);
 // The original controls are still wired, but the main menu stays visible as icons.
 await page.locator('#studioChatHeader').waitFor();
 assert.equal(await page.locator('#editorMenuToggle').getAttribute('aria-expanded'),'false');
 assert.equal(await page.locator('#studioNav').isVisible(),true,'Compact rail keeps icons visible');
 assert.equal(await page.locator('#studioChatTitle').textContent(),'Edit Flyer Cards');
 const compactWidth=await page.locator('#sidebarFixed').evaluate(el=>el.getBoundingClientRect().width);
 const sidebarSizes=await page.locator('main > aside').evaluate(el=>({
   total:el.getBoundingClientRect().width,
   second:document.querySelector('#sidebarContent').getBoundingClientRect().width,
   preview:document.querySelector('.stage').getBoundingClientRect().width
 }));
 assert.ok(sidebarSizes.total<=305 && sidebarSizes.second<=245,
   'Compact 2nd sidebar must not crowd the flyer: '+JSON.stringify(sidebarSizes));
 assert.ok(sidebarSizes.preview>=650,
   'Flyer canvas retains ample desktop width: '+JSON.stringify(sidebarSizes));
 await page.locator('#editorMenuToggle').click();
 assert.equal(await page.locator('#editorMenuToggle').getAttribute('aria-expanded'),'true');
 const expandedWidth=await page.locator('#sidebarFixed').evaluate(el=>el.getBoundingClientRect().width);
 assert.ok(expandedWidth>compactWidth+70,'Rail can expand to show menu names');
 await page.locator('#editorMenuToggle').click();
 assert.equal(await page.locator('#editorMenuToggle').getAttribute('aria-expanded'),'false');
 assert.equal(await page.locator('#studioNav').isVisible(),true);
 await page.locator('#studioNav [data-nav="bulk"]').click();
 assert.equal(await page.locator('#studioChatTitle').textContent(),'Bulk Import');
 assert.equal(await page.locator('#studioSubnav .navChildren[data-submenu="bulk"] button').count(),2);
 await page.locator('#studioNav [data-nav="cards"]').click();
 assert.equal(await page.locator('#studioNav #layoutSettings').count(),1,'Settings belongs in menu');
 // Every editor dialog should open centered, without blocking pointer input behind it.
 async function checkEditorCentered(wrapper,content,label){
  const result=await page.locator(content).evaluate(el=>{
   const rect=el.getBoundingClientRect(),wrapper=el.parentElement;
   return {
    centerX:rect.left+rect.width/2,centerY:rect.top+rect.height/2,
    viewportX:innerWidth/2,viewportY:innerHeight/2,
    outerPointer:getComputedStyle(wrapper).pointerEvents,
    innerPointer:getComputedStyle(el).pointerEvents
   };
  });
  assert.ok(Math.abs(result.centerX-result.viewportX)<=3
      &&Math.abs(result.centerY-result.viewportY)<=3,
      label+' should open centered in the viewport: '+JSON.stringify(result));
  assert.equal(result.outerPointer,'none',label+' must leave the underlying flyer interactive');
  assert.equal(result.innerPointer,'auto',label+' contents must remain interactive');
 }
 const editorCases=[
  ['#layoutSettings','#settingsDialog','#settingsDialog .uiModalBox','#settingsClose','Appearance settings'],
  ['#slotFields .numberGrid button:first-child','#editCardDialog','#editCardDialog .uiModalBox','#cardDialogClose','Product card editor'],
  ['#manageSectionsQuick','#sectionDialog','#sectionDialog .uiModalBox','#closeSectionDialog','Section manager'],
  ['#addHeaderQuick','#headerDialog','#headerDialog .uiModalBox','#closeHeaderDialog','Header editor']
 ];
 for(const [trigger,wrapper,content,close,label] of editorCases){
  await page.locator(trigger).first().click();
  await page.locator(wrapper+':visible').waitFor();
  await checkEditorCentered(wrapper,content,label);
  await page.locator(close).click();
 }
 await page.locator('#powerLauncher').click();
 assert.equal(await page.locator('#powerModal').isVisible(),true);
 assert.equal(await page.locator('#powerModal .powerDialog').getAttribute('aria-modal'),'false');
 const powerPointers=await page.locator('#powerModal').evaluate(el=>({
   outer:getComputedStyle(el).pointerEvents,
   inner:getComputedStyle(el.querySelector('.powerDialog')).pointerEvents
 }));
 assert.deepEqual(powerPointers,{outer:'none',inner:'auto'});
 await checkEditorCentered('#powerModal','#powerModal .powerDialog','Studio+ Tools');
 await page.locator('#powerModal [data-power-tab="quality"]').click();
 await page.locator('#powerRunAudit').click();
 await page.locator('#powerAuditList').locator('p, .powerItem').first().waitFor();
 assert.ok(await page.locator('#powerAuditList').textContent());

 // Toolbar remains usable behind the nonblocking Studio+ panel.
 await page.locator('#back').click();
 assert.equal(await page.locator('#back').getAttribute('aria-pressed'),'true');
 await page.locator('#powerClose').click();
 await page.locator('#front').click();

 await page.locator('#sharedAssetLauncher').click();
 assert.equal(await page.locator('#sharedAssetModal').isVisible(),true);
 assert.equal(await page.locator('#sharedAssetDialog').getAttribute('aria-modal'),'false');
 const assetPointers=await page.locator('#sharedAssetModal').evaluate(el=>({
   outer:getComputedStyle(el).pointerEvents,
   inner:getComputedStyle(el.querySelector('#sharedAssetDialog')).pointerEvents
 }));
 assert.deepEqual(assetPointers,{outer:'none',inner:'auto'});
 const desktopPopup=await page.locator('#sharedAssetDialog').evaluate(el=>{
   const r=el.getBoundingClientRect();
   return {x:r.left+r.width/2,y:r.top+r.height/2,viewportX:innerWidth/2,viewportY:innerHeight/2};
 });
 assert.ok(Math.abs(desktopPopup.x-desktopPopup.viewportX)<=3
   &&Math.abs(desktopPopup.y-desktopPopup.viewportY)<=3,
   'Shared Asset Library should initially open centered on desktop: '+JSON.stringify(desktopPopup));
 await page.locator('#sharedAssetClose').click();
 await page.setViewportSize({width:600,height:800});
 await page.locator('#sharedAssetLauncher').click();
 const mobilePopup=await page.locator('#sharedAssetDialog').evaluate(el=>{
   const r=el.getBoundingClientRect();
   return {x:r.left+r.width/2,y:r.top+r.height/2,viewportX:innerWidth/2,viewportY:innerHeight/2};
 });
 assert.ok(Math.abs(mobilePopup.x-mobilePopup.viewportX)<=3
   &&Math.abs(mobilePopup.y-mobilePopup.viewportY)<=3,
   'Shared Asset Library should initially open centered on mobile: '+JSON.stringify(mobilePopup));
 await page.locator('#sharedAssetClose').click();
 await page.setViewportSize({width:600,height:800});
 // Mobile panels must be centered as well, not pinned to the bottom/right.
 for(const [trigger,wrapper,content,close,label] of [
  editorCases[0],editorCases[1],editorCases[2],editorCases[3],
  ['#powerLauncher','#powerModal','#powerModal .powerDialog','#powerClose','Studio+ Tools']
 ]){
  await page.locator(trigger).first().click();
  await page.locator(wrapper+':visible').waitFor();
  await checkEditorCentered(wrapper,content,label+' on mobile');
  await page.locator(close).click();
 }
 const mobile=await page.locator('.flyer-tab-shell>.toolbar').evaluate(el=>({
   wrap:getComputedStyle(el).flexWrap,
   scrollWidth:el.scrollWidth,clientWidth:el.clientWidth
 }));
 assert.equal(mobile.wrap,'nowrap');
 assert.ok(mobile.scrollWidth>mobile.clientWidth,'Mobile tabs remain horizontally scrollable');
 // Mobile scrolls the page, not the preview pane. Pin beneath the 60px app header.
 const mobilePin=await page.evaluate(()=>{
   const stage=document.querySelector('.stage'),tabs=document.querySelector('.flyer-tab-shell');
   const stageY=stage.getBoundingClientRect().top+scrollY;
   scrollTo(0,stageY+160);
   return {scrollY,stageY,top:tabs.getBoundingClientRect().top,
     position:getComputedStyle(tabs).position};
 });
 assert.ok(mobilePin.scrollY>100,'Mobile page should scroll: '+JSON.stringify(mobilePin));
 assert.equal(mobilePin.position,'sticky','Mobile tab bar remains sticky');
 assert.ok(Math.abs(mobilePin.top-60)<=4,
   'Tabs pin below 60px app header on mobile: '+JSON.stringify(mobilePin));

 // Acceptance of scoped validation and the actual canvas appearance pipeline.
 const scoped=await page.evaluate(async()=>{
  const project=blank(),c=project.campaign;
  c.title='Synthetic scope test';c.dates='December 10–13, 2026';c.useSevenDayBackArtwork=false;
  c.sectionLayout=sanitizeSectionLayout(defaultSectionLayout());
  c.sectionLayout.tech.enabled=false;c.sectionLayout.front.height=500;
  const photo=document.createElement('canvas');photo.width=64;photo.height=64;
  photo.getContext('2d').fillStyle='#f000ef';photo.getContext('2d').fillRect(4,4,56,56);
  const data=photo.toDataURL('image/png');
  const base={section:'front',brand:'TEST',name:'Test appliance',model:'T1',promo:'1999',regular:'',items:'',badge:'',photo:data};
  project.offers=Array.from({length:18},(_,slot)=>({...base,sku:'TEST-'+slot,slot}));
  project.offers.push({...base,section:'tech',sku:'DEMO-TECH-HIDDEN',photo:'',demo:true,slot:0});
  project.offers.push({...base,section:'back',sku:'DEMO-BACK-UNUSED',photo:'',demo:true,slot:0});
  project.reviewScope='front';
  const before=JSON.stringify(project.offers);
  const valid=await fullReviewSnapshot(project);
  const front=await render(project,'front',800,undefined,'authorized-final');
  c.sectionLayout.tech.enabled=true;
  const restored=collectReviewIssues(project).map(i=>i.message);
  c.sectionLayout.tech.enabled=false;project.reviewScope='both';
  const both=collectReviewIssues(project).map(i=>i.message);
  project.reviewScope='front';
  const design={...defaultFooter('0919-081-7993 / 0919-079-5426'),height:42,left:'Synthetic terms',right:'Synthetic contacts'};
  c.footerDesign.front=design;c.footerDesign.back={...defaultFooter(),mode:'none'};
  c.sectionLayout.front.backgroundMode='solid';c.sectionLayout.front.backgroundColor='#123456';c.sectionLayout.front.cardOpacity=0;
  const appearance=validatedBackup(JSON.parse(JSON.stringify(project)));
  const canvas=document.createElement('canvas');canvas.width=800;canvas.height=100;
  const ctx=canvas.getContext('2d'),textDraws=[],fillText=ctx.fillText.bind(ctx);
  ctx.fillText=(text,x,y,...rest)=>{textDraws.push({text,x,y,align:ctx.textAlign});fillText(text,x,y,...rest);};
  await drawFooter(ctx,design,100,0);
  const colors=document.createElement('canvas');colors.width=200;colors.height=150;
  const cc=colors.getContext('2d');
  const zone={...c.sectionLayout.front,panelColor:'#ffffff'};
  paintSectionBackground(cc,zone,{x:0,y:0,width:200,height:150},null);
  const asset=await loadProductPhoto(data);
  card(cc,{...base,sku:'TRANSPARENT'},asset,20,20,160,100,'front',zone,null);
  // Sample inside the card but outside its photo, copy, price and border.
  // A missing-photo placeholder intentionally has its own opaque fill.
  const pixel=Array.from(cc.getImageData(23,65,1,1).data);
  return {blocking:valid.blocking,frontKeys:[...new Set(front.layout.cards.map(v=>v.key))],restored,both,unchanged:before===JSON.stringify(project.offers),footer:appearance.campaign.footerDesign,zone:appearance.campaign.sectionLayout.front,textDraws,pixel};
 });
 assert.deepEqual(scoped.blocking,[],'18 valid front products with hidden TechZone and unused back must validate');
 assert.deepEqual(scoped.frontKeys,['front'],'Hidden sections are not rendered');
 assert.ok(scoped.restored.some(s=>s.includes('DEMO-TECH-HIDDEN')),'Restoring hidden section reactivates validation');
 assert.ok(scoped.both.some(s=>s.includes('DEMO-BACK-UNUSED')),'Both-side validation includes unused back demo after selection');
 assert.equal(scoped.unchanged,true,'Rendering and validation preserve all offers');
 assert.equal(scoped.footer.front.height,42);assert.equal(scoped.footer.front.right,'Synthetic contacts');
 assert.equal(scoped.footer.back.mode,'none');assert.equal(scoped.zone.backgroundColor,'#123456');assert.equal(scoped.zone.cardOpacity,0);
 const left=scoped.textDraws.find(t=>t.text==='Synthetic terms'),right=scoped.textDraws.find(t=>t.text==='Synthetic contacts');
 assert.ok(left&&right&&left.x<right.x&&left.y===right.y,'Footer text stays on one shared baseline');
 assert.deepEqual(scoped.pixel,[18,52,86,255],'Transparent product card reveals actual section background');
 console.log('PASS: scoped 18-product validation, hidden section rendering, restoration, footer settings persistence, single-row layout and transparent card pixels');
 // Verify actual left/right placement at every representative column count.
 const universal=await page.evaluate(()=>{
  const main=document.createElement('canvas');main.width=80;main.height=80;main.getContext('2d').fillStyle='#ff00ff';main.getContext('2d').fillRect(0,0,80,80);
  const gift=document.createElement('canvas');gift.width=40;gift.height=20;
  const a={image:main,frame:{x:0,y:0,width:80,height:80}},g={image:gift,frame:{x:0,y:0,width:40,height:20}};
  return [380,250,185,145].flatMap(w=>['front','tech','bundles'].map(type=>{
   const c=document.createElement('canvas');c.width=w;c.height=160;const ctx=c.getContext('2d'),images=[],words=[];
   const draw=ctx.drawImage.bind(ctx),fill=ctx.fillText.bind(ctx);
   ctx.drawImage=(img,...args)=>{images.push({main:img===main,args});draw(img,...args);};
   ctx.fillText=(text,x,y,...args)=>{words.push({text,x,y});fill(text,x,y,...args);};
   const area=card(ctx,{sku:'T',name:'PRODUCT DESCRIPTION',brand:'BRAND',model:'T1',promo:'1000',freebieText:'BONUS'},a,0,0,w,160,type,null,g);
   const photo=images.find(v=>v.main),desc=words.filter(v=>/PRODUCT|DESCRIPTION|T1/.test(v.text));
   return {w,type,photo:photo?.args,desc,area};
  }));
 });
 for(const c of universal){
  assert.ok(c.photo&&c.photo[4]+c.photo[6]<=c.w*.5+.5,'Main photo stays in left lane: '+JSON.stringify(c));
  assert.ok(c.desc.length&&c.desc.every(t=>t.x>=c.w*.5),'Product copy stays in right lane');
  assert.ok(c.area&&c.area.x>=c.w*.5&&c.area.y>=Math.max(...c.desc.map(t=>t.y)),'Freebie below description for every width');
 }
 assert.equal(await page.locator('#back').evaluate(el=>el.nextElementSibling.id),'arrangeCards');
 const watermarks=await page.evaluate(async()=>{
  const p=blank();p.campaign.title='WATERMARK TEST';p.campaign.dates='November 26, 2026';p.campaign.sectionLayout=defaultSectionLayout();p.campaign.sectionLayout.tech.enabled=false;
  p.campaign.sectionLayout.front.cols=2;p.campaign.sectionLayout.front.rows=1;p.campaign.sectionLayout.front.height=300;p.campaign.sectionLayout.front.cardOpacity=100;
  const img=document.createElement('canvas');img.width=80;img.height=113;const ic=img.getContext('2d');ic.fillStyle='#00ffff';ic.fillRect(0,0,80,113);
  const png=img.toDataURL();const photo=document.createElement('canvas');photo.width=80;photo.height=80;photo.getContext('2d').fillStyle='#ff00ff';photo.getContext('2d').fillRect(0,0,80,80);
  p.offers=[{sku:'WM-PRODUCT',name:'TEST PRODUCT',brand:'TEST',model:'T',promo:'1999',photo:photo.toDataURL(),section:'front',slot:0}];p.status='Approved';
  const before=await render(p,'front',800,null,'authorized-final');
  p.campaign.pageWatermarks={front:{type:'image',image:png,opacity:25,scale:100},back:{type:'none'}};
  const restored=validatedBackup(JSON.parse(JSON.stringify(p)));
  const after=await render(restored,'front',800,null,'authorized-final');
  const box=before.layout.cards.find(v=>v.key==='front'),x=Math.ceil(box.x+6),y=Math.ceil(box.y+6),w=Math.floor(box.width-12),h=Math.floor(box.height-12);
  const b=before.canvas.getContext('2d').getImageData(x,y,w,h).data,a=after.canvas.getContext('2d').getImageData(x,y,w,h).data;
  let colored=0,protectedPhoto=0;
  for(let i=0;i<a.length;i+=4){if(b[i]>245&&b[i+1]>245&&b[i+2]>245&&a[i]<225&&a[i+1]>245&&a[i+2]>245)colored++;if(b[i]>245&&b[i+1]<10&&b[i+2]>245&&a[i]===b[i]&&a[i+1]===b[i+1]&&a[i+2]===b[i+2])protectedPhoto++;}
  delete p.campaign.pageWatermarks;Object.assign(p.campaign.sectionLayout.front,{backgroundMode:'watermark',backgroundImage:png,backgroundOpacity:25,backgroundScale:100});
  const old=validatedBackup(JSON.parse(JSON.stringify(p)));const oldRendered=await render(old,'front',800,null,'authorized-final');
  const pix=oldRendered.canvas.getContext('2d').getImageData(x,y,w,h).data;let sectionVisible=0;
  for(let i=0;i<pix.length;i+=4)if(b[i]>245&&b[i+1]>245&&b[i+2]>245&&pix[i]<225&&pix[i+1]>245&&pix[i+2]>245)sectionVisible++;
  return {colored,protectedPhoto,sectionVisible,persisted:restored.campaign.pageWatermarks.front.image===png,back:restored.campaign.pageWatermarks.back.type,legacy:old.campaign.sectionLayout.front.watermark.type};
 });
 assert.ok(watermarks.colored>50&&watermarks.protectedPhoto>50,'Watermark visible on opaque card fills but not over photo: '+JSON.stringify(watermarks));
 assert.ok(watermarks.sectionVisible>50&&watermarks.legacy==='image','Legacy saved decorative section image becomes visible');
 assert.ok(watermarks.persisted&&watermarks.back==='none','Whole-page image retained and sides independent');
 console.log('PASS universal left/right card layout, Arrange cards order, page/legacy section watermark pixels and backup');
 // Actual clip pixels: split-hero TechZone beside artwork, category header strips,
 // body gutters and footer must stay untouched, even at extreme opacity/scale.
 const clipping=await page.evaluate(async()=>{
   const art=document.createElement('canvas');art.width=80;art.height=80;art.getContext('2d').fillStyle='#00ffff';art.getContext('2d').fillRect(0,0,80,80);
   const mark={type:'image',image:art.toDataURL(),opacity:100,scale:300};
   const layout={modern:true,headline:{x:16,y:85,width:480,height:330},sections:[
     {key:'tech',x:504,y:85,width:280,height:330,headerHeight:30},
     {key:'front',x:16,y:440,width:768,height:250,headerHeight:25},
     {key:'back',x:16,y:710,width:768,height:430,headerHeight:25}
   ]};
   const canvas=document.createElement('canvas');canvas.width=800;canvas.height=1132;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,800,1132);
   const areas=watermarkProductAreas(layout,1100);
   drawProductAreaWatermark(ctx,mark,areas,art);
   const sample=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
   const checks={brand:sample(400,30),artwork:sample(150,150),techHeading:sample(600,100),techBody:sample(650,200),frontHeading:sample(400,450),frontBody:sample(400,550),secondHeading:sample(400,720),secondBody:sample(400,900),footer:sample(400,1110)};
   const legacy=watermarkProductAreas({cards:[{key:'tech',x:510,y:120,width:120,height:100},{key:'tech',x:640,y:120,width:120,height:100},{key:'front',x:16,y:420,width:760,height:740}]},1100);
   return {checks,areas,legacy};
 });
 for(const key of ['brand','artwork','techHeading','frontHeading','secondHeading','footer'])assert.deepEqual(clipping.checks[key],[255,255,255,255],key+' is excluded even at maximum watermark size');
 for(const key of ['techBody','frontBody','secondBody'])assert.deepEqual(clipping.checks[key],[0,255,255,255],key+' retains decorative watermark');
 assert.equal(clipping.areas[2].y+clipping.areas[2].height,1100,'Modern watermark clips at footer');
 assert.equal(clipping.legacy[0].x,510,'Legacy split artwork remains outside TechZone product area');
 assert.equal(clipping.legacy[1].y+clipping.legacy[1].height,1100,'Legacy watermark clips at footer');
 console.log('PASS decorative watermark product-only clipping: brand, transparent artwork region, section headers and footer excluded in modern and legacy layouts');

 assert.deepEqual(pageErrors,[],'Page must not throw runtime JS errors');
 console.log('PASS: Chromium toolbar, scrolling arrows, Front/Back, no duplicates, menu Show/Hide, floating Studio+/Assets, mobile layout');
} finally {
 await browser?.close();
 await new Promise(done=>server.close(done));
}
