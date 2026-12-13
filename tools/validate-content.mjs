import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import assert from 'node:assert/strict';
export function validateContent(data){
 assert.equal(data.site.term,'27T1','Only current-term content belongs in this site');
 assert.equal(data.milestones.length,5,'27T1 has exactly five milestones');
 assert(!Object.hasOwn(data,'library'),'The previous-term library must not be published');
 const serialized=JSON.stringify(data);
 assert(!/(?:DLGenAI-26T3|26T3|t32026|2026|guide2701|live-sessions|bsc-iitm\.github\.io\/Deep-Learning-GenAI-Project)/i.test(serialized),'Previous-term content or links found');
 for(const key of ['overview','registration','grading','viva','guidelines'])assert(data.course[key]?.title,'Missing native course section: '+key);
 const checkItems=object=>{for(const [key,value]of Object.entries(object)){if(key==='items'){assert(Array.isArray(value),'items must be an array');assert(value.every(x=>typeof x==='string'),'Content bullets must be text, not YAML mappings')}if(value&&typeof value==='object')checkItems(value)}};
 checkItems(data.course);
 for(const resource of data.resources){assert(!resource.historical,'Historical resource found');assert(typeof resource.url==='string');assert(resource.url===''||/^https?:\/\//.test(resource.url)||/^#(?:home|milestones|guidelines|resources|course|faq|updates)(?:\/[a-z0-9-]+)?$/.test(resource.url),'Invalid resource URL')}
 assert(data.course.registration.steps.length>=4,'Native registration guide must include final submission');
 assert(data.course.grading.components.length>=6,'All grading components must be native');
 assert(data.course.viva.levels.length===2,'Both viva levels must be native');
 return true;
}
if(process.argv[1]?.endsWith('validate-content.mjs')){validateContent(parse(await readFile('public/content/site.yaml','utf8')));console.log('Current-term native content validation passed.');}
