// Static DOM shell for the RelayCode approval portal, ported from the approved
// wireframe (ui/reference). `mountRelayCode` (./app.ts) owns everything inside
// this markup from here on — it is intentionally rendered once via
// `innerHTML` rather than as JSX, see components/RelayCodeApp.tsx for why.
export const SHELL_HTML = `
<div class="wrapx">
<header class="top"><div class="logo"><svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="var(--forest)"/><path d="M9 11l9 9-9 9" fill="none" stroke="var(--bright)" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 11l9 9-9 9" fill="none" stroke="var(--mint)" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="29" y="27" width="6" height="3" rx="1.5" fill="var(--mint)"/></svg><span class="lw">Relay<b>Code</b></span></div>
<div class="topr"><div class="seg" role="group" aria-label="Theme"><button data-brand="forest" aria-pressed="true">Forest</button><button data-brand="blue" aria-pressed="false">Core blue</button></div><button class="b gh" id="hist">BRD history</button><button class="b gh" id="toset">Project settings</button><button class="b" id="reset">Restart journey</button></div></header>
<section class="hero"><div><div class="crumb">Five agents, human approval at every gate</div><h1 id="pname">Request Approval Portal</h1><div class="sub" id="prog"></div></div><div class="topr"><button class="b mint" id="openarts">Preview artifacts</button><button class="b pri" id="jump">Go to current stage</button></div></section>
<nav class="flow" id="flow" aria-label="Agents"></nav>
<div class="app"><nav class="nav" id="nav" aria-label="Pipeline stages"></nav><main id="main"></main><aside id="arts"></aside></div>
<p class="sub" style="padding-bottom:28px">RelayCode UI shell — data layer is mocked pending the real agent pipeline wiring.</p>
</div>
<div class="ov" id="ov" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="mod"><div class="row"><h2 id="mt" style="font-size:20px">Artifact</h2><span style="display:flex;gap:8px"><button class="b mint" id="cp">Copy markdown</button><button class="b" id="cl">Close</button></span></div><pre id="mb"></pre></div></div>
<aside class="drawer" id="dr" aria-label="Chat with the agent"></aside>
<div id="toast" class="toast" role="status" aria-live="polite"></div>
`;
