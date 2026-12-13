import {chromium}from'playwright';
import {mkdir,writeFile}from'node:fs/promises';
import assert from'node:assert/strict';
const url=process.env.PARTICLE_URL||'http://127.0.0.1:4173/';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});const checks=[];const errors=[];const check=(name,value)=>{assert(value,name+(errors.length?' | '+[...new Set(errors)].join('; '):''));checks.push(name)};
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));await page.goto(url);await page.locator('.particle-type-canvas').waitFor();await page.evaluate(()=>document.fonts.ready);await mkdir('artifacts/particles',{recursive:true});
 const metrics=()=>page.locator('.hero-title-wrap h1').evaluate(h=>({...h.dataset}));
 check('Headline is composed of many actual pixel particles',Number((await metrics()).particleCount)>500);
 check('Accessible heading preserves the words',await page.getByRole('heading',{level:1}).getAttribute('aria-label').then(s=>s?.includes('Find')&&s.includes('matters')));
 check('Original plain ASCII butterfly has no square-cell toggle or grid',await page.evaluate(()=>!document.querySelector('#surface')&&!document.documentElement.dataset.surface));
 check('Typography is locked to Syne with no font switcher',await page.evaluate(()=>!document.querySelector('.type-lab, button[data-type]')&&getComputedStyle(document.querySelector('.hero-title-wrap h1')).fontFamily.includes('Syne')));
 await page.screenshot({path:'artifacts/particles/rest.png',animations:'disabled'});
 let maxDispersed=0,maxHidden=0,maxDispersing=0,maxAirflow=0,maxReappearing=0,minScaleObserved=1;
 for(let i=0;i<85;i++){
  await page.mouse.move(900+Math.sin(i*.25)*240,510+Math.cos(i*.21)*120);
  await page.waitForTimeout(35);
  const m=await metrics();
  maxDispersed=Math.max(Number(m.displacedParticles),maxDispersed);
  maxHidden=Math.max(Number(m.hiddenParticles||0),maxHidden);
  maxDispersing=Math.max(Number(m.dispersingParticles||0),maxDispersing);
  maxReappearing=Math.max(Number(m.reappearingParticles||0),maxReappearing);
  maxAirflow=Math.max(Number(m.airflowShiftedParticles||0),maxAirflow);
  minScaleObserved=Math.min(Number(m.minParticleScale??1),minScaleObserved);
 }
 check('Wing contact disperses, shrinks, and vanishes particles',maxDispersed>20&&maxDispersing>5&&maxHidden>10&&minScaleObserved<0.1);
 check('Wing airflow shifts and jitters nearby intact text particles',maxAirflow>10);
 check('Vanished particles smoothly reappear in place',maxReappearing>5);
 await page.screenshot({path:'artifacts/particles/wing-sweep.png',animations:'disabled'});
 const first=await page.locator('.particle-type-canvas').evaluate(c=>c.toDataURL());await page.waitForTimeout(250);
 check('Particles animate continuously as wings beat',await page.locator('.particle-type-canvas').evaluate(c=>c.toDataURL())!==first);
 await page.getByRole('button',{name:'Pause animation'}).click();const frozen=await page.locator('.particle-type-canvas').evaluate(c=>c.toDataURL());const asciiFrozen=await page.locator('#hero-art').evaluate(c=>c.toDataURL());await page.waitForTimeout(250);
 check('Pause freezes text particles and butterfly together',await page.locator('.particle-type-canvas').evaluate(c=>c.toDataURL())===frozen&&await page.locator('#hero-art').evaluate(c=>c.toDataURL())===asciiFrozen);
 await page.getByRole('button',{name:'Play animation'}).click();await page.waitForTimeout(300);
 check('Resume restores particle simulation',await page.locator('.particle-type-canvas').evaluate(c=>c.toDataURL())!==frozen);
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>document.fonts.ready);
 check('Mobile pixel text remains within layout',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:'artifacts/particles/mobile.png',animations:'disabled'});
 const reduced=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});await reduced.goto(url);await reduced.locator('.particle-type-canvas').waitFor();await reduced.evaluate(()=>document.fonts.ready);const reducedBefore=await reduced.locator('.particle-type-canvas').evaluate(c=>c.toDataURL());await reduced.waitForTimeout(250);
 check('Reduced motion renders stationary pixel lettering',await reduced.locator('.particle-type-canvas').evaluate(c=>c.toDataURL())===reducedBefore&&Number(await reduced.locator('h1').getAttribute('data-displaced-particles'))===0);
 if(url.startsWith('http://127.0.0.1:4173/')){
  const settlement=await page.evaluate(async()=>{
   const {createTypeField}=await import('/src/type-field.js');
   const host=document.createElement('section');host.className='immersive-hero';host.style.cssText='position:fixed;left:0;top:0;width:900px;height:420px;margin:0;z-index:50;background:#101b38';
   const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%';
   const title=document.createElement('h1');title.style.cssText='position:absolute;left:40px;top:80px;font:800 140px/1 Syne,sans-serif;width:800px;color:#f5f0e6';title.innerHTML='<span class="title-line"><span class="title-word">Order</span></span>';title.setAttribute('aria-label','Order');host.append(canvas,title);document.body.append(host);await document.fonts.ready;
   const field=createTypeField(title,{canvas,reducedMotion:false});field.refresh();
   let maximum=0,maxHid=0,maxDisp=0,maxAir=0,maxReapp=0,minSc=1;
   for(let i=0;i<14;i++){
    field.beginFrame(1/30,{width:900,height:420});
    field.addWingFlow(450,180,700,-380,1.5,200,1,1);
    field.endFrame();
    maximum=Math.max(maximum,Number(title.dataset.displacedParticles));
    maxHid=Math.max(maxHid,Number(title.dataset.hiddenParticles||0));
    maxDisp=Math.max(maxDisp,Number(title.dataset.dispersingParticles||0));
    maxAir=Math.max(maxAir,Number(title.dataset.airflowShiftedParticles||0));
    minSc=Math.min(minSc,Number(title.dataset.minParticleScale??1));
   }
   for(let i=0;i<150;i++){
    field.beginFrame(1/30,{width:900,height:420});
    field.endFrame();
    maxReapp=Math.max(maxReapp,Number(title.dataset.reappearingParticles||0));
   }
   const result={maximum,maxHid,maxDisp,maxAir,maxReapp,minSc,remaining:Number(title.dataset.displacedParticles),hidden:Number(title.dataset.hiddenParticles||0),energy:Number(title.dataset.motionEnergy),finalMinScale:Number(title.dataset.minParticleScale??1),count:Number(title.dataset.particleCount)};
   field.destroy();host.remove();return result;
  });
  check('Fixture verifies disperse -> shrink -> vanish and airflow jitter',settlement.maximum>20&&settlement.maxDisp>10&&settlement.maxHid>10&&settlement.maxAir>10&&settlement.minSc<0.1);
  check('Fixture verifies smooth reappearance at original positions',settlement.maxReapp>10&&settlement.remaining===0&&settlement.hidden===0&&settlement.energy===0&&settlement.finalMinScale===1);
 }
 check('No real-page runtime errors',errors.length===0);
 await writeFile('artifacts/particles/verification.json',JSON.stringify({command:'node tools/verify-particle-type.mjs',url,input:'Actual Flux headline pixel canvas in Chrome; disperse/shrink/vanish, airflow jitter, smooth reappear at home, pause/resume, mobile, reduced motion',checks,errors},null,2));
 console.log('PASS: actual particle typography user path verified.');
}finally{await browser.close()}
