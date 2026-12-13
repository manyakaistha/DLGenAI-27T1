import assert from 'node:assert/strict';
// Always use replacement callbacks: minified JavaScript may contain $& or $`.
// String replacement payloads would interpret these and corrupt the document.
export function standaloneDocument({index,css,js,content,theme='obsidian',icon}){
 const script=js.replace(/<\/script/gi,'<\\/script');
 const payload=JSON.stringify(content).replace(/</g,'\\u003c');
 const html=index.replace(/<html[^>]*>/,()=>`<html lang="en" data-theme="${theme}">`)
 .replace(/<link rel="stylesheet"[^>]*>/g,'')
 .replace(/<script type="module"[^>]*><\/script>/g,'')
 .replace(/<link rel="icon"[^>]*>/g,()=>`<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}" type="image/svg+xml">`)
 .replace('</head>',()=>`<style>${css}</style><script>window.__DEMO_CONTENT__=${payload}</script></head>`)
 .replace('</body>',()=>`<script type="module">${script}</script></body>`);
 assert.equal(html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1],script,'Standalone bundle must remain byte-for-byte intact');
 return html;
}
