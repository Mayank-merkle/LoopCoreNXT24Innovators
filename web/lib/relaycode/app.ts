// @ts-nocheck
/* eslint-disable */
// RelayCode approval-portal UI logic, ported close to 1:1 from the approved
// wireframe prototype (ui/reference). This is intentionally a plain-DOM
// module rather than React state/components: the wireframe's own click/edit/
// approve/refine/chat behaviour, mock data and simulated agent timing are
// all "the UI stuff" this session sets up, and are expected to be replaced
// incrementally (real BRD intake, real agent chat, real review lanes, etc.)
// once the actual pipeline exists — see pipeline-spec.json. `@ts-nocheck` is
// deliberate: typing this dynamic, ad hoc mock state object fully is not a
// good use of this iteration; mountRelayCode()'s own signature is typed.
//
// mountRelayCode(root) injects the static shell markup (./shell.ts) into
// `root`, wires up the same interactions as the prototype, and returns a
// cleanup function that undoes the event listeners it attached directly
// (anything attached to `root`'s own descendants is released automatically
// once React unmounts/replaces that node).
import { SHELL_HTML } from "./shell";

// Real pipeline wiring: Scope/Stories/Criteria have real per-item approve in
// the backend (main.py's ITEM_SCHEMA) and get loaded + decided for real
// below. Every other stage/action stays mocked — see
// web-vs-backend-mapping.html for the full stage-by-stage breakdown. Calls
// go through the invoke-proxy Lambda (agentcore/lambda/invoke-proxy),
// the one thing with IAM creds to call invoke_agent_runtime directly.
const AGENT_API_URL = process.env.NEXT_PUBLIC_AGENT_API_URL || "";
const FEATURE_ID = process.env.NEXT_PUBLIC_FEATURE_ID || "pagination-demo";
// RelayCode step id -> {backend stage name, artifact list key, item id field}
const REAL_ITEM_STAGES = {
  scope: { stage: "scope", listKey: "in_scope", idField: "id" },
  stories: { stage: "stories", listKey: "stories", idField: "id" },
  ac: { stage: "criteria", listKey: "criteria", idField: "id" },
};

async function callAgent(payload) {
  if (!AGENT_API_URL) throw new Error("NEXT_PUBLIC_AGENT_API_URL is not configured");
  const res = await fetch(AGENT_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ feature_id: FEATURE_ID, ...payload }),
  });
  return res.json();
}

