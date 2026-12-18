import {JSDOM} from 'jsdom'
import {readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const dom=new JSDOM(readFileSync('dist/index.html','utf8'),{runScripts:'outside-only',url:'https://example.invalid/'})
const dir='dist/assets/', js=readdirSync(dir).find(f=>f.endsWith('.js'))
dom.window.eval(readFileSync(dir+js,'utf8'))
const doc=dom.window.document
await new Promise(r=>setTimeout(r,60))
for(const [i,p,total] of [[0,160,1000],[1,0,1000],[2,0,840],[0,160,1000]]){
 const button=doc.querySelectorAll('button')[i]
 button.click()
 await new Promise(r=>setTimeout(r,10))
 assert.equal(button.getAttribute('aria-pressed'),'true')
 assert.ok(doc.querySelector('h2').textContent.includes(String(total)))
 assert.equal(doc.querySelector('tbody tr:nth-child(2) td:last-child').textContent,String(p))
 console.log('PASS',button.textContent,total)
}
dom.window.close()
