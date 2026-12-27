// Source-verified Dashboard One knowledge base (extracted directly from each page's code).
// Zero network latency & zero bloat: chat.js injects ONLY the 1-2 playbooks matching the
// user's prompt or currently open page. General questions receive 0 extra tokens.

const PLAYBOOKS = [
  {
    id: 'rake-planner',
    match: /(rake|plan\s*uid|actual\s*plan|siding|rail|wagon|brgt|dkae|fut|gfcj|gspr|freight|geocode|mode\s*2)/i,
    title: 'Rake Planner (Rake-Planner.html)',
    body: [
      '- Purpose: Angul PlateMill rail rake planning, destination map & freight cost tool (origin: JSL Angul, Odisha).',
      '- Live data: Google Sheet "Plan UID Bot" (Sheet1: A=UID, B=MODE) joined against EBTP (`sheets/ebtp.csv`) via `/api/plan-uid`; also uses `/api/ebtp-proxy`, `/api/segment-proxy`, `/api/rake-config`, `/api/rake-geocode`, `/api/place-search`, `/api/freight-rates`.',
      '- Key columns/fields: SO / Item, Customer, City / State, Grade, Width (mm), Length (m), Supply condition, Ord, Bal PGI, Issued, Slab, WIP, FG, BTR, BTC, Balance MT, Plan / Transport.',
      '- Known sidings include BRGT (Bheraghat Jabalpur), DKAE (Dankuni/Sankrail), FUT (Fatuha Patna), GFCJ (CONCOR Jharsuguda), GSPR (Gosalpur).',
      '- Stale/closed UIDs: UI can bulk-delete UIDs no longer present in EBTP (leaves no blank rows).',
      '- Freight ratelist: Stored in Cloudflare D1 (`freight/index.json` + effective versions). Note: if not uploaded yet, planned rakes still come live from Plan UID Bot × EBTP.',
    ].join('\n'),
  },
  {
    id: 'sms-heat-planner',
    match: /(sms|heat|balance\s*heat|ebitda|product\s*mix|allocation\s*flow|caster|ccm|monthly\s*sim)/i,
    title: 'SMS Heat Planner (Daily & Monthly)',
    body: [
      '- Shell: `SMS-Heat-Planner.html` embeds `SMS Heat Planner Daily.html` (SMS Heat Planning Optimizer) and `SMS Heat Planner Monthly.html` (Jindal Steel Angul — SMS & Mills Simulator, M3).',
      '- Monthly tabs: Overview | Allocation Flow | ₹ EBITDA Rank | Product Mix Optimizer. Controls include Month selector (Jan–Dec), Plan & Export, SMS Allocation.',
      '- Live data: Balance Heat Google Sheet (`SAP` tab via `/api/balance-heat-proxy` / `sheets/balance-heat.csv`) and Slab Stock (`sheets/slab-stock.json`).',
    ].join('\n'),
  },
  {
    id: 'pm-yard',
    match: /(pm\s*yard|plate\s*yard|3d\s*yard|restack|bay\s*visib|stock\s*type|finance\s*status|yard)/i,
    title: 'PM Yard — 3D Live Inventory (PM-Yard.html)',
    body: [
      '- Purpose: Interactive 3D Plate Mill yard visualization of live plate inventory, bay occupancy, stacking, and dispatch readiness.',
      '- Tabs/panels: Truck Dispatch Plan | Restacking Targets | Display | Graphics | Info | Nav.',
      '- Filters & controls: Search Inventory, Color Coding By, Legend, Customer Filter, Bay Visibility, Stock Type Filter, Finance Status, Dispatch Metrics, Remarks / Dispatch Remarks.',
      '- Exact UI controls (for AI operation when user asks to show/locate/highlight in yard): `#search-box` (searches Bin ID, Batch/Plate ID, Grade, Destination, Customer — triggers 3D glow!), `#cust-search`, `#bay-chips`, `#btn-toggle-left` (sidebar), `#btn-toggle-right` (inspector), `#btn-analysis` (`#tab-dispatch`, `#tab-restack`), `#btn-ctrl` (`#tab-disp`, `#tab-gfx`, `#tab-info`, `#tab-nav`), `#sw-bays` (bay labels), `#btn-export` (download filtered data).',
      '- Action: emit `<action>{"type":"open_page","page":"PM-Yard.html"}</action><action>{"type":"yard_find","value":"<BATCH_OR_BIN_OR_SO>"}</action>` ONLY when the user explicitly asks to show/locate/highlight/open it in the 3D Yard.',
      '- Live data: `/api/zstk-proxy` (`sheets/zstk.json`) and `/api/autobtr-proxy` (`sheets/autobtr.xlsx`).',
      '- Rendering constants: `SCALE=35`, `MAX_V=5000` max instanced items for smooth 3D performance.',
    ].join('\n'),
  },
  {
    id: 'order-status',
    match: /(order\s*status|osr|billed|bal\s*to\s*bill|bal\s*to\s*deliver|fg\s*ur|release\s*status|vag\s*status|no\s*plan|pending\s*order)/i,
    title: 'Order Status Report (Order-Status-Report.html)',
    body: [
      '- Purpose: Full customer order pipeline tracker (React dashboard compiled in `order-status-report.js`).',
      '- Pipeline metrics: Order Qty, Order Qty_Live, Delivered, Bal To Deliver, Billed, Bal To Bill, FG UR Stock, WIP, Plate Stock, BTR, Slab Stock, BTC, Issued, BTP, NO PLAN.',
      '- Key slicers/attributes: Release Status, VAG Status, Supply Condition, Int Grade, Ext Grade.',
      '- Live data: `/api/ebtp-proxy` (`sheets/ebtp.csv`) plus ZSTK stock context.',
    ].join('\n'),
  },
  {
    id: 'auto-btp',
    match: /(auto\s*btp|auto\s*btr|automation|sap\s*user|enroll|pc\s*manage|schedule|workflow\s*step|workflow\s*act)/i,
    title: 'Auto BTR / BTP (Auto-BTP.html)',
    body: [
      '- Purpose: SAP & BTR/BTP automation control center connected to enrolled Windows worker PCs via Cloudflare Relay (`/api/automation`).',
      '- Sections: Run automation | Workflow steps | Workflow activity | Outputs diagnostics | Daily schedules | PC management | Enroll a new PC | Manage SAP users | Existing users | Update an account.',
      '- Workbook source: `sheets/autobtr.xlsx` served via `/api/autobtr-proxy` (cron/relay synced from Google Drive).',
    ].join('\n'),
  },
  {
    id: 'plate-tracker',
    match: /(plate\s*tracker|genealogy|issued\s*heat|traceabilit|casting.*dispatch|ticket)/i,
    title: 'Plate Tracker (Plate-Tracker.html)',
    body: [
      '- Purpose: Casting → Dispatch end-to-end plate traceability and ticket submission.',
      '- Tabs: Workbooks | Database | Order view | Stock view | Genealogy | Issued Heat.',
      '- Filters & controls: `#issuedHeatSearch` (Issued Heat search), `#searchBtn` (Run Search), `#resetBtn`, `#clearSlicersBtn`, `#expandAllBtn`, `#collapseAllBtn`, `#dataSourceSwitch`, SO No. · Customer, From / To date range.',
      '- Ticket endpoint: `/api/plate-tracker/ticket` (authenticated POST — never auto-submit tickets from AI).',
    ].join('\n'),
  },
  {
    id: 'truck-dashboard',
    match: /(truck|road\s*dispatch|sob|transporter|unload|closed\s*trip|delay)/i,
    title: 'Truck Dashboard (Truck-Dashboard.html)',
    body: [
      '- Purpose: Road dispatch analytics using four Excel workbooks inside Google Drive folder `TruckDashboard-DataBase` (newest wins per tag):',
      '  - `*-PLAN.xlsx`: Dispatch plan',
      '  - `*-FR.xlsx`: Freight rates',
      '  - `*-SOB.xlsx`: Transporter Share of Business (SOB)',
      '  - `*-Delay.xlsx`: Unloading delay (`REPORT-CLOSEDTRIPDETAILS-*-Delay.xlsx`)',
      '- Live API: `/api/truckdb-proxy` (also `/api/database`, `/api/database/file` on local relay).',
    ].join('\n'),
  },
  {
    id: 'grade-clubbing',
    match: /(grade\s*club|clubbing|compatib|matrix|target\s*attribute|plate\s*end\s*section)/i,
    title: 'Grade Clubbing Matrix (Grade-Clubbing-Matrix.html)',
    body: [
      '- Purpose: Steel grade compatibility & clubbing matrix mapping Order Grades to priority-ranked compatible target attributes.',
      '- Thickness range supported: `8 mm` to `300 mm` (step `1 mm`).',
      '- Controls: `#gradeInput` (Order Grade search/autocomplete), `#clearBtn`, `#thicknessMinInput` / `#thicknessMaxInput` (Plate Thickness MM range).',
    ].join('\n'),
  },
  {
    id: 'plate-tagging',
    match: /(plate\s*tag|free[\s-]*stock|idle\s*free|cross\s*order|order\s*coverage|grade\s*not\s*in\s*matrix)/i,
    title: 'Plate Free-Stock Tagging Tool (Plate-Tagging-Tool.html)',
    body: [
      '- Purpose: Matches idle free-stock rolled plates against open orders to reduce inventory ageing and lift dispatch.',
      '- Tabs: Tagging Result | Order Coverage | Idle Free Stock | Grade Not In Matrix | Cross Order | Analysis (Analysis Drilldown).',
      '- Controls: `#zstkOnlineBtn` (sync ZSTK), `#ebtpOnlineBtn` (sync EBTP), `#gradeModeSwitch` (matching mode), `#runBtn` (Run Tagging), `#dlBtn` (Download Excel).',
      '- Live data: `/api/ebtp-proxy` (`sheets/ebtp.csv`) and `/api/zstk-proxy` (`sheets/zstk.json`).',
    ].join('\n'),
  },
  {
    id: 'tph-studio',
    match: /(tph|orderbook\s*studio|moq|srph|roll\s*coach|3d\s*cloud|hm_low|throughput)/i,
    title: 'Plate Mill TPH & 3D Orderbook Studio (Plate-Mill-Orderbook-Studio.html)',
    body: [
      '- Purpose: Analyzes orderbook throughput (TPH) inside a 3D TPH Cloud benchmarked against 203,603 historical posted slabs (3-year baseline) & MOQ standards.',
      '- Tabs: 3D Cloud Orderbook | MOQ Std Map | TPH Pulse | SRPH Max MP | Roll Coach.',
      '- Key sections: Face-lock navigator, 2D matrix, Order MOQ view, "how to lift TPH" priority levers, Weighted TPH bridge, Tonnage vs mill hours by TPH band, By-thickness comparison.',
      '- Constants: `SRPH_EFF=0.9468`, `MP_LEN_CAP=50`, `HM_LOW=160`. Live data: `/api/ebtp-proxy`.',
    ].join('\n'),
  },
  {
    id: 'vdo-generator',
    match: /(vdo|value\s*of\s*delayed|delayed\s*order|ppc\s*remark|promised\s*on|snapshot\s*date)/i,
    title: 'VDO Generator (VDO-Generator.html)',
    body: [
      '- Purpose: Calculates Value of Delayed Orders (VDO) and generates PPC Remarks pivot summaries.',
      '- Tabs: Data | Pivot · PPC Remarks.',
      '- Controls: As-of (snapshot) date, Take orders promised on / before, Sold-to-Party filter. Live data: `/api/ebtp-proxy`.',
    ].join('\n'),
  },
  {
    id: 'thickness-tolerance',
    match: /(thickness\s*tol|tolerance|sa-20|a6m|asme|astm|under[\s-]*tol|over[\s-]*tol)/i,
    title: 'Thickness Tolerance Calculator (Thickness-Tolerance.html)',
    body: [
      '- Purpose: Plate thickness tolerance lookup & calculator built on **ASME SA-20M / ASTM A6M (SI)** standards.',
      '- Standard steel plate weight formula: `MT = T(mm) * W(mm) * L(mm) * 7.85 / 1,000,000,000`.',
    ].join('\n'),
  },
  {
    id: 'admin-watchtower',
    match: /(admin|watchtower|user\s*access|open\s*access|acl|platform\s*stats|ai\s*usage|bulk\s*invite|amplify|vercel|cloudflare|d1|kv)/i,
    title: 'Admin Watchtower (admin.html)',
    body: [
      '- Tabs (admins only): `Users & Access` (`#users`: open access toggle, manual add, Excel bulk invite, approve/pending/block/admin/remove) | `Platform Stats & Traffic` (`#stats`: 5s live refresh, AWS vs Vercel parity, Cloudflare D1+KV storage, Vercel quotas, latency histogram) | `AI Usage` (`#ai`: user-wise, session-wise, model failover, 14-day chart, CSV exports) | `Tools & Config` (`#tools`: live automatic readiness checks, smoke suite, security headers audit, CSV/JSON backups).',
      '- Shared storage: Cloudflare Worker (`dashboard-one-blob-store`) with D1 (`acl/`, `rake-config/`, `rake-geocode/`, `freight/index.json`, `ai-chat/` incl. `_usage.json`) and KV (`sheets/` snapshots). Zero-cost billing mode.',
    ].join('\n'),
  },
];

export function getRelevantKnowledge(userText, pageTitle = '') {
  const hay = `${pageTitle || ''} ${userText || ''}`;
  const hits = [];
  for (const p of PLAYBOOKS) {
    if (p.match.test(hay)) hits.push(p);
    if (hits.length >= 2) break;
  }
  if (!hits.length) return '';
  return hits.map((h) => `### ${h.title}\n${h.body}`).join('\n\n');
}