export function mountRelayCode(root: HTMLElement): () => void {
root.innerHTML = SHELL_HTML;
// Real version number for each real-backed stage, filled in by hydrateReal()
// once loaded — approve_item needs the exact version its item came from.
const realVersion = {};
const CHK='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7"/></svg>';
const XX='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
const DOC='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M4 1.5h5.5L12.5 4.5v10h-8.5z"/><path d="M9.5 1.5v3h3"/></svg>';
const HIC='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="10" cy="10" r="7.5"/><path d="M10 5.5V10l3 2"/></svg>';
const GEAR='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="2.6"/><path d="M10 1.8v2.4M10 15.8v2.4M1.8 10h2.4M15.8 10h2.4M4.2 4.2l1.7 1.7M14.1 14.1l1.7 1.7M4.2 15.8l1.7-1.7M14.1 5.9l1.7-1.7"/></svg>';
const api={ // swap each stub for a fetch() to the backend; shapes are the contract (see pipeline-spec.json)
 async decide(step,itemId,decision,note){
   const real=REAL_ITEM_STAGES[step];
   if(!real||!(real.stage in realVersion))return{ok:true}; // not a real-backed item (mock, or real stage not loaded) — UI-only
   try{
     return await callAgent({action:'approve_item',stage:real.stage,version:realVersion[real.stage],item_id:itemId,decision:decision==='approved'?'approve':'reject',approved_by:'relaycode-ui'});
   }catch(e){return{ok:false,error:String(e&&e.message||e)}}
 },      // POST /steps/:step/items/:id/decision
 async refine(step,itemId,note,text){return{text:text+'\n\nRevised after your feedback: '+note.replace(/[.\s]+$/,'')+'.\nI adjusted the wording to reflect this and re-checked the section against the guardrails and the other approved sections.'}}, // POST /steps/:step/items/:id/refine -> LLM text
 async chat(scope,message){return null},                         // POST /chat/:scope (brd | settings) -> next clarifying question
 async runReview(laneId){return null},                           // POST /review/lanes/:id/run
 async triage(laneId,choice){return{ok:true}},                   // POST /review/lanes/:id/triage
 async deploy(stage){return{ok:true}}                            // POST /release/:stage
};
const STEPS=[
{id:'brd',n:'BRD intake and clarification',a:1,f:'brd-clarifications.md'},
{id:'req',n:'Business requirements',a:1,f:'business-requirements.md'},
{id:'scope',n:'Scope document',a:1,f:'scope.md'},
{id:'stories',n:'User stories',a:1,f:'user-stories.md'},
{id:'ac',n:'Acceptance criteria',a:1,f:'acceptance-criteria.md'},
{id:'scope2',n:'Scope review',a:1,f:'scope-review.md'},
{id:'design',n:'Wireframes, architecture, NFRs',a:2,f:'design.md'},
{id:'build',n:'Feature branches and unit tests',a:3,f:'build-report.md'},
{id:'review',n:'Review loops and system tests',a:4,f:'review-report.md'},
{id:'release',n:'Demo and deploy',a:5,f:'release-notes.md'}];
const AG=['','Agent 1 · Requirements','Agent 2 · Design','Agent 3 · Build','Agent 4 · Review','Agent 5 · CI/CD'];
const AGN=['','Requirements','Design','Build','Review','CI/CD'],ROM=['','I','II','III','IV','V'];
function mk(id,t,b,c,why,src,q,o){return Object.assign({id,t,b,s:'pending',v:1,c,why,src,q:q||'',chat:[]},o||{})}
const SEED={
req:[
['Competitor analysis',`Scope of review: three anonymised comparable tools (Tool A, an enterprise service-desk suite; Tool B, a workflow add-on for a project tracker; Tool C, a lightweight approvals app) and Acme's current email process.

What they do well
• Intake: all three offer web forms with required-field validation and file attachments.
• Reporting: volume and turnaround dashboards are standard.
• Routing: rules by category or department exist on mid-tier plans.

Gaps that matter to Acme
• Approval history is kept per request, not per section or decision, so a reviewer cannot see who changed what.
• No offline capture; mobile use needs a stable connection.
• Two-level approval above a spend limit needs custom scripting in Tools A and B.
• Audit exports are paid add-ons and do not mask personal data by default.

Implication: compete on approval traceability and configurable two-level approvals, not on form building. Pricing confidence is lower because enterprise tiers are not published.`,88,['00:03|Read BRD sections 1–4 and your clarification answers','00:09|Scanned project artifacts: security-policy.docx and existing-api-spec.yaml','00:21|Compared three comparable tools on intake, routing, audit and offline use','00:34|Matched the gaps to the pain points in the BRD','00:41|Self-check: each claim traced to a source; pricing left as an open point'],['BRD §2–4','Clarification Q2','security-policy.docx']],
['Clarified business requirements',`BR-1 Request capture. Staff can raise spend, access and other requests from the web portal and from a mobile browser. A request has a title, category, cost centre, amount (spend only), a justification of up to 1,000 characters and up to 5 attachments of 10 MB each.

BR-2 Routing. Each request goes to the approver mapped to its cost centre. Requests above the spend limit need two approvers in sequence: the cost-centre owner, then Finance.

BR-3 Audit trail. Every create, edit, view-by-approver, approve, decline and reassign event is stored with user, timestamp and before/after values, and cannot be deleted by any role.

BR-4 Notifications. The requester and the current approver get an email on every status change. A reminder is sent when a request waits more than 2 working days.

BR-5 Reporting. Finance can export all requests for a date range as CSV, with personal data masked unless the viewer holds the Auditor role.

BR-6 Access. Sign-in uses Acme single sign-on. Roles: Requester, Approver, Finance, Auditor.

Open point: the BRD does not say what happens when an approver is on leave.`,79,['00:12|Merged the BRD requirements with your four clarification answers','00:26|Split them into six numbered business requirements','00:39|Checked each against the security policy and the audit rules','00:48|Found one gap: approver absence is not covered, so I left it open and lowered my confidence'],['BRD §3','Clarification Q1, Q3','security-policy.docx'],'The BRD routes requests to an approver by cost centre but does not say who covers when that approver is on leave. Should requests escalate automatically to the approver\'s manager, and after how many working days?'],
['Business guardrails and rules',`G-1 Spend limit. Requests above the spend limit need two approvers. The limit itself is held in configuration, not in code, so Finance can change it without a release.
G-2 Segregation of duties. A person can never approve their own request, even if they hold the Approver role for that cost centre.
G-3 Personal data. Names, emails and employee numbers are masked in all application logs and in exports for anyone without the Auditor role.
G-4 Immutability. No request can be edited after final approval. Corrections are made by raising a linked follow-up request.
G-5 Retention. Requests and their audit trail are kept for 7 years, then archived.`,91,['00:08|Extracted every "must", "never" and "only" statement from the BRD','00:19|Grouped them into five guardrails and numbered them G-1 to G-5','00:30|Cross-checked against security-policy.docx: no conflicts found'],['BRD §4','security-policy.docx']],
['Pain points addressed',`1. Manual email chasing. Requesters currently follow up by email or chat. Reminders (BR-4) and a visible current approver remove most of this.
2. No single status view. Status today lives in inboxes. The status tracker and "My requests" list give one place to look.
3. Lost approvals when staff change roles. Approvals are tied to roles and cost centres, not to named people, so a role change does not orphan requests.
4. Audit effort. Preparing evidence for the Q2 audit takes an estimated 3 to 4 person-days each quarter. A complete audit trail and CSV export should cut this to hours.

The audit effort figure comes from the BRD and has not been validated.`,84,['00:10|Listed the problems named in the BRD','00:22|Mapped each one to a requirement or guardrail','00:31|Marked the audit-effort estimate as unvalidated']  ,['BRD §1–2']]],
stories:[
['US-1 Submit a request',`As a requester, I want to submit a request with a justification and attachments, so that my approver has everything needed to act without emailing me.

Details
• Fields: title, category, cost centre, amount (spend only), justification up to 1,000 characters, up to 5 attachments of 10 MB each.
• The draft is saved automatically every 30 seconds so nothing is lost if the session expires.
• On submit the requester sees a reference number (for example REQ-2026-00123) and the name of the first approver.

Priority: Must have · Estimate: 8 points · Depends on: single sign-on, cost-centre directory`,92,['00:06|Took BR-1 and BR-2 as the source','00:15|Wrote the story from the requester\'s point of view','00:24|Added details, priority and an estimate based on similar work'],['BR-1','BR-2']],
['US-2 Approve or decline',`As an approver, I want to approve or decline a request with a comment, so that the requester knows what happens next and why.

Details
• The approver inbox lists pending requests oldest first, with amount, requester and age.
• Approve is one click. Decline requires a comment of at least 10 characters.
• Above the spend limit the request moves to the second approver after the first approves.
• An approver cannot act on their own request (guardrail G-2).

Priority: Must have · Estimate: 8 points · Depends on: US-1`,76,['00:08|Took BR-2, BR-3 and guardrails G-1 and G-2','00:18|Wrote the story and the two-level approval rule','00:27|Could not tell who should read a decline comment, so I flagged it'],['BR-2','BR-3','G-1, G-2'],'When an approver declines with a comment, should that comment be visible only to the requester, or also to every approver in the chain and to Finance?'],
['US-3 Track status',`As a requester, I want to see where my request is, so that I stop chasing people.

Details
• Each request has a timeline with every step, the date and the owner.
• "My requests" lists all of my requests with status chips and can be filtered by status and date.
• The page updates without a refresh when the status changes.
• Requests belonging to other people are not visible unless I am their approver, Finance or an Auditor.

Priority: Should have · Estimate: 5 points · Depends on: US-1, US-2`,85,['00:07|Took BR-3 and BR-4 as the source','00:16|Wrote the story around the timeline','00:25|Added the visibility rule from the security policy'],['BR-3','BR-4','security-policy.docx']]],
scope:[
['In scope',`Release 1 includes:
• Request submission from the web portal and mobile browsers, with draft saving and attachments.
• Approval routing by cost centre, including the two-approver rule above the spend limit.
• Status tracking, the "My requests" list and the approver inbox.
• A complete audit trail and a masked CSV export for Finance and Auditors.
• Email notifications for every status change and a reminder after 2 working days.
• Single sign-on and four roles: Requester, Approver, Finance, Auditor.

Target: live before the Q2 audit, with the first cost centres onboarded in a pilot.`,90,['00:09|Collected every approved requirement and guardrail','00:20|Listed what each one needs to ship','00:28|Checked nothing in the list is missing from the business requirements'],['Approved requirements','Guardrails']],
['Out of scope',`Not included in release 1:
• Payments and any integration with the finance ledger. Approved requests are exported, not paid.
• Vendor onboarding and purchase orders.
• Native iOS and Android apps. The portal is a responsive web app only.
• Multi-language UI. English only.
• Bulk import of historical requests from email.

Assumption: delegation while an approver is on leave is handled manually by Finance in this release, because the rule is not yet agreed.`,82,['00:11|Listed items mentioned in the BRD but not in any story','00:23|Marked delegation as out of scope because the rule is undecided','00:30|Lowered confidence because that assumption needs your agreement'],['BRD §5','Clarification Q3'],`I assumed leave delegation is out of scope for release 1. Do you agree, or should Finance have an override to reassign requests?`]],
design:[
['Wireframes',`Screens drafted for this release, low fidelity, on the Acme Design System v3 grid:
1. Request form: title, category, cost centre, amount, justification with a character counter, attachments with drag and drop, Save draft and Submit.
2. My requests: filterable list with status chips (Pending, Approved, Declined) and the current approver.
3. Approver inbox: queue sorted by age, one-click approve, decline opens a comment box.
4. Status tracker: step-by-step timeline with date and owner for each step.

On phones the form is a single column and filters move into a bottom sheet.`,80,['00:14|Read all approved stories and the design system reference','00:31|Sketched four screens, one per main journey','00:44|Checked that every story has a screen','00:52|Unsure about tablets, so I flagged it'],['US-1 to US-3','Acme Design System v3'],'The BRD mentions mobile but not tablets. Does the approver inbox need a tablet layout, or are phone and desktop enough?',{wire:1}],
['Architecture design',`Web app (React) → API gateway → three services: request service, workflow service, notification service. Services publish events to a message queue; the audit service consumes every event and writes it to an append-only table.

Data: one PostgreSQL database with separate schemas per service. Attachments are stored in object storage and referenced by ID, with a virus scan before they become visible.
Identity: Acme single sign-on (OIDC); roles come from group claims.
Deployment: containers on the existing Kubernetes cluster, one staging and one production environment.

Risks: the audit consumer is a single point of failure for BR-3, so it runs with two replicas and a dead-letter queue. The notification module is shared with another team.`,77,['00:18|Read the stories, guardrails and the existing API spec','00:40|Chose three services to keep ownership of rules clear','00:58|Added the audit consumer to meet the audit requirement','01:10|Could not confirm where the database may run, so I flagged it'],['existing-api-spec.yaml','Guardrails','Non-functional requirements'],'Is a managed PostgreSQL service allowed by the security policy, or must the database run on Acme-operated infrastructure?'],
['Non-functional requirements',`Performance: page load under 2 s at p95; API responses under 500 ms at p95 for list and detail calls.
Capacity: 500 concurrent users, 20,000 requests per month, growing 30% a year.
Accessibility: WCAG 2.1 AA, including keyboard-only use of the approver inbox.
Availability: 99.9% monthly, with planned maintenance outside working hours.
Security: all data encrypted in transit and at rest; personal data masked in logs; penetration test before go-live.
Recovery: RPO 15 minutes, RTO 2 hours.
Observability: request tracing across services and alerts on queue backlog.`,86,['00:09|Took targets from the BRD and the Q2 audit date','00:25|Filled gaps with common targets for internal tools','00:36|Marked recovery targets as assumptions for you to confirm'],['BRD §6','security-policy.docx']]]};
const PROJ={name:'Request Approval Portal',repo:'https://github.com/acme-corp/request-portal',branch:'main',pattern:'feature/us-<id>-<slug>',context:'Acme staff raise spend and access requests by email today. Approvals are slow and untracked. Two approval levels apply above the spend limit. The portal must be live before the Q2 audit.',figma:'https://www.figma.com/file/acme/request-portal-ui',ds:'Acme Design System v3',artifacts:['brand-guidelines.pdf','security-policy.docx','existing-api-spec.yaml'],clar:[]};
const PROBES=['Who approves requests above the spend limit, and what is the limit?','Which user groups need access besides requesters and approvers?','Which systems must this integrate with (HR, finance, single sign-on)?','What does success look like for the first release?'];
const SPROBES=['The default branch is main. Should each story branch merge into main, or into a develop branch first?','The business context mentions two approval levels. Is the second approver rule agreed, and where is it documented?','No unit test framework is listed for the repo. Which one should Agent 3 use (for example Jest or JUnit)?'];
function chatBox(m,w){return `<div class="chat" id="chat">${m.map(x=>`<div class="msg ${x.r}">${esc(x.t)}</div>`).join('')}${S.typing?`<div class="msg t">${w==='brd'?'Agent 1':'Agent 1'} is typing…</div>`:''}</div><div class="comp">${S.pendingFile&&w==='brd'?`<div class="sub" style="padding:0 4px 6px">Attached: ${esc(S.pendingFile.name)}</div>`:''}<textarea id="msg" aria-label="Message" placeholder="${w==='brd'&&!S.brd?'Paste your BRD or describe what you want to build…':'Type your answer…'}">${esc(S.draft)}</textarea><div class="row" style="margin-top:6px">${w==='brd'?'<label class="b">Attach document<input type="file" id="file" hidden></label>':'<span></span>'}<button class="b pri" data-chat="${w}" ${S.typing?'disabled':''}>Send</button></div></div>`}
function head(t,who,sub,extra){return `<div class="mh"><div><h2>${t}</h2><div class="sub">${sub}</div></div><span class="who">${who}</span>${extra||''}</div>`}
function und(){return S.clear&&S.q>=PROBES.length?96:Math.min(94,40+S.q*13)}
function brdView(){return head('BRD intake and clarification',AG[1],'Give Agent 1 your BRD and it asks questions until the requirements are clear. Project details live in Project settings.')+`${S.brd?`<div style="margin-top:14px">${cfRow(und(),'Agent understanding of your BRD')}<div class="sub" style="margin-top:4px">Rises as you answer the questions. Skipping them leaves open points flagged.</div></div>`:''}${chatBox(S.chat,'brd')}<div class="foot"><span class="sub">${S.clear?'Clear enough to draft requirements':S.brd?`Question ${Math.min(S.q+1,PROBES.length)} of ${PROBES.length}. Answer, or skip to continue`:'Waiting for your BRD'}</span><span class="row" style="justify-content:flex-end"><button class="b" data-skipq ${S.brd&&!S.clear?'':'disabled'}>Skip remaining questions</button><button class="b pri" data-next ${S.clear?'':'disabled'}>Continue to business requirements</button></span></div>`}
function fld(k,l,v){return `<label class="fld">${l}<input data-fld="${k}" value="${esc(v)}"></label>`}
function setView(){const p=S.proj;return head('Project settings','All agents','Details every agent uses. Edit any field; changes apply to the whole journey.')+`<div class="two"><div><div class="card"><h3>Project</h3>${fld('name','Project name',p.name)}${fld('repo','GitHub repository',p.repo)}${fld('branch','Default branch',p.branch)}${fld('pattern','Feature branch pattern',p.pattern)}</div><div class="card"><h3>Business context</h3><textarea data-fld="context" aria-label="Business context" style="min-height:120px;margin-top:10px">${esc(p.context)}</textarea></div><div class="card"><h3>Design specs</h3>${fld('figma','Figma file',p.figma)}${fld('ds','Design system',p.ds)}</div><div class="card"><h3>Other artifacts</h3>${p.artifacts.map((a,i)=>`<div class="art"><span class="fn"><span class="fi">${DOC}</span><span>${esc(a)}</span></span><button class="b" data-rmart="${i}">Remove</button></div>`).join('')}<label class="b" style="margin-top:10px">Add artifact<input type="file" id="afile" hidden multiple></label></div><button class="b pri" data-savep>Save project details</button></div><div><div class="card" style="background:var(--mint);color:var(--onmint);border-color:transparent"><h3>Agent questions</h3><div style="font-size:14px;margin-top:4px">Gaps Agent 1 found in these details. Your answers are added to the project record.</div></div>${chatBox(S.sChat,'set')}</div></div>`}
async function sendChat(w){const txt=S.draft.trim(),f=S.pendingFile;if((!txt&&!f)||S.typing)return;const arr=w==='brd'?S.chat:S.sChat;arr.push({r:'u',t:(f?'Attached: '+f.name+(txt?'\n':''):'')+txt});S.draft='';S.pendingFile=null;S.typing=true;render();await api.chat(w,txt);await new Promise(r=>setTimeout(r,900));S.typing=false;
if(w==='brd'){if(!S.brd){const body=(f&&f.text?f.text+'\n':'')+txt,n=body.split(/\s+/).filter(Boolean).length;if(n<8&&!f)arr.push({r:'a',t:'Could you share a bit more? A pasted BRD, an attached document or a paragraph about the product works best.'});else{S.brd=body||f.name;logE('BRD submitted');arr.push({r:'a',t:'Thanks, I read '+(n>8?'about '+n+' words':'the attachment')+'. Before I draft requirements I need to clarify a few points.'},{r:'a',t:PROBES[0]})}}else{S.qa.push({q:PROBES[S.q],a:txt||('Attached: '+f.name)});logE('Answered clarification '+(S.q+1)+' of '+PROBES.length);S.q++;if(S.q<PROBES.length)arr.push({r:'a',t:PROBES[S.q]});else{arr.push({r:'a',t:'That covers my questions. I have what I need to draft the business requirements.'});S.clear=true}}}
else{S.proj.clar.push({q:SPROBES[S.sq],a:txt});S.sq++;arr.push({r:'a',t:S.sq<SPROBES.length?SPROBES[S.sq]:'Thanks, the project details are up to date.'})}
render();const m=$('#msg');if(m)m.focus()}
let S;
function init(){S={sel:{},hr:'cur',hc:null,t0:new Date().toLocaleString([],{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}),log:[{tm:clock(),t:'Run started'}],mg:{st:'idle',log:[],tries:0},cps:[{sha:'a41f9c2',label:'main, baseline before release 1',tests:'112 of 112 tests passed'}],ran:{},work:{},why:{},edit:null,cc:null,cdraft:'',ctyping:false,cur:0,done:[],items:{},lanes:null,ed:null,rel:[],set:false,draft:'',typing:false,q:0,qa:[],brd:null,clear:false,chat:[{r:'a',t:'Hi, I am Agent 1. Paste your BRD here, attach a document, or describe what you want to build. I will ask questions until the requirements are clear, before I draft anything.'}],sq:0,sChat:[{r:'a',t:'Your project details are loaded. I have a few questions to close the gaps.'},{r:'a',t:SPROBES[0]}],proj:JSON.parse(JSON.stringify(PROJ))};for(const k in SEED){S.items[k]=SEED[k].map((x,i)=>mk(k+i,x[0],x[1],x[2],x[3].slice(),x[4],x[5],k==='stories'?{rj:1,g:i}:x[6]))}}
const $=(s)=>root.querySelector(s),esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const live=k=>S.items[k].filter(i=>i.s!=='rejected');
const stepDone=k=>S.done.includes(k);
const reach=i=>i===0||stepDone(STEPS[i-1].id);
const AC=['Scenario 1: complete form\nGiven I am signed in as a requester\nWhen I submit a complete form with an attachment\nThen the request appears as Pending with a reference number\n\nScenario 2: missing field\nGiven I am signed in as a requester\nWhen I submit without a cost centre\nThen the form shows what is missing and nothing is saved\n\nScenario 3: oversize attachment\nGiven I am signed in as a requester\nWhen I attach a file larger than 10 MB\nThen the file is rejected with its size shown and the rest of my form is kept','Scenario 1: approve\nGiven a request is pending with me\nWhen I approve it\nThen its status becomes Approved and the requester is notified\n\nScenario 2: decline without a comment\nGiven a request is pending with me\nWhen I decline without a comment\nThen the system asks for a comment before saving\n\nScenario 3: unanswered request\nGiven a request has waited with me for more than 3 working days\nWhen the reminder job runs\nThen I and my manager are notified and the request is marked overdue','Scenario 1: view progress\nGiven I own a request\nWhen I open it\nThen I see each step with its date and owner\n\nScenario 2: someone else’s request\nGiven I am not the requester or an approver\nWhen I open the request link\nThen I see an access denied message\n\nScenario 3: finished request\nGiven my request was approved a month ago\nWhen I open it\nThen the full history is still visible and cannot be edited'];
const ACQ=['Is the 10 MB limit per file or per request, and should oversize files be blocked before the upload starts?','After how many working days should an unanswered request escalate, and to whom?','Should history stay visible after the requester leaves the company, and for how long?'];
const NEW=[['US-4 Reassign a request',`As an approver, I want to reassign a request to a colleague, so that nothing stalls when I am away.\n\nDetails\n• Reassign is available to the current approver and to Finance.\n• The new approver must belong to the same cost centre or hold the Finance role.\n• Every reassignment is written to the audit trail with a reason.\n\nPriority: Should have · Estimate: 5 points`],['US-5 Receive reminders',`As a requester, I want a reminder when my request waits too long, so that I can follow up in time.\n\nDetails\n• A reminder is sent after 2 working days with no action.\n• Requesters can choose email only, or email plus a chat message.\n• Reminders stop when the request is decided.\n\nPriority: Could have · Estimate: 3 points`]];
function genAC(u){return 'Scenario 1: main path (new draft)\nGiven I am allowed to use this feature\nWhen I complete the main action in the story\nThen the outcome is shown and recorded\n\nScenario 2: invalid input (new draft)\nGiven I am allowed to use this feature\nWhen I submit invalid input\nThen a clear message explains how to fix it'}
function mkAC(u,txt,tag){const id=u.t.split(' ')[0];txt.split('\n\n').forEach((sc,j)=>{const[h,...r]=sc.split('\n'),c=tag?[72,66][j]||70:[93,88,79][j]||86;S.items.ac.push(mk('ac'+u.g+'_'+tag+j,id+' · '+h,r.join('\n'),c,['00:04|Read '+id+' and its business rules','00:12|Derived the scenario from the Given/When/Then pattern','00:20|Checked it against guardrails G-2, G-3 and G-4','00:27|Scored my confidence'],[id,'Guardrails'],c<80?(tag?'Rejecting the earlier set tells me I missed something. What should this scenario prove that the old ones did not?':(ACQ[u.g]||'Which edge case matters most for this story?')):'',{rj:1,g:u.g}))})}
const PTS=s=>+((s.b.match(/Estimate: (\d+) points/)||[])[1]||0);
const SCOPE_ADD={'US-1':'Attachment limit of 10 MB per file, with a clear error (scenario 3)','US-2':"Reminder and escalation to the approver's manager after 3 working days (scenario 3)",'US-3':'Read-only request history after final approval (scenario 3)'};
function scope2Items(){if(S.items.scope2)return;const st=S.items.stories.filter(i=>i.s!=='rejected'),ac=(S.items.ac||[]).filter(a=>a.s!=='rejected'),dr=S.items.stories.filter(s=>s.s==='rejected').map(s=>s.t.split(' ')[0]),sc=S.items.scope,pts=st.reduce((a,s)=>a+PTS(s),0),ids=st.map(s=>s.t.split(' ')[0]);
const add=st.map(s=>{const id=s.t.split(' ')[0];return '• '+id+': '+(SCOPE_ADD[id]||s.t.slice(id.length+1))}).join('\n');
S.items.scope2=[
mk('scope2_0','In scope (revised)',sc[0].b+`\n\nAdded after reviewing stories and acceptance criteria:\n• ${st.length} user stories and ${ac.length} acceptance scenarios are now in scope (${ids.join(', ')}).\n${add}`,87,['00:08|Read '+st.length+' approved stories and '+ac.length+' scenarios','00:21|Compared each rule with the first scope document','00:33|Added the rules that were not covered before'],ids.concat(['First scope document'])),
mk('scope2_1','Out of scope (revised)',sc[1].b+`\n\nChanged after review:\n• ${dr.length?dr.join(', ')+' were rejected and move out of scope.':'No stories were rejected, so nothing moves out of scope.'}\n• Leave delegation stays out of scope. Escalation after 3 working days covers the common case.`,84,['00:10|Checked rejected stories and open assumptions','00:24|Moved dropped work to out of scope','00:31|Kept the delegation assumption and noted the escalation rule'],['Rejected stories','Clarification Q3']),
mk('scope2_2','Changes since the first scope',`Added: ${st.length?st.map(s=>s.t.split(' ')[0]).join(', '):'nothing'} with ${ac.length} acceptance scenarios.\nRemoved: ${dr.length?dr.join(', '):'nothing'}.\nUnchanged: BR-1 to BR-6 and guardrails G-1 to G-5.\n\nEstimated effort: ${pts} story points across ${st.length} stories. At the pilot team's pace of about 14 points per sprint, that is ${Math.ceil(pts/14)} sprints.`,80,['00:12|Summed the story estimates','00:26|Compared the totals with the first scope','00:35|Estimated sprints from an assumed team pace'],['Story estimates','Assumption: 14 points per sprint'],`The estimate is ${pts} points, about ${Math.ceil(pts/14)} sprints at an assumed 14 points per sprint. Is that pace right, and does it fit before the Q2 audit?`)]}
function acItems(){S.items.ac=S.items.ac||[];S.items.stories.filter(i=>i.s!=='rejected'&&!S.items.ac.some(a=>a.g===i.g)).forEach(u=>mkAC(u,AC[u.g]||genAC(u),''))}
function regen(k,it){if(k==='stories'&&S.items.stories.every(i=>i.s==='rejected')){S.n=(S.n||0)+1;NEW.forEach((x,j)=>S.items.stories.push(mk('stories_r'+S.n+'_'+j,x[0],x[1],68,['00:05|All earlier stories were rejected, so I started again from the requirements','00:17|Split by workflow step instead of by persona'],['Approved requirements'],'Rejecting every story suggests my split was wrong. Should I organise stories by persona or by workflow step?',{rj:1,g:100*S.n+j})));toast('All user stories rejected. Agent 1 is drafting a new set for your review.')}
if(k==='ac'&&S.items.ac.filter(a=>a.g===it.g).every(a=>a.s==='rejected')){S.n=(S.n||0)+1;const u=S.items.stories.find(s=>s.g===it.g);mkAC(u,genAC(u),'r'+S.n+'_');toast('Every criterion for '+u.t.split(' ')[0]+' was rejected. Agent 1 is drafting new ones.')}}
const NOTES=['Reuses the existing upload service and adds a size check and a draft auto-save endpoint.','Adds a decision endpoint that requires a comment on decline and emits an event for the notification service.','Adds a read-only timeline view and touches the shared notification module.'];
function buildItems(){if(S.items.build)return;const ok=S.items.stories.filter(i=>{const c=(S.items.ac||[]).filter(a=>a.g===i.g);return i.s!=='rejected'&&!(c.length&&c.every(a=>a.s==='rejected'))});S.items.build=ok.flatMap((u,i)=>{const id=u.t.split(' ')[0],br='feature/us-'+u.t.match(/US-(\d+)/)[1]+'-'+u.t.slice(5).toLowerCase().replace(/\W+/g,'-');return[
mk('build'+i,br,`Implements ${id} on its own branch, wired to its acceptance criteria.\n\nChanges: ${12+i*3} files (+${480+i*140} −${22+i*9}) across the API, the workflow service and the web form.\nCommits: ${5+i}, to be squashed on merge into ${S.proj.branch}.\nChecks run by the agent: lint clean, type check clean, every acceptance scenario mapped to a test.\nNotes: ${NOTES[i%3]}`,[93,88,78][i%3],['00:05|Read '+id+' and its acceptance criteria','00:18|Created the branch from '+S.proj.branch,'01:02|Implemented the change and ran lint and type checks','01:40|Self-reviewed the diff: no unrelated files touched'],[id,'Acceptance criteria'],i%3===2?'This branch touches the notification module shared with another team. Should I put my changes behind a feature flag?':'',{us:u.t}),
mk('tests'+i,'Unit tests for '+id,`Unit tests: ${4+i*2} added, ${2+i} already present. Coverage ${78+i*5}% against a target of 80%.\n\nCases covered: happy path, required-field validation, permission checks, and the error paths named in the acceptance criteria.\nNot covered yet: concurrent edits and very large attachments. Both are planned for the system tests in the review stage.`,[90,85,82][i%3],['00:30|Wrote one test per acceptance scenario','01:05|Added permission and validation cases','01:28|Measured coverage and listed what is not covered'],[id,'Coverage report'],'',{rj:1,tst:1})]})}
function lanesInit(){if(S.lanes)return;const plan=[1,3,0,2];S.lanes=live('build').filter(b=>!b.tst).map((b,i)=>({id:'l'+i,n:b.t.replace('feature/',''),kind:'story',plan:plan[i%4],run:[],st:'idle',con:0}));[['Integration tests',0],['Load tests',3],['Regression tests',1],['NFR checks',0]].forEach((x,i)=>S.lanes.push({id:'s'+i,n:x[0],kind:'sys',plan:x[1],p0:x[1],run:[],st:'idle',con:0}))}
const settled=l=>['pass','deferred','ignored'].includes(l.st);
function agStats(a){const ss=STEPS.map((s,i)=>({s,i})).filter(x=>x.s.a===a),d=ss.filter(x=>stepDone(x.s.id)).length;return{ss,d}}
const SHAS=['7be31d0','c92a4f8','e05b7a1','5d8c2b6'];
const mergeOk=()=>['resolved','clean'].includes(S.mg.st),mgWait=()=>['conflict','failed','testing'].includes(S.mg.st);
function addCp(label,tests){S.cps.push({sha:SHAS[(S.cps.length-1)%SHAS.length],label,tests})}
async function mergeStep(){const m=S.mg;if(m.st!=='idle'||!S.lanes.filter(l=>l.kind==='story').every(settled))return false;const SS=S,bs=S.lanes.filter(l=>l.kind==='story').map(l=>'feature/'+l.n);m.st='merging';m.log=m.log||[];
if(!m.cp){m.cp=1;addCp('All feature branches reviewed','branch checks passed')}
m.log.push({t:'Created integration/release-1 from main',k:'ok'});render();
for(let i=0;i<bs.length;i++){await sleep(750);if(SS!==S)return true;if(i===bs.length-1){m.log.push({t:'Conflict while merging '+bs[i]+': 2 files',k:'bad'});m.st='conflict';m.c={t:bs[i],o:i?bs[i-1]:'main'};m.edit=false;render();return true}
m.log.push({t:'Merged '+bs[i]+' cleanly',k:'ok'});render()}
return true}
async function mgAction(a){const m=S.mg,SS=S;
if(a==='edit'){m.edit=true;render();const x=$('#mres');if(x)x.focus();return}
if(a==='cancel'){m.edit=false;render();return}
if(a==='rb'){m.confirm=true;render();return}
if(a==='rbno'){m.confirm=false;render();return}
if(a==='retryres'){m.st='conflict';render();return}
if(a==='retry'){m.st='idle';render();auto();return}
if(a==='rbyes'){if(m.st==='resolved')S.cps.pop();const cp=S.cps[S.cps.length-1];m.confirm=false;m.edit=false;m.tries++;m.st='rolledback';m.log.push({t:'Rolled back integration/release-1 to '+cp.sha+' ('+cp.label+'). Feature branches are kept.',k:'ok'});S.lanes.filter(l=>l.kind==='sys').forEach(l=>{l.run=[];l.st='idle';l.con=0;l.plan=l.p0});toast('Rolled back to '+cp.sha,true);render();return}
if(a==='apply'){if(!($('#mres').value.trim()))return;a='edit_ok'}
if(!['agent','edit_ok','ours','theirs'].includes(a))return;
m.st='testing';m.edit=false;render();await sleep(1300);if(SS!==S)return;
if(a==='ours'||a==='theirs'){const side=a==='ours'?m.c.o:m.c.t,other=a==='ours'?m.c.t:m.c.o;m.st='failed';m.log.push({t:'Kept only the changes from '+side+': '+(a==='ours'?4:3)+' unit tests from '+other+' now fail',k:'bad'});toast('Unit tests failed after that choice. You can retry or roll back.');render();return}
m.st='resolved';m.by=a==='edit_ok'?'you':'agent';m.log.push({t:'Conflict resolved by '+m.by+'. 38 of 38 unit tests passed',k:'ok'});addCp('integration/release-1 merged','38 of 38 unit tests passed');toast('Merge resolved. System tests can start.',true);render();setTimeout(auto,300)}
const PROPOSAL="  notify(requester, 'request.status_changed', {\n    status, step, owner, comment\n  });";
function mergeView(sd){if(!sd)return '';const m=S.mg,c=m.c,best=S.cps[S.cps.length-1],stt={idle:'ready',merging:'merging',conflict:'conflict',testing:'testing',resolved:'merged',failed:'tests failed',rolledback:'rolled back',clean:'merged'}[m.st];
const tagc=m.st==='resolved'?'pass':m.st==='conflict'||m.st==='failed'?'fail':m.st==='rolledback'?'deferred':'';
const log=m.log.map(x=>`<div class="mrow ${x.k}"><span class="mi">${x.k==='ok'?CHK:x.k==='bad'?XX:''}</span><span>${esc(x.t)}</span></div>`).join('');
let conf='';
if(c&&(m.st==='conflict'||m.st==='testing'||m.st==='failed')){const mk_=esc('<<<<<<< ')+esc(c.o),mt=esc('>>>>>>> ')+esc(c.t);
conf=`<div class="cfl"><h3>Merge conflict in <code>services/notification/send.ts</code></h3><div class="sub" style="margin:4px 0 8px">Both branches changed the same notification call.</div><pre class="hunk"><span class="hm">${mk_}</span>\n  notify(requester, 'request.decided', { status, comment });\n<span class="hm">=======</span>\n  notify(requester, 'request.status_changed', { status, step, owner });\n<span class="hm">${mt}</span></pre>
<div class="sub">Also touched by both branches: <code>api/openapi.yaml</code>, merged automatically (97% sure).</div>
<div class="prop"><b>Agent's proposed resolution</b>${cfRow(84,'Agent confidence')}${m.edit?`<textarea id="mres" class="edt" style="min-height:110px;font-family:ui-monospace,Menlo,monospace;font-size:14px" aria-label="Edit resolution">${esc(PROPOSAL)}</textarea>`:`<pre class="hunk">${esc(PROPOSAL)}</pre>`}<div class="sub">One event carries the decline comment from ${esc(c.o==='main'?'the existing code':c.o)} and the step and owner from ${esc(c.t)}, so both sets of tests stay valid. The email template reads the new event name and was updated to match.</div></div>
${m.st==='testing'?'<div class="sub" style="margin-top:10px">Running unit tests on the merged result…</div>':m.edit?`<div class="acts"><button class="b pri" data-mg="apply">Apply my resolution</button><button class="b" data-mg="cancel">Cancel</button></div>`:m.st==='failed'?`<div class="ask"><b>Unit tests failed after that choice</b>The merged result is not safe to continue with.<div class="acts"><button class="b pri" data-mg="retryres">Try a different resolution</button><button class="b rj" data-mg="rb">Roll back to last good</button></div></div>`:`<div class="acts"><button class="b ok" data-mg="agent">Accept agent resolution</button><button class="b" data-mg="edit">Edit resolution</button><button class="b" data-mg="ours">Keep only ${esc(c.o)}</button><button class="b" data-mg="theirs">Keep only ${esc(c.t)}</button><button class="b rj" data-mg="rb">Abort and roll back</button></div>`}</div>`}
const cps=S.cps.map((p,i)=>`<div class="mrow"><span class="mi">${i===S.cps.length-1?'★':''}</span><span><code>${p.sha}</code> ${esc(p.label)} <span class="sub">· ${esc(p.tests)}</span>${i===S.cps.length-1?' <span class="tag pass">last known good</span>':''}</span></div>`).join('');
const rb=m.confirm?`<div class="ask"><b>Roll back to ${best.sha}?</b>${m.st==='resolved'?'This discards the merge result and the checkpoint created after it. Feature branches are kept and system tests restart.':'This discards the merge attempt on integration/release-1. Feature branches are kept.'}<div class="acts"><button class="b rj" data-mg="rbyes">Yes, roll back</button><button class="b" data-mg="rbno">Cancel</button></div></div>`:'';
return `<div class="card wrap"><div class="row"><h3>Integration merge</h3><span class="tag ${tagc}">${stt}</span></div><div class="sub" style="margin:4px 0 8px">Agent 4 merges the reviewed branches into <code>integration/release-1</code> in order. Conflicts stop the run and wait for you.</div>${log||'<div class="sub">The merge starts when every branch has passed review.</div>'}${conf}${m.st==='rolledback'?'<div class="acts"><button class="b pri" data-mg="retry">Retry the merge</button></div>':''}<div style="margin-top:14px"><h3 style="font-size:14px">Known-good checkpoints</h3><div class="sub" style="margin:2px 0 6px">Rollback returns the integration branch to the latest checkpoint where every test was green.</div>${cps}</div>${rb}${m.st!=='idle'&&m.st!=='merging'&&m.st!=='rolledback'&&!m.confirm&&m.st!=='conflict'&&m.st!=='failed'?`<div class="acts"><button class="b rj" data-mg="rb">Roll back to last good</button></div>`:''}</div>`}
const clock=()=>new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false});
const logE=t=>{S.log.push({tm:clock(),t})};
const HRUNS=[
{id:'r2',n:2,title:'Run 2 · BRD v2',when:'24 Nov 2026, 11:05',by:'A. Kapoor',st:'Completed through Design',und:93,conf:87,
brd:'Request Approval Portal, version 2. Adds a second approval level above the spend limit, a full audit trail and a masked CSV export for Finance. Staff raise spend and access requests from the web portal and from mobile browsers. Roles are Requester, Approver, Finance and Auditor. The portal must be live before the Q2 audit.',
qa:[{q:'Who approves requests above the spend limit, and what is the limit?',a:'The cost-centre owner first, then Finance. The limit is 5,000 EUR and Finance can change it.'},{q:'Which user groups need access besides requesters and approvers?',a:'Finance and Internal Audit, read-only for Audit.'},{q:'Which systems must this integrate with?',a:'Single sign-on and the cost-centre directory. No finance ledger in release 1.'},{q:'What does success look like for the first release?',a:'Median approval time under 2 working days and audit evidence produced in hours, not days.'}],
out:['Business requirements: 4 sections approved','Scope document approved','User stories: 3 approved','Acceptance criteria: 9 scenarios approved','Design approved, 1 open question on tablet layout'],
ev:[['11:05','BRD v2 submitted (214 words)'],['11:07','Agent 1 asked 4 clarifying questions'],['11:15','All 4 questions answered, understanding 93%'],['11:22','Business requirements drafted, 4 sections approved'],['11:41','Scope document approved after one edit'],['12:10','User stories and acceptance criteria approved'],['12:48','Design stage approved, run paused before Build']]},
{id:'r1',n:1,title:'Run 1 · BRD v1',when:'03 Nov 2026, 10:12',by:'R. Menon',st:'Superseded',und:71,conf:74,
brd:'Request Approval Portal, version 1. Staff raise spend requests by web form and a single manager approves them. Status is visible to the requester. No audit requirements were stated.',
qa:[{q:'Who approves requests above the spend limit, and what is the limit?',a:'The manager approves everything for now.'},{q:'Which user groups need access besides requesters and approvers?',a:'Skipped'},{q:'Which systems must this integrate with?',a:'Skipped'}],
out:['Business requirements: 3 sections approved','Run stopped at Scope: BRD was replaced by v2'],
ev:[['10:12','BRD v1 submitted (96 words)'],['10:14','Agent 1 asked 3 clarifying questions'],['10:20','1 answered, 2 skipped, understanding 71%'],['10:31','Business requirements drafted, 3 sections approved'],['10:58','Run stopped: Finance asked for a second approval level']]}];
function curRun(){return{id:'cur',n:3,title:'Run 3 · current',when:S.t0,by:'You',st:S.brd?(stepDone('release')?'Completed':'In progress'):'Waiting for your BRD',und:S.brd?und():0,brd:S.brd||'',qa:S.qa,conf:S.done.length?allConf():0,out:[S.done.length+' of '+STEPS.length+' stages approved'].concat(S.done.map(id=>'Approved: '+STEPS.find(s=>s.id===id).n)),ev:S.log.map(x=>[x.tm,x.t])}}
function histView(){const rs=[curRun(),...HRUNS],r=rs.find(x=>x.id===(S.hr||'cur'))||rs[0],tc=x=>/^Completed/.test(x)?'pass':x==='Superseded'?'deferred':'';
const list=rs.map(x=>`<button class="run ${x.id===r.id?'on':''}" data-hrun="${x.id}"><b>${esc(x.title)}</b><span class="sub">${esc(x.when)}</span><span class="tag ${tc(x.st)}">${esc(x.st)}</span></button>`).join('');
const qa=r.qa.length?r.qa.map(x=>`<div class="qa"><b>${esc(x.q)}</b><div>${esc(x.a)}</div></div>`).join(''):'<div class="sub">No questions answered yet.</div>';
const ev=r.ev.length?`<div class="why"><ol>${r.ev.map(x=>`<li><time>${esc(x[0])}</time><span>${esc(x[1])}</span></li>`).join('')}</ol></div>`:'<div class="sub">No activity yet.</div>';
const act=r.id==='cur'?'':S.hc===r.id?`<div class="ask"><b>Start a new run from this BRD?</b>This restarts the journey for the current run and puts this BRD in the chat box.<div class="acts"><button class="b pri" data-hgo="${r.id}">Yes, start a new run</button><button class="b" data-hrun="${r.id}">Cancel</button></div></div>`:`<div class="acts"><button class="b" data-hstart="${r.id}">Use this BRD as a starting point</button></div>`;
return head('BRD run history',AG[1],'Every time the BRD process ran for this project: what was submitted, what the agent asked, and what came out. Runs 1 and 2 are sample data.')+`<div class="hgrid"><div class="runs">${list}</div><div><div class="row"><h3 style="font-size:20px">${esc(r.title)}</h3><span class="tag ${tc(r.st)}">${esc(r.st)}</span></div><div class="sub">Started ${esc(r.when)} by ${esc(r.by)}</div>${r.und?cfRow(r.und,'Agent understanding of the BRD'):''}<div class="hst"><div><b>${r.qa.length}</b><span>questions answered</span></div><div><b>${r.conf?r.conf+'%':'n/a'}</b><span>average confidence</span></div><div><b>${r.ev.length}</b><span>activity events</span></div></div><h3 class="hh">BRD submitted</h3><div class="body">${esc(r.brd||'Nothing submitted yet.')}</div><h3 class="hh">Clarifications</h3>${qa}<h3 class="hh">Outcome</h3>${r.out.map(x=>`<div class="mrow ok"><span class="mi">${CHK}</span><span>${esc(x)}</span></div>`).join('')}<h3 class="hh">Activity</h3>${ev}${act}</div></div>`}
function nav(){$('#nav').innerHTML=`<button data-set class="setb ${S.set===true?'on':''}">${GEAR}Project settings</button><button data-hist class="setb ${S.set==='hist'?'on':''}">${HIC}BRD run history</button>`+[1,2,3,4,5].map(a=>{const{ss,d}=agStats(a),on=!S.set&&STEPS[S.cur].a===a;
return `<div class="grp ${on?'on':''}"><div class="gh"><span class="rn">${ROM[a]}</span><span class="gn">${AGN[a]}</span><span class="gc">${d}/${ss.length}</span></div><div class="bar"><i style="width:${d/ss.length*100}%"></i></div>${ss.map(({s,i})=>`<button data-go="${i}" ${reach(i)?'':'disabled'} class="st ${S.cur===i&&!S.set?'on':''}" ${S.cur===i&&!S.set?'aria-current="step"':''}><span class="dot ${stepDone(s.id)?'done':S.cur===i?'cur':''}">${stepDone(s.id)?CHK:''}</span>${s.n}</button>`).join('')}</div>`}).join('')}
function flow(){$('#flow').innerHTML=[1,2,3,4,5].map(a=>{const{ss,d}=agStats(a),all=d===ss.length,cur=STEPS[S.cur].a===a&&!all,tgt=(ss.find(x=>!stepDone(x.s.id)&&reach(x.i))||ss.find(x=>reach(x.i))||ss[0]).i,p=Math.round(d/ss.length*100);
return (a>1?`<span class="lnk ${agStats(a-1).d===agStats(a-1).ss.length?'done':''}"></span>`:'')+`<button class="ag ${all?'done':cur?'cur':''}" data-go="${tgt}" ${reach(ss[0].i)?'':'disabled'}><span class="ring" style="--p:${p}%"><span>${all?CHK.replace('<svg','<svg width="16" height="16"'):a}</span></span><span><b>${AGN[a]}</b><small>${all?'Done':cur?(d?d+' of '+ss.length+' stages':'Working with you'):d?d+' of '+ss.length+' stages':'Waiting'}</small></span></button>`}).join('')}
const lv=c=>c>=85?['hi','High']:c>=70?['med','Medium']:['low','Low'];
function cfRow(c,label){const[k,l]=lv(c);return `<div class="cf ${k}"><span>${label}</span><span class="m"><i style="width:${c}%"></i></span><b>${c}%</b><span class="lv">${l}</span></div>`}
const WK=['req','scope','stories','ac','scope2','design','build'];
const STAGE_STEPS={
req:[['Reader','Reading the BRD and your clarification answers','Cross-referencing your answers with the BRD'],['Analyst','Comparing with similar tools and the existing API spec','Looking for gaps and overlaps'],['Drafter','Drafting four sections from the findings','Competitors, requirements, guardrails, pain points'],['Verifier','Stitching the sections together and checking for conflicts','Scoring confidence for each section']],
stories:[['Reader','Reading the approved business requirements','Mapping BR-1 to BR-6 to personas'],['Drafter','Splitting requirements into user stories','One story per persona and outcome'],['Analyst','Checking each story is independent and estimable','Sizing in story points'],['Verifier','Scoring confidence and listing open questions','Flagging anything that needs your input']],
ac:[['Reader','Reading the approved user stories','Pulling out rules and edge cases'],['Drafter','Writing Given/When/Then scenarios','Happy path, validation, permissions'],['Analyst','Checking scenarios against the guardrails','Looking for gaps and contradictions'],['Verifier','Scoring confidence per scenario','Flagging scenarios that need your input']],
scope:[['Reader','Reading the approved requirements and guardrails','Collecting everything that was approved'],['Analyst','Separating in scope from out of scope','Using the BRD and your answers'],['Drafter','Drafting the scope document','Assumptions and exclusions'],['Verifier','Checking the scope against every business requirement','Scoring confidence']],
scope2:[['Reader','Reading the approved stories and acceptance criteria','Collecting every rule and edge case that was added'],['Analyst','Comparing them with the first scope document','Finding additions and anything that now falls outside'],['Drafter','Updating what is in scope and out of scope','Adding the rules and exclusions that surfaced'],['Verifier','Summarising the changes and the effort','Scoring confidence']],
design:[['Reader','Reading approved stories and non-functional needs','Performance, access, availability'],['Designer','Sketching the request form and tracker','Using the Acme Design System'],['Architect','Drafting the architecture and data flow','Services, queue and database'],['Verifier','Checking the design against every guardrail','Scoring confidence']],
build:[['Planner','Planning one branch per approved story','Following your feature branch pattern'],['Builder','Implementing each story on its own branch','Lint and type checks on every commit'],['Tester','Writing unit tests for every acceptance scenario','Measuring coverage against the 80% target'],['Verifier','Reviewing each branch for unrelated changes','Scoring confidence']]};
const stageList=id=>(id==='ac'?S.items.ac:S.items[id])||[];
const avgC=l=>l.length?Math.round(l.reduce((a,i)=>a+i.c,0)/l.length):0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function startWork(id){S.work[id]={i:0};const SS=S;(async()=>{for(let i=0;i<STAGE_STEPS[id].length;i++){await sleep(800);if(SS!==S)return;S.work[id].i=i+1;render()}await sleep(500);if(SS!==S)return;S.ran[id]=1;render()})()}
function workView(st){const ss=STAGE_STEPS[st.id],w=S.work[st.id]||{i:0},fin=avgC(stageList(st.id).filter(i=>i.s!=='rejected')),now=Math.round(fin*Math.min(w.i,ss.length)/ss.length);
return head(st.n,AG[st.a],'The agent is working. Watch how it reads, reasons and stitches the sections together before you review them.')+`<div style="margin-top:16px">${ss.map((s,j)=>{const k=j<w.i?'done':j===w.i?'run':'wait';return `<div class="wr ${k}"><span class="wi">${k==='done'?CHK:k==='run'?'<i class="spin"></i>':''}</span><div><div><b>${s[0]}</b> · ${s[1]}</div><div class="sub">${k==='wait'?'Waiting':s[2]}</div></div></div>`}).join('')}</div><div style="margin-top:14px">${cfRow(now,'Confidence so far')}</div><div class="foot"><span class="sub">${w.i>=ss.length?'Finishing up…':'Step '+Math.min(w.i+1,ss.length)+' of '+ss.length}</span><button class="b" data-skipw>Skip to the result</button></div>`}
function whyBlock(it){return `<div class="why"><ol>${it.why.map(x=>{const[tm,tx]=x.split('|');return `<li><time>${esc(tm)}</time><span>${esc(tx)}</span></li>`}).join('')}</ol><div class="src">${it.src.map(s=>`<span>${esc(s)}</span>`).join('')}</div></div>`}
function wire(){return `<div class="wire"><b>Request form</b><div>Title ▭▭▭▭▭▭</div><div>Cost centre ▾ &nbsp; Amount ▭▭</div><div>Attachments ⬆ drop files</div><div style="text-align:right">[ Submit request ]</div></div><div class="wire"><b>Status tracker</b><div>● Submitted · 2 Mar · Asha</div><div>● Manager review · pending</div><div>○ Finance approval</div></div>`}
function itemCard(k,it,n){const e=S.ed===it.id,ed=S.edit===it.id,open=S.why[it.id],fin=it.s==='approved'||it.s==='rejected';
return `<div class="it ${it.s}" id="i-${it.id}">${it.s==='pending'||it.s==='refining'?`<label class="bx pick"><input type="checkbox" data-sel="${it.id}" ${S.sel[it.id]?'checked':''} aria-label="Select ${esc(it.t)}"><span>${CHK}</span></label>`:`<span class="bx">${it.s==='approved'?CHK:it.s==='rejected'?XX:''}</span>`}<span class="num">${n+1}</span><div><div class="ih"><h3>${esc(it.t)}</h3><span class="tags">${it.edited?'<span class="tag">edited by you</span>':''}<span class="tag ${it.s}">${it.s==='refining'?'refining…':it.s} · v${it.v}</span></span></div>${cfRow(it.c,'Agent confidence')}${ed?`<textarea id="ed" class="edt" aria-label="Edit text">${esc(it.b)}</textarea><div class="acts"><button class="b pri" data-saveed="${it.id}">Save my edits</button><button class="b" data-canceled>Cancel</button></div>`:`<div class="body">${esc(it.b)}</div>${it.wire?wire():''}`}${it.note?`<div class="note">Last feedback: ${esc(it.note)}</div>`:''}${it.q&&!fin?`<div class="ask"><b>Agent needs clarification</b>${esc(it.q)}<div><button class="b pri" data-chatopen="${it.id}">Answer in chat</button></div></div>`:''}${open?whyBlock(it):''}${e?`<textarea id="fb" style="margin-top:10px" aria-label="Feedback" placeholder="What should change?"></textarea><div class="acts"><button class="b pri" data-send="${k}|${it.id}">Send to agent</button><button class="b" data-cancel>Cancel</button></div>`:`<div class="acts">${!fin&&!ed?`<button class="b ok" data-dec="${k}|${it.id}|approved">Approve</button><button class="b" data-edit="${it.id}">Edit</button><button class="b rf" data-ref="${it.id}">Refine</button>${it.rj?`<button class="b rj" data-dec="${k}|${it.id}|rejected">Reject</button>`:''}<button class="b gh" data-chatopen="${it.id}">Ask agent</button>`:''}${it.s!=='pending'&&it.s!=='refining'?`<button class="b" data-dec="${k}|${it.id}|pending">Undo</button>`:''}<button class="b gh" data-why="${it.id}">${open?'Hide':'Show'} how the agent got here</button></div>`}</div></div>`}
function acGroups(list){return [...new Set(list.map(i=>i.g))].map(g=>{const u=S.items.stories.find(s=>s.g===g);return `<section class="grp-ac"><div class="ctx"><div class="row"><h3>${esc(u.t)}</h3><span class="tag">User story · ${u.s}</span></div><div class="body">${esc(u.b.split('\n\n')[0])}</div></div><div class="kids">${list.filter(i=>i.g===g).map((x,j)=>itemCard('ac',x,j)).join('')}</div></section>`}).join('')}
function itemsView(st){const k=st.id,list=k==='ac'?S.items.ac.filter(a=>S.items.stories.find(s=>s.g===a.g).s!=='rejected'):S.items[k],miss=k==='ac'&&S.items.stories.some(s=>s.s!=='rejected'&&!S.items.ac.some(a=>a.g===s.g&&a.s!=='rejected')),pend=list.filter(i=>i.s==='pending'||i.s==='refining').length,allRej=list.every(i=>i.s==='rejected'),dec=list.length-pend,lv_=list.filter(i=>i.s!=='rejected'),need=lv_.filter(i=>i.q).length,pl=list.filter(i=>i.s==='pending'||i.s==='refining'),nsel=pl.filter(i=>S.sel[i.id]).length;
return head(st.n,AG[st.a],'Review what the agent drafted. Approve, edit the text yourself, refine it with feedback, or chat with the agent when it needs more context.'+(['stories','ac','build'].includes(st.id)?' User stories, acceptance criteria and unit tests can also be rejected, and are then dropped from the rest of the journey.':''))+`<div class="sumrow">${cfRow(avgC(lv_),'Stage confidence')}<span class="sub">${need?need+' section(s) need your input':'No open questions from the agent'}</span></div><div class="row" style="padding:10px 0 0"><label class="selall"><input type="checkbox" data-selall="${k}" ${nsel&&nsel===pl.length?'checked':''} ${pl.length?'':'disabled'}><span>Select all pending</span></label><span class="sub">${dec} of ${list.length} decided${nsel?' · '+nsel+' selected':''}</span><span class="acts" style="margin:0"><button class="b ok" data-appsel="${k}" ${nsel?'':'disabled'}>Approve selected${nsel?' ('+nsel+')':''}</button>${pend?`<button class="b gh" data-all="${k}">Approve all without open questions</button>`:''}</span></div>${k==='ac'?acGroups(list):list.map((x,j)=>itemCard(k,x,j)).join('')}<div class="foot"><span class="sub">${pend?pend+' section(s) awaiting your decision':allRej||miss?(k==='stories'?'At least one user story is needed to continue':'Every user story needs at least one acceptance criterion'):'All sections decided'}</span><button class="b pri" data-next ${pend||allRej||miss?'disabled':''}>${stepDone(k)?'Continue':'Approve stage and continue'}</button></div>`}
function laneView(l){const last=[...l.run].reverse().find(r=>r.r==='fail');
return `<div class="lane" data-lane="${l.id}"><div class="nm">${esc(l.n)}<span class="tag ${l.st}">${l.st==='idle'?'waiting':l.st}</span></div>${l.run.map((r,i)=>(i?'<span class="arrow">›</span>':'')+`<span class="chip ${r.r}">Cycle ${r.n} · ${r.r} · ${r.c}% sure</span>`).join('')}${l.st==='escalated'?'<span class="arrow">›</span><span class="chip fail">3 failed loops, needs you</span>':''}</div>${last&&l.st!=='pass'?`<div class="evd">Evidence, cycle ${last.n} (agent is ${last.c}% sure this is a real defect):\n${esc(evid(l))}<div class="shot">screenshot-${l.id}-cycle${last.n}.png</div></div>`:''}${l.st==='escalated'?`<div class="row evd" style="justify-content:flex-start">${l.kind==='sys'?`<span class="sub">Bug triage:</span><button class="b pri" data-tri="${l.id}|fix">Fix (human builds)</button><button class="b rf" data-tri="${l.id}|defer">Defer to known defects</button><button class="b" data-tri="${l.id}|nobug">Not a bug</button>`:`<button class="b pri" data-tri="${l.id}|fix">I committed a fix, restart review</button>`}</div>`:''}`}
function evid(l){return l.kind==='sys'?'Load profile: 500 virtual users, 2 minute ramp, 5 minute hold, 70% reads and 30% writes.\nTarget: p95 under 2 s on /requests.\nResult: p95 3.4 s, p99 5.1 s. About 60% of the slow time is spent in the audit-log insert.\nSuggested fix: batch the audit writes or move them to the queue.':'Repro steps:\n1. Sign in as a requester.\n2. Open New request and fill every required field.\n3. Attach a 6 MB PDF and press Submit.\nExpected: the request is saved as Pending with a reference number.\nActual: HTTP 500 from POST /requests and nothing is saved. The stack trace points to the attachment size check in the upload service.\nSent back to Agent 3 with the log excerpt and a failing test.'}
function reviewView(){lanesInit();const sd=S.lanes.filter(l=>l.kind==='story').every(settled),all=S.lanes.every(settled),esc_=S.lanes.filter(l=>l.st==='escalated').length;
return head('Review loops and system tests',AG[4],'Agent 4 checks each branch against acceptance criteria and unit tests. Cycles run automatically. A failure goes back to Agent 3 with evidence, and the branch is retested until it passes or fails three times in a row. Then the run stops and waits for you. Each percentage is how sure Agent 4 is of that verdict.')+`${esc_?`<div class="done-banner" style="background:var(--badbg);color:var(--bad)">${esc_} lane(s) failed three loops in a row and need your decision.</div>`:''}<div class="card wrap" style="margin-top:16px"><h3>Feature branches</h3>${S.lanes.filter(l=>l.kind==='story').map(laneView).join('')||'<div class="sub">No branches to review.</div>'}</div>${mergeView(sd)}<div class="card wrap"><div class="row"><h3>System tests</h3>${sd&&mergeOk()?'':'<span class="tag">Unlocks when every branch passes and the merge is clean</span>'}</div>${S.lanes.filter(l=>l.kind==='sys').map(laneView).join('')}</div><div class="foot"><button class="b" data-run ${S.auto||mgWait()?'disabled':''}>${S.auto?'Running automatically…':mgWait()?'Waiting for your merge decision':S.lanes.some(l=>l.st==='idle')?'Resume automated review':'Review complete'}</button><button class="b pri" data-next ${all?'':'disabled'}>Continue to demo</button></div>`}
const PIPE=['Build','Unit tests','Security scan','Deploy to staging','Smoke tests'],PC={'Build':98,'Unit tests':96,'Security scan':91,'Deploy to staging':94,'Smoke tests':93};
function allConf(){return avgC(['req','scope','stories','ac','scope2','design','build'].flatMap(k=>(S.items[k]||[]).filter(i=>i.s!=='rejected')))}
function releaseView(){const ok=S.rel.length>=PIPE.length,prod=S.rel.includes('Prod'),rd=allConf();
return head('Demo and deploy',AG[5],'Agent 5 runs the pipeline. You approve the production release after the demo.')+`<div class="card" style="margin-top:16px"><h3>Release readiness</h3><div class="sub" style="margin:4px 0 6px">Average of the agents' confidence across every approved section, plus the review results.</div>${cfRow(rd,'Agent 5 readiness')}<div class="sub" style="margin-top:6px">${rd>=85?'Agent 5 recommends releasing once the pipeline passes.':'Agent 5 suggests a closer look at low-confidence sections before releasing.'}</div></div><div class="card"><h3>Demo</h3><div class="wire" style="max-width:none"><b>Staging preview</b><div>Submit request → Approve → Track status</div><div class="sub">Embed the staging URL here.</div></div></div><div class="card"><h3>Pipeline</h3><div class="pipe" style="margin-top:12px">${PIPE.map(p=>`<span class="stg ${S.rel.includes(p)?'pass':''}">${S.rel.includes(p)?CHK:''}${p}${S.rel.includes(p)?' · '+PC[p]+'%':''}</span><span class="lnk"></span>`).join('')}<span class="stg ${prod?'pass':''}">${prod?CHK:''}Production</span></div><div class="acts" style="margin-top:16px"><button class="b pri" data-pipe ${ok||S.piping?'disabled':''}>${S.piping?'Running…':'Run pipeline'}</button><button class="b ok" data-prod ${ok&&!prod?'':'disabled'}>Approve demo and deploy to production</button></div>${prod?'<div class="done-banner"><b>Deployed.</b> Every stage passed and release notes are ready in Artifacts.</div>':''}</div>`}
function md(k){const st=STEPS.find(s=>s.id===k);if(k==='brd')return '# BRD and clarifications\n\n## BRD\n\n'+(S.brd||'')+'\n\n## Clarifications\n\n'+S.qa.map(x=>`**Q:** ${x.q}\n\n**A:** ${x.a}\n`).join('\n')+'\n';if(k==='release')return '# Release notes\n\nPipeline passed. Production release approved by HITL.\n';if(k==='review'){return '# Review report\n\n'+S.lanes.map(l=>`## ${l.n}\nResult: ${l.st}\nCycles: ${l.run.map(r=>r.r).join(', ')||'none'}\n`).join('\n')+'\n## Integration merge\nStatus: '+S.mg.st+'\n'+S.mg.log.map(x=>'- '+x.t).join('\n')+'\n'}
return `# ${st.n}\n\n`+S.items[k].map(i=>`## ${i.t} (v${i.v}, ${i.s}, agent confidence ${i.c}%)\n\n${i.b}\n`).join('\n')}
const FILES=STEPS.map(s=>({k:s.id,f:s.f,n:s.n}));FILES.push({k:'defects',f:'known-defects.md',n:'Known defects'});
const ready=a=>a.k==='defects'?stepDone('review'):stepDone(a.k)||(a.k==='release'&&S.rel.includes('Prod'));
function artsView(){const n=FILES.filter(ready).length;return `<div class="card" id="artcard"><div class="row"><h3>Artifacts</h3><span class="gc">${n}/${FILES.length}</span></div><div class="sub" style="margin:4px 0 8px">Saved at the end of each stage.</div>${FILES.map(a=>{const r=ready(a);return `<div class="art"><span class="fn"><span class="fi ${r?'ok':''}">${r?CHK:DOC}</span><span>${a.f}</span></span><button class="b" data-dl="${a.k}" ${r?'':'disabled'}>View</button></div>`}).join('')}</div>`}
function text(k){return k==='defects'?'# Known defects\n\n'+(S.lanes.filter(l=>l.st==='deferred').map(l=>`- ${l.n}: ${evid(l)}`).join('\n')||'None.')+'\n':md(k)}
let lastFocus;function openArt(k){const a=FILES.find(x=>x.k===k);lastFocus=root.ownerDocument.activeElement;$('#mt').textContent=a.f;$('#mb').textContent=text(k);$('#ov').classList.add('show');$('#cl').focus()}
function closeArt(){$('#ov').classList.remove('show');if(lastFocus&&lastFocus.focus)lastFocus.focus()}
let lastView='';
function render(){if(!root.isConnected)return;const st=STEPS[S.cur];if(st.id==='ac')acItems();if(st.id==='scope2')scope2Items();if(st.id==='build')buildItems();
if(st.id==='review'&&!S.started){S.started=1;setTimeout(auto,600)}
nav();flow();$('#pname').textContent=S.proj.name||'Untitled project';$('#prog').textContent=S.done.length+' of '+STEPS.length+' stages done · now: '+(S.set==='hist'?'BRD history':S.set?'Project settings':st.n);
const isw=!S.set&&WK.includes(st.id)&&!S.ran[st.id];if(isw&&!S.work[st.id])startWork(st.id);const view=S.set?'set'+S.set:st.id+(isw?'-w':''),m=$('#main');m.innerHTML=S.set==='hist'?histView():S.set?setView():st.id==='brd'?brdView():st.id==='review'?reviewView():st.id==='release'?releaseView():isw?workView(st):itemsView(st);if(view!==lastView){m.classList.remove('fresh');void m.offsetWidth;m.classList.add('fresh');lastView=view}
$('#arts').innerHTML=artsView();const c=$('#chat');if(c)c.scrollTop=c.scrollHeight}
function round(){lanesInit();const sd=S.lanes.filter(l=>l.kind==='story').every(settled);let moved=false;S.lanes.forEach(l=>{if(l.st!=='idle'||(l.kind==='sys'&&(!sd||!mergeOk())))return;moved=true;const n=l.run.length+1;if(l.plan>0){l.plan--;l.run.push({n,r:'fail',c:82+n*3});l.con++;if(l.con>=3)l.st='escalated'}else{l.run.push({n,r:'pass',c:94});l.st='pass'}});return moved}
async function auto(){if(S.auto)return;S.auto=true;render();while(STEPS[S.cur].id==='review'&&(round()||await mergeStep())){await api.runReview();render();await new Promise(r=>setTimeout(r,800))}S.auto=false;render()}
function findItem(id){for(const k in S.items){const it=S.items[k].find(i=>i.id===id);if(it)return{k,it}}}
function openCC(id){const f=findItem(id);if(!f)return;const it=f.it;if(!it.chat.length)it.chat.push({r:'a',t:it.q?'I need a bit more context on this section. '+it.q:'Ask me anything about this section, or give me extra context and I will fold it into the text.'});S.cc=id;S.cdraft='';renderDrawer();const x=$('#cmsg');if(x)x.focus()}
function closeCC(){S.cc=null;renderDrawer()}
function renderDrawer(){const d=$('#dr');if(!S.cc){d.classList.remove('show');d.innerHTML='';return}const f=findItem(S.cc);if(!f){S.cc=null;return renderDrawer()}const it=f.it;
d.innerHTML=`<div class="dh"><div class="row"><h3 style="font-size:18px">${esc(it.t)}</h3><button class="b" data-cclose>Close</button></div><div class="sub" style="margin:2px 0 8px">Chat with the agent about this section</div>${cfRow(it.c,'Agent confidence')}${it.q?`<div class="ask" style="margin-bottom:0"><b>Open question</b>${esc(it.q)}</div>`:''}</div><div class="db"><div class="chat" id="cchat" style="max-height:none">${it.chat.map(x=>`<div class="msg ${x.r}">${esc(x.t)}</div>`).join('')}${S.ctyping?'<div class="msg t">Agent is thinking…</div>':''}</div></div><div class="df"><div class="comp"><textarea id="cmsg" aria-label="Message to the agent" placeholder="${it.q?'Answer the question or add context…':'Type a question or extra context…'}">${esc(S.cdraft)}</textarea><div class="row" style="margin-top:6px"><span class="sub">Enter to send</span><button class="b pri" data-csend ${S.ctyping?'disabled':''}>Send</button></div></div></div>`;
d.classList.add('show');const c=$('#cchat');if(c)c.scrollTop=c.scrollHeight}
async function sendCC(){const txt=S.cdraft.trim();if(!txt||S.ctyping)return;const f=findItem(S.cc),it=f.it,SS=S;it.chat.push({r:'u',t:txt});S.cdraft='';S.ctyping=true;renderDrawer();await sleep(1100);if(SS!==S)return;S.ctyping=false;const old=it.c;
if(it.q){it.c=Math.min(97,it.c+11);it.b+='\n\nClarified with you: '+txt;it.q='';it.v++;it.why.push('now|Received your clarification, updated the text and re-scored');it.chat.push({r:'a',t:`Thanks, that settles it. I added your answer to the section (now v${it.v}) and raised my confidence from ${old}% to ${it.c}%. Review the change and approve when you are happy.`});toast('Agent updated the section and is now '+it.c+'% confident',true)}
else{it.c=Math.min(97,it.c+2);it.b+='\n\nAdditional context from you: '+txt;it.v++;it.why.push('now|Added your context to the section');it.chat.push({r:'a',t:`Noted. I added that as context (now v${it.v}). If you want me to rewrite the section around it, close this chat and use Refine.`})}
render();renderDrawer();const x=$('#cmsg');if(x)x.focus()}
let tt;function toast(m,ok){const t=$('#toast');t.textContent=m;t.classList.toggle('ok',!!ok);t.classList.add('show');clearTimeout(tt);tt=setTimeout(()=>t.classList.remove('show'),3500)}
function setBrand(b,save){const R=root.ownerDocument.documentElement;if(b==='blue')R.setAttribute('data-brand','blue');else R.removeAttribute('data-brand');root.querySelectorAll('.seg button').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.brand===(b==='blue'?'blue':'forest'))));if(save){try{localStorage.setItem('rc-brand',b)}catch(_){}}}

