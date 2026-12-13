import {chromium} from 'playwright';
import {mkdir,writeFile}from'node:fs/promises';
import {resolve}from'node:path';
import assert from'node:assert/strict';
const flightUrl=process.env.FLIGHT_URL||'http://127.0.0.1:4173/';
const output=resolve('artifacts/native');await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const checks=[];const check=(name,value)=>{assert(value,name);checks.push(name)};
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(flightUrl);await page.locator('#hero-art').waitFor();await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:resolve(output,'ordered-idle.png'),animations:'disabled'});
 const move=async(count=30)=>{for(let i=0;i<count;i++){await page.mouse.move(900+Math.sin(i*.3)*200,260+Math.cos(i*.2)*120);await page.waitForTimeout(35)}};
 await move(55);await page.waitForFunction(()=>Number(document.querySelector('#hero-art').dataset.alignment)>.8);
 check('Cursor motion resolves a right-profile butterfly',await page.locator('#hero-art').getAttribute('data-orientation')==='right-profile');
 await page.screenshot({path:resolve(output,'profile-flight-a.png'),animations:'disabled'});const first=await page.locator('#hero-art').evaluate(c=>c.toDataURL());
 await move(12);await page.screenshot({path:resolve(output,'profile-flight-b.png'),animations:'disabled'});check('Aligned flight continues between poses',await page.locator('#hero-art').evaluate(c=>c.toDataURL())!==first);
 await page.getByRole('button',{name:'Pause animation'}).click();const frozen=await page.locator('#hero-art').evaluate(c=>c.toDataURL());await page.waitForTimeout(250);check('Pause freezes the actual flight frame',await page.locator('#hero-art').evaluate(c=>c.toDataURL())===frozen);
 await page.getByRole('button',{name:'Play animation'}).click();await move(10);check('Resume restores animated wing movement',await page.locator('#hero-art').evaluate(c=>c.toDataURL())!==frozen);
 const reduced=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});await reduced.goto(flightUrl);await reduced.locator('#hero-art').waitFor();await reduced.evaluate(()=>document.fonts.ready);await reduced.waitForTimeout(100);
 check('Reduced motion retains the right-facing profile',await reduced.locator('#hero-art').getAttribute('data-orientation')==='right-profile');const staticFrame=await reduced.locator('#hero-art').evaluate(c=>c.toDataURL());await reduced.waitForTimeout(200);check('Reduced motion is static',await reduced.locator('#hero-art').evaluate(c=>c.toDataURL())===staticFrame);await reduced.screenshot({path:resolve(output,'profile-reduced.png'),animations:'disabled'});
 const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});await phone.goto(flightUrl);await phone.locator('#hero-art').waitFor();await phone.evaluate(()=>document.fonts.ready);
 const session=await phone.context().newCDPSession(phone);await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:220,y:560}]});for(let i=0;i<32;i++){await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:220+Math.sin(i*.3)*80,y:560+Math.cos(i*.4)*45}]});await phone.waitForTimeout(40)}
 check('Touch motion aligns the mobile butterfly',Number(await phone.locator('#hero-art').getAttribute('data-alignment'))>.7);await phone.screenshot({path:resolve(output,'profile-mobile.png'),animations:'disabled'});await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 check('Mobile remains within viewport',await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));check('No real-page runtime errors',errors.length===0);
 await writeFile(resolve(output,'flight-verification.json'),JSON.stringify({command:'node tools/verify-flight.mjs',url:flightUrl,input:'Actual Flux artifact in real Chrome; desktop, touch phone, and reduced motion',checks,errors},null,2));console.log('PASS: right-profile flight behavior and snapshots recorded in artifacts/native/');
}finally{await browser.close()}
