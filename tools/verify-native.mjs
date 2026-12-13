import {chromium} from 'playwright';
import {mkdtemp,cp,symlink,readFile,writeFile,mkdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import {validateContent} from './validate-content.mjs';
const root=resolve('.');const workspace=await mkdtemp(join(tmpdir(),'dl27-native-'));let server,browser;
const checks=[];const check=(name,value)=>{assert(value,name);checks.push(name)};
try{
 for(const path of ['src','public','scripts','assets','index.html'])await cp(join(root,path),join(workspace,path),{recursive:true});
 await writeFile(join(workspace,'package.json'),'{"type":"module"}');
 await symlink(join(root,'node_modules'),join(workspace,'node_modules'),'dir');
 const content=YAML.parse(await readFile(join(workspace,'public/content/site.yaml'),'utf8'));validateContent(content);
 server=spawn(process.execPath,[join(workspace,'scripts/dev.mjs')],{env:{...process.env,PORT:'0',WORKSPACE_ROOT:workspace},stdio:['ignore','pipe','pipe']});
 const base=await new Promise((res,rej)=>{server.stdout.on('data',chunk=>{const m=chunk.toString().match(/http:\/\/127.0.0.1:\d+/);if(m)res(m[0])});server.on('error',rej)});
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const go=async url=>{await page.goto(url);await page.waitForFunction(()=>document.body.dataset.route===(location.hash.slice(1)||'home'))};
 const forbidden=/26T3|t32026|2026|previous.term|historical.reference|live.session|reference.library|\[object Object\]/i;
 const routes=['home','milestones','milestones/m1','milestones/m5','guidelines','resources','course','course/overview','course/registration','course/grading','course/viva','faq','updates'];
 for(const route of routes){await go(base+'/#'+route);const text=await page.locator('main').innerText();check('Native route renders: '+route,await page.locator('main h1').count()===1);check('No old term or malformed content: '+route,!forbidden.test(text));check('No outbound source navigation: '+route,await page.locator('main a[href^="http"]').count()===0)}
 await go(base+'/#course/registration');const registration=await page.locator('main').innerText();check('Registration includes all setup and final submission steps',['Kaggle','GitHub','Weights & Biases','Form 1'].every(s=>registration.includes(s)));
 await go(base+'/#course/grading');check('All six grading components rendered',await page.locator('.grading-table tbody tr').count()===6);check('Grading visibly awaits term confirmation',/27T1 confirmation pending/i.test(await page.locator('.inline-note').innerText()));
 await go(base+'/#course/viva');const viva=await page.locator('.native-content').innerText();check('Viva is native with both levels',viva.includes('L1 examiner')&&viva.includes('L2 examiner'));
 await go(base+'/#guidelines');await page.locator('.guide-toc a[href="#guidelines/chapter-3"]').click();await page.waitForFunction(()=>document.body.dataset.route==='guidelines/chapter-3'&&document.getElementById('chapter-3').getBoundingClientRect().top<200);check('Native guideline chapter navigation scrolls to content',true);
 await go(base+'/#resources');check('Pending resource slots are not dead links',await page.locator('.resource-pending').count()===9&&await page.locator('.resource-pending[href]').count()===0);
 await go(base+'/#faq');await page.locator('.faq-list summary').first().click();check('Native FAQ expands',await page.locator('.faq-list details').first().evaluate(d=>d.open));
 await page.getByRole('button',{name:'Search',exact:false}).click();await page.locator('#search-input').fill('Registration');check('Search leads to native registration',await page.locator('#search-results a[href="#course/registration"]').count()===1);await page.keyboard.press('Escape');
 await go(base+'/#library/course-grading');check('Old archive route cannot open old content',await page.locator('main h1').innerText().then(s=>s.includes('unavailable')));
 for(const path of ['/api/library','/content/library.json','/content/library.yaml','/research/source-audit/pages/grading.txt','/demos/drift.html','/demos/rift.html','/demos/signal.html','/archive/rift.html']){const r=await fetch(base+path);check('Removed/non-served endpoint: '+path,r.status===404)}
 await go(base+'/#home');await page.locator('.scroll-cue').click();await page.waitForFunction(()=>document.body.dataset.route==='home/project-index'&&document.getElementById('project-index').getBoundingClientRect().top<200);check('Scroll cue enters the project index',await page.locator('#project-index').isVisible());await go(base+'/#home');check('Exactly five current milestones',await page.locator('.milestone-row').count()===5);
 for(const [id,label] of [['obsidian','Obsidian'],['bw','B&W'],['mono','Mono'],['paper','Paper'],['midnight','Midnight'],['cypress','Cypress']]){await page.getByRole('button',{name:label+' palette',exact:true}).click();check('Palette: '+label,await page.locator('html').getAttribute('data-theme')===id)}
 await page.getByRole('button',{name:'Obsidian palette',exact:true}).click();
 // Both choices must write to the actual YAML through the real editor.
 await page.getByRole('button',{name:'Content studio'}).click();const form=page.locator('#edit-form');await form.locator('[name=collection]').selectOption('milestones');await form.locator('[name=id]').selectOption('m1');await form.locator('[name=field]').selectOption('due');await form.locator('[name=value]').fill('2027-02-12');await form.getByRole('radio',{name:'Yes — keep the old value with the date below'}).check();await form.getByRole('button',{name:'Save update'}).click();await form.locator('.form-status').filter({hasText:'Saved to YAML'}).waitFor();
 let saved=YAML.parse(await readFile(join(workspace,'public/content/site.yaml'),'utf8'));check('Yes writes YAML and retains old value',saved.milestones[0].due==='2027-02-12'&&saved.milestones[0].history.length===1);await page.getByRole('button',{name:'Close editor'}).click();
 await go(base+'/#milestones/m1');check('Strikethrough has change date below',await page.locator('.deadline .history s').count()===1&&await page.locator('.deadline .history small').innerText().then(s=>s.startsWith('Updated')));
 await page.getByRole('button',{name:'Content studio'}).click();await form.locator('[name=collection]').selectOption('milestones');await form.locator('[name=id]').selectOption('m1');await form.locator('[name=field]').selectOption('due');await form.locator('[name=value]').fill('2027-02-19');await form.getByRole('radio',{name:'No — simply update the data'}).check();await form.getByRole('button',{name:'Save update'}).click();await form.locator('.form-status').filter({hasText:'Saved to YAML'}).waitFor();saved=YAML.parse(await readFile(join(workspace,'public/content/site.yaml'),'utf8'));check('No writes without another history entry',saved.milestones[0].due==='2027-02-19'&&saved.milestones[0].history.length===1);await page.getByRole('button',{name:'Close editor'}).click();
 // Current resource URLs can be activated natively and become searchable.
 const resourceResponse=await fetch(base+'/api/update',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({collection:'resources',id:'evaluation-policy',field:'url',value:'#course/grading',strikethrough:false})});check('YAML resource can point at native course content',resourceResponse.ok);
 await go(base+'/#resources');await page.locator('.resource-card[href="#course/grading"]').waitFor({timeout:10000});check('Published native resource opens internally',await page.locator('.resource-card[href="#course/grading"]').count()===1);
 for(const width of [390,1440]){await page.setViewportSize({width,height:1000});for(const route of routes){await go(base+'/#'+route);await page.evaluate(()=>document.fonts.ready);check('No layout overflow '+width+'/'+route,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))}}
 await mkdir(join(root,'artifacts/native'),{recursive:true});await page.setViewportSize({width:1440,height:1000});await go(base+'/');await page.evaluate(()=>document.fonts.ready);check('Default theme is dark Obsidian with locked Syne typography and single Flux site',await page.locator('html').getAttribute('data-theme')==='obsidian'&&await page.locator('.type-lab, button[data-type], .demo-toolbar, [data-demo]').count()===0);check('Footer includes Designed by manyakaistha GitHub link',await page.locator('footer a[href="https://github.com/manyakaistha"]').count()===1);await page.screenshot({path:join(root,'artifacts/native/flux-idle.png'),animations:'disabled'});
 // The field must actually converge, render, and stay interactive in the real page.
 await page.mouse.move(100,700);for(let i=0;i<55;i++){await page.mouse.move(820+Math.sin(i*.23)*220,220+Math.cos(i*.19)*110);await page.waitForTimeout(32)}
 await page.waitForFunction(()=>Number(document.querySelector('#hero-art').dataset.alignment)>.65,null,{timeout:15000});
 check('Flux exposes the rendered butterfly form',await page.locator('#hero-art').getAttribute('data-form')==='butterfly');check('Cursor movement coheres the butterfly',Number(await page.locator('#hero-art').getAttribute('data-alignment'))>.65);
 await page.screenshot({path:join(root,'artifacts/native/flux-aligned.png'),animations:'disabled'});
 await page.getByRole('button',{name:'Pause animation'}).click();const frozen=await page.locator('#hero-art').evaluate(c=>c.toDataURL());await page.waitForTimeout(200);check('Pause freezes the field',await page.locator('#hero-art').evaluate(c=>c.toDataURL())===frozen);await page.locator('#hero-art').click({position:{x:1150,y:250}});check('Click scatters the real field',await page.locator('#hero-art').evaluate(c=>c.toDataURL())!==frozen);
 await go('file://'+join(root,'demos','flux.html')+'#course/registration');check('Standalone native handbook flux',(await page.locator('main').innerText()).includes('Form 1'));
 for(const id of ['rift','signal']){await stat(join(root,'archive',id+'.html'));check('Archived standalone version kept in archive/'+id+'.html',true)}
 await go(base+'/');await page.setViewportSize({width:390,height:844});await page.screenshot({path:join(root,'artifacts/native/mobile.png'),fullPage:true,animations:'disabled'});
 const offline=await browser.newPage();await offline.route('https://**/*',r=>r.abort());await offline.goto('file://'+join(root,'demos/flux.html')+'#course/registration');await offline.locator('.native-content').waitFor();check('Course content works with external network blocked',(await offline.locator('main').innerText()).includes('Form 1'));await offline.close();check('No browser runtime errors',errors.length===0);
 for(const name of ['site.json']){const text=await readFile(join(root,'dist/content',name),'utf8');check('Static build has no old term content',!forbidden.test(text))}
 try{await stat(join(root,'dist/content/library.json'));throw Error('Old library still in build')}catch(e){if(e.code!=='ENOENT')throw e;check('Old library excluded from distribution',true)}
 await writeFile(join(root,'artifacts/native/verification.json'),JSON.stringify({command:'npm run test:e2e',input:'Isolated current YAML; real Chrome at desktop and mobile sizes; native handbook and live canvas',checks,errors},null,2));console.log(`PASS: ${checks.length} real browser predicates; artifacts/native/verification.json`);
}finally{await browser?.close();if(server){server.kill('SIGTERM');await once(server,'exit').catch(()=>{})}await rm(workspace,{recursive:true})}