function onInput(e){const t=e.target;if(t.id==='msg')S.draft=t.value;else if(t.id==='cmsg')S.cdraft=t.value;else if(t.dataset&&t.dataset.fld){S.proj[t.dataset.fld]=t.value;if(t.dataset.fld==='name')$('#pname').textContent=t.value||'Untitled project'}}
async function onChange(e){const t=e.target;if(t.dataset&&t.dataset.sel!==undefined){S.sel[t.dataset.sel]=t.checked;render();return}if(t.dataset&&t.dataset.selall){for(const it of stageList(t.dataset.selall))if(it.s==='pending'||it.s==='refining')S.sel[it.id]=t.checked;render();return}if(t.id==='file'&&t.files[0]){const f=t.files[0];let text='';if(/\.(txt|md|csv|json)$/i.test(f.name))text=await f.text();S.pendingFile={name:f.name,text};render()}else if(t.id==='afile'){S.proj.artifacts.push(...[...t.files].map(f=>f.name));render()}}
function onKeydown(e){if(e.key==='Escape'&&$('#ov').classList.contains('show')){closeArt();return}if(e.key==='Escape'&&S.cc){closeCC();return}if(e.target.id==='cmsg'&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendCC();return}if(e.target.id==='msg'&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();const b=root.querySelector('[data-chat]');if(b&&!b.disabled)b.click()}}
async function onClick(e){const t=e.target.closest('button');if(!t)return;const d=t.dataset,st=STEPS[S.cur];
if(t.id==='reset'){init();lastView='';render();renderDrawer();toast('Journey restarted',true);return}
if(t.id==='cl'){closeArt();return}
if(t.id==='cp'){try{await navigator.clipboard.writeText($('#mb').textContent);toast('Markdown copied',true)}catch(_){toast('Copy was blocked. Select the text and copy it instead.')}return}
if(t.id==='toset'){S.set=true;render();root.scrollIntoView({behavior:'smooth',block:'start'});return}
if(t.id==='jump'){S.set=false;let i=STEPS.findIndex(s=>!stepDone(s.id));S.cur=i<0?STEPS.length-1:i;render();$('#main').scrollIntoView({behavior:'smooth',block:'start'});return}
if(t.id==='openarts'){const c=$('#artcard');c.scrollIntoView({behavior:'smooth',block:'center'});return}
if(d.brand){setBrand(d.brand,true);return}if('hist' in d||t.id==='hist'){S.set='hist';S.hc=null;render();root.scrollIntoView({behavior:'smooth',block:'start'});return}if(d.hrun){S.hr=d.hrun;S.hc=null;render();return}if(d.hstart){S.hc=d.hstart;render();return}if(d.hgo){const r=HRUNS.find(x=>x.id===d.hgo);init();S.draft=r.brd;S.set=false;lastView='';render();toast('Started a new run. Press Send to submit the BRD.',true);return}if(d.appsel){const k=d.appsel,L=stageList(k).filter(i=>S.sel[i.id]&&(i.s==='pending'||i.s==='refining'));let q=0;for(const it of L){it.s='approved';if(it.q)q++;logE('Approved: '+it.t);await api.decide(k,it.id,'approved');delete S.sel[it.id]}toast('Approved '+L.length+' selected section(s)'+(q?'. '+q+' had open questions, so check them.':''),true);render();return}if(d.mg){await mgAction(d.mg);return}if(d.chatopen){openCC(d.chatopen);return}if('cclose' in d){closeCC();return}if('csend' in d){await sendCC();return}
if(d.why){S.why[d.why]=!S.why[d.why];render();return}
if(d.edit){S.edit=d.edit;S.ed=null;render();const x=$('#ed');if(x)x.focus();return}
if('canceled' in d){S.edit=null;render();return}
if(d.saveed){const x=$('#ed').value.trim();if(!x)return;const f=findItem(d.saveed),it=f.it;it.b=x;it.v++;it.edited=true;logE('Edited: '+it.t);it.why.push('now|You edited this section');S.edit=null;toast('Your edits are saved as v'+it.v,true);render();return}
if('skipw' in d){S.ran[st.id]=1;render();return}
if(d.go!==undefined){S.cur=+d.go;S.set=false}else if('set' in d){S.set=true}else if(d.chat){await sendChat(d.chat);return}else if('skipq' in d){S.clear=true;logE('Skipped the remaining questions');S.chat.push({r:'a',t:'Understood. I will draft the requirements with what I have and flag the open points.'})}else if('savep' in d){
  if(/^https?:\/\/.+/.test(S.proj.repo||'')){
    try{
      const r=await callAgent({action:'set_repo_url',repo_url:S.proj.repo});
      toast(r&&r.ok?'Project details saved. Build will clone '+S.proj.repo+' for this feature.':'Saved locally, but the agent could not be told about the repo: '+(r&&r.error||'unknown error'),r&&r.ok);
    }catch(e){toast('Saved locally, but could not reach the agent: '+(e&&e.message||e))}
  }else toast('Project details saved',true);
  return
}else if(d.rmart){S.proj.artifacts.splice(+d.rmart,1)}
else if(d.dec){const[k,id,v]=d.dec.split('|');const it=S.items[k].find(i=>i.id===id);it.s=v;if(v==='approved')logE('Approved: '+it.t);if(v==='rejected')toast('Rejected "'+it.t+'". It will be left out of the rest of the journey.');if(v==='rejected')regen(k,it);await api.decide(k,id,v)}
else if(d.all){const k=d.all;let a=0,h=0;for(const it of S.items[k])if(it.s==='pending'){if(it.q){h++;continue}it.s='approved';a++;await api.decide(k,it.id,'approved')}toast(h?'Approved '+a+'. '+h+' section(s) have open questions for you.':'Approved '+a+' section(s)',true)}
else if(d.ref){S.edit=null;S.ed=d.ref;render();const f=$('#fb');if(f)f.focus();return}
else if('cancel' in d){S.ed=null}
else if(d.send){const[k,id]=d.send.split('|'),note=$('#fb').value.trim();if(!note)return;const it=S.items[k].find(i=>i.id===id);it.s='refining';S.ed=null;render();const r=await api.refine(k,id,note,it.b);await new Promise(r=>setTimeout(r,700));it.b=r.text;it.note=note;it.v++;it.s='pending';it.c=Math.min(97,it.c+3);logE('Refined: '+it.t);it.why.push('now|Applied your feedback and re-scored');toast('Agent sent back version '+it.v,true)}
else if('next' in d){if(!stepDone(st.id)){S.done.push(st.id);logE('Approved stage: '+st.n)}S.cur=Math.min(S.cur+1,STEPS.length-1);render();$('#flow').scrollIntoView({behavior:'smooth',block:'start'});return}
else if('run' in d){auto();return}
else if(d.tri){const[id,c]=d.tri.split('|'),l=S.lanes.find(x=>x.id===id);await api.triage(id,c);if(c==='fix'){l.con=0;l.st='idle';setTimeout(auto,300)}else l.st=c==='defer'?'deferred':'ignored'}
else if('pipe' in d){S.piping=true;for(const p of PIPE){render();await api.deploy(p);await new Promise(r=>setTimeout(r,450));S.rel.push(p)}S.piping=false}
else if('prod' in d){await api.deploy('Prod');S.rel.push('Prod');if(!stepDone('release'))S.done.push('release');toast('Deployed to production',true)}
else if(d.dl){openArt(d.dl);return}
render()}
function onOvClick(e){if(e.target.id==='ov')closeArt()}

