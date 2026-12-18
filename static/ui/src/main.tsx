import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import base from '../../../examples/investigate.json'
import a from '../../../examples/simulate-REC-103-A.json'
import b from '../../../examples/simulate-REC-103-B.json'
import './style.css'
const states=['C','U','X'] as const
function Preview(){
 const [active,set]=useState(0)
 const counts=[base.data.counts,a.data.after,b.data.after][active]
 const total=(s:typeof states[number])=>Object.values(counts[s]).reduce((a,b)=>a+b,0)
 return <><header>RecallIQ <small>CODEGEIST 2026　 /　 SYNTHETIC FIXTURE</small></header>
 <h1>Which lot was installed?</h1><p>Supplier lot 4471 · Brake-caliper bolts · B-202</p>
 <article><b>EC-001　 /　 160 units under review</b><p>DEV-042 permits lot 4472. Production record PR-103 is provisional. Compare both possible findings before requesting a verified consumption record.</p>
 <div>{['Baseline','4471 installed','4472 installed'].map((label,i)=><button key={i} aria-pressed={active===i} onClick={()=>set(i)}>{label}</button>)}</div>
 <h2 aria-live="polite">{active?'Simulation':'Baseline'} · {total('C')+total('U')} units in scope</h2>
 <table><thead><tr>{['Exposure','Shipped','Warehouse','Unknown','Total'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{states.map((s,i)=><tr key={s}><th scope="row">{['Confirmed','Potential','Excluded'][i]}</th><td>{counts[s].shipped}</td><td>{counts[s].warehouse}</td><td>{counts[s].unknown}</td><td>{total(s)}</td></tr>)}</tbody></table>
 <p>{active?'Preview only. Select Baseline to reset.':'No changes saved.'} This contract preview does not connect to live services.</p></article></>
}
createRoot(document.getElementById('root')!).render(<Preview/>)
