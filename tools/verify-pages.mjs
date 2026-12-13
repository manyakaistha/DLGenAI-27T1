import http from 'node:http';
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {once} from 'node:events';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const root=resolve('dist');const prefix='/DLGenAI-27T1/';const requests=[];const checks=[];const errors=[];
const check=(name,value)=>{assert(value,name);checks.push(name)};
const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');requests.push(url.pathname);
 if(url.pathname===prefix.slice(0,-1)){res.writeHead(301,{location:prefix});res.end();return}
 if(!url.pathname.startsWith(prefix)){res.writeHead(404);res.end('Not found');return}
 const suffix=decodeURIComponent(url.pathname.slice(prefix.length));const path=resolve(root,suffix||'index.html');
 if(path!==root&&!path.startsWith(root+sep)){res.writeHead(403);res.end();return}
 try{if(!(await stat(path)).isFile())throw Error('Not a file');const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.yaml':'text/yaml'};res.writeHead(200,{'content-type':types[extname(path)]||'application/octet-stream'});res.end(await readFile(path))}catch{res.writeHead(404);res.end('Not found')}
});
server.listen(0,'127.0.0.1');await once(server,'listening');const origin=`http://127.0.0.1:${server.address().port}`;const url=origin+prefix;
let browser;
try{
 const executablePath=process.env.CHROME_PATH||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
 browser=await chromium.launch({...(executablePath?{executablePath}:{}),headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));const failed=[];page.on('response',r=>{if(r.url().startsWith(origin)&&r.status()>=400)failed.push({url:r.url(),status:r.status()})});
 await page.goto(url);await page.locator('main h1').waitFor();await page.evaluate(()=>document.fonts.ready);
 check('Single site removes demo switcher toolbar',await page.locator('.demo-toolbar, [data-demo]').count()===0);
 check('Production marks content as static',await page.locator('meta[name="content-mode"]').getAttribute('content')==='static');
 check('Five milestones load from repository-local JSON',await page.locator('.milestone-row').count()===5);
 check('Public site hides local-only file editor',await page.getByRole('button',{name:'Content studio'}).count()===0);
 check('Styles load below repository path',await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor!=='rgba(0, 0, 0, 0)'));
 for(const route of ['milestones/m1','guidelines','resources','course/registration','course/grading','course/viva','faq','updates']){await page.goto(url+'#'+route);await page.waitForFunction(r=>document.body.dataset.route===r,route);check('Static native route: '+route,await page.locator('main h1').count()===1)}
 await page.reload();await page.locator('main h1').waitFor();check('Hash deep-link survives static reload',await page.locator('body').getAttribute('data-route')==='updates');
 await page.goto(url);await page.locator('#hero-art').waitFor();let peakTypeParticles=0;for(let i=0;i<45;i++){await page.mouse.move(800+Math.sin(i*.2)*230,350+Math.cos(i*.3)*150);await page.waitForTimeout(35);peakTypeParticles=Math.max(peakTypeParticles,Number(await page.locator('.hero-title-wrap h1').getAttribute('data-displaced-particles')))}
 check('Butterfly aligns on pure static hosting',Number(await page.locator('#hero-art').getAttribute('data-alignment'))>.7);
 const glyphs=await page.locator('.type-glyph').count();check('Interactive letter layer is included in production',glyphs>15);check('Pixel typography disperses on pure static hosting',peakTypeParticles>20&&Number(await page.locator('.hero-title-wrap h1').getAttribute('data-particle-count'))>500);
 await page.locator('.header a[href="#course"]').click();await page.waitForFunction(()=>document.body.dataset.route==='course');await page.locator('a[href="#course/registration"]').first().click();await page.waitForFunction(()=>document.body.dataset.route==='course/registration');check('Native navigation works below repository path',(await page.locator('main').innerText()).includes('Form 1'));
 await page.setViewportSize({width:390,height:844});await page.goto(url);await page.locator('#hero-art').waitFor();check('Static mobile layout fits',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 check('No API is requested by static build',requests.every(p=>!p.includes('/api/')));check('All assets stay inside project subpath',requests.every(p=>p.startsWith(prefix)));check('No static asset or content 404',failed.length===0);check('No browser runtime errors',errors.length===0);
 await mkdir('artifacts/pages',{recursive:true});await writeFile('artifacts/pages/verification.json',JSON.stringify({command:'npm run test:pages',fixture:'dist/ served strictly at /DLGenAI-27T1/ with no backend or SPA fallback',url,checks,requests,failed,errors},null,2));console.log('PASS: production build works under a GitHub Pages-style repository path.');
}finally{await browser?.close();server.close();await once(server,'close')}