root.addEventListener('input',onInput);
root.addEventListener('change',onChange);
root.addEventListener('keydown',onKeydown);
root.addEventListener('click',onClick);
const ovEl=$('#ov');if(ovEl)ovEl.addEventListener('click',onOvClick);

// Loads the real pipeline state for Scope/Stories/Criteria (the stages with
// a real per-item schema, see REAL_ITEM_STAGES) and overwrites the SEED mock
// items for those stages in place. Runs after the first mock-data paint so
// a slow/missing API never blocks the UI from loading; fails silently (the
// mock stays as-is) if NEXT_PUBLIC_AGENT_API_URL isn't configured or the
// feature has no real data yet for a stage.
async function hydrateReal(){
  if(!AGENT_API_URL)return;
  let result;
  try{result=await callAgent({action:'get_state'})}catch(e){return}
  if(!result||!result.ok||!Array.isArray(result.items))return;
  const byStage={};
  for(const rec of result.items){
    const s=rec.stage,v=+rec.version;
    if(!byStage[s]||v>byStage[s].version)byStage[s]=rec;
  }
  const statusMap={approved:'approved',rejected:'rejected'};
  for(const step in REAL_ITEM_STAGES){
    const real=REAL_ITEM_STAGES[step],rec=byStage[real.stage];
    if(!rec||!rec.artifact||!Array.isArray(rec.artifact[real.listKey]))continue;
    const entries=rec.artifact[real.listKey];
    const items=entries.map((e,i)=>{
      const id=e[real.idField];
      const body=step==='scope'?e.item:step==='stories'?e.story:`Given ${e.given}\nWhen ${e.when}\nThen ${e.then}`;
      const g=step==='stories'?id:step==='ac'?e.story_id:undefined;
      return{id,t:id,b:body||'',s:statusMap[e.item_status]||'pending',v:1,c:85,
        why:[clock()+'|Loaded from the real pipeline (feature '+FEATURE_ID+', '+real.stage+' v'+rec.version+')'],
        src:['Live pipeline data'],q:'',chat:[],rj:1,g};
    });
    if(items.length){S.items[step]=items;realVersion[real.stage]=+rec.version}
  }
  render();
}
init();render();hydrateReal();try{const b=localStorage.getItem('rc-brand');if(b==='blue')setBrand('blue')}catch(_){}

return function cleanup(){
root.removeEventListener('input',onInput);
root.removeEventListener('change',onChange);
root.removeEventListener('keydown',onKeydown);
root.removeEventListener('click',onClick);
if(ovEl)ovEl.removeEventListener('click',onOvClick);
clearTimeout(tt);
root.innerHTML='';
};
}
