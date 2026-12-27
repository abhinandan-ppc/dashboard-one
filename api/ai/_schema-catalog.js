// Source-verified, production-inspected raw data schema catalog & PPC glossary.
// Extracted directly from live Cloudflare KV snapshots (sheets/*) and compiled
// dashboard source code (order-status-report.js, rake-planner.js, _zstk-columns.js).
// Shared persistently across ALL users so nobody ever has to re-explain columns.

export const RELEASED_REMARKS = new Set([
  'captive',
  'sbu released',
  'fi released',
  'fi released(2)',
]);

export const RAW_SHEETS = [
  {
    id: 'ebtp',
    key: 'sheets/ebtp.csv',
    label: 'EBTP / Orderbook (LIVE tab — PRIMARY SOURCE OF TRUTH for BTR & Orders)',
    headerRow: 0,
    cols: 224,
    match: /(ebtp|btr|btp|btc|bts|fg\s*ur|released|release|fi\s*rel|sbu\s*rel|rm\s*rel|vag|order|pending|no\s*plan|ready|issued|aging|mode|rake|customer|party|so\s*no|uid|remarks|finance|payment|delay|tph|vdo)/i,
    headers: [
      'Sales Office','Customer TYPE','MODE','SO No.','SOItm','UID','Remarks','Sold To Party Name','Ship To Party City','Ext Grade',
      'Int Grade','Thick','Width','Length Plan','Piece Wt.','SO Pcs','Order Qty_Live','Tolerance','Oder Qty TOL','PGI QTY1',
      'Bal to PGI','Billed','Bal to bill','Delivered','Bal To deliver','FG UR Stock','TPIP','HOLD','RWIP','WIPH',
      'HWIP','TEMP','QNCH','WIP(MP)','WIPCP(CP)','PRI1(MP)','Plate Stock','BTR','BTR TOL','Slab Stock',
      'NO PLAN','BTC','BTC TOL','ISSUED','READY','BTP','BTP TOL','Supply Condition','Level UT','Insp By',
      'Process Route','Billing Type','Edge Condition','From Roll/Stock','Crtn Dt','SO Date','SBU Rel. DT','FI Rel Dt(2)','THICK_P_TOL','THICK_N_TOL',
      'WIDTH_P_TOL','WIDTH_N_TOL','LENGTH_P_TOL','LENGTH_N_TOL','Sp Requirement','Sh marks','OHT Rel Status','TDC Status','SalesExe','TDC Ref No.',
      'FI Rel Sta','Produced Qty','Inspected Qty','OK Qty','NCO Qty','Defective Qty','Age FI(2)','Inco1','Inco2','Cust PO No',
      'Order Qty','Bal Bill Qty','Valid DO Qty','SO Stk(UR)','SO Stk(QI)','SO Stk(RWIP)','SO Stk(TPIP)','SO Stk(HOLD)','SO Stk(WIPH)','QENCH STLOC Qty',
      'TEMP STLOC Qty','HWIP STLOC Qty','CTL Stk','Bal Roll Qty','LC LS Dt','Planning Mat','Current Order Status','Payment Status','Tole%','Payer',
      'Revised Promise Date','Billed Qty','Bal Del Qty','Bal2PGI','RM Rel Sta','Age SO','PO Date','RM Rel Dt','First PrdDt','Last PrdDt',
      'First InsDt','Last InsDt','First OK Dt','Last OK Dt','First DesDt','Last DesDt','Material','Delivered Qty','PGI Qty2','Exp Prd Qty',
      'Exp Prd Dt','Payment Terms','(Cr Limit/LC),(Adv-Bal)','Parent','MatGrp Desc','Ship To Party Name','Sold To Party City','LC Number','Total LC Amt.','LC Amt.(Allot)',
      '(Cr/BG Bal),(Adv-Allot Amt)','Ass Rate','WayBill Status','No. Of WayBill','Age PO','Coil Qty','Responsibility','CTL Prodn','Reason for Rejection','S',
      'Plant','SY_Port','Dch','Dch_Desc','Region Name','STO','Division Desc','Sec Wt','Dia','Prd Pcs',
      'Insp Pcs','OK Pcs','Deli Pcs','SoftTag Stk(UR)','SoftTag Stk(QI)','Exp Desp Dt','Type of Customer','Total Pymt Avl(Adv)','Inq Number','SO D/W/M',
      'SO Pr Date','Revised Promise date remark','SO Remark','Plant Remark','Marketing Remark','Logistic Remark','Qty Under Dispatch Plan','CustExe/Ref.SO.','Inq Pr Date','NSM Status',
      'MeansOf Transport Type','Inq Remark','Inq Date','Inq D/W/M','Embossing','Payment Available Qty','Payment Available','Hub-Station Name','Conv. Doc-Type','Conv.Sales Order',
      'Conv.Line Item','Rake Destination','SO_LD_CLAUSE','SBU Released','Age FI(1)','FI Rel Dt(1)','Base Rate Freight','Last refresh time','OHT Rel Date','OHT Rel Time',
      'Leveller','Mill','RHF','Balance to Charge','Schedule Unreleased','BTS','BTS(With Tolerance)','Plan PM STOCK','No plan PM Stock(approved)','No Plan PM Stock(Under approval)',
      'Plan SMS Stock','No plan SMS Stock(Approved)','No Plan SMS Stock(Under approval)','Unplanned PM Slab Stock','Unplanned SMS Slab Stock','Finishing Line','ROUTE','VAG Status','Finance Status','SOTy',
      'STO No.','STOItm','Produced','Length','Min Len','Max Len','MODE_2','Under Casting','Casting plannned','BTR_2',
      'Segment','Grade Segment','Aging','Aging Bucket',
    ],
    notes: [
      'CRITICAL: EBTP (`sheets/ebtp.csv`) IS the main source of truth for BTR (NOT autobtr.xlsx).',
      'BTR = col index 37 (`BTR`, MT). `BTR TOL` = col 38. `BTR_2` = col 219 (separate duplicate/secondary BTR column).',
      'RELEASED definition (exact rule from Order Status Report `order-status-report.js`): `Remarks` (col 6) in {"Captive", "SBU Released", "FI Released", "FI Released(2)"} (case-insensitive).',
      'Release date columns (Excel serial dates, 25569 offset): `SBU Rel. DT` (col 56), `FI Rel Dt(2)` (col 57), `FI Rel Dt(1)` (col 187), `RM Rel Dt` (col 106), `OHT Rel Date` (col 190).',
      'Status columns: `FI Rel Sta` (col 70), `RM Rel Sta` (col 104), `SBU Released` (col 185), `Current Order Status` (col 96), `VAG Status` (col 207: NON VAG, NON HTC VAG, HTC VAG, DEFENCE QnT), `Finance Status` (col 208: With Pay, No Pay, Partial Pay).',
      'WIP total = sum of cols 26..35 (`TPIP`, `HOLD`, `RWIP`, `WIPH`, `HWIP`, `TEMP`, `QNCH`, `WIP(MP)`, `WIPCP(CP)`, `PRI1(MP)`).',
      'Unique join key: `UID` = `SO No.` + `SOItm` (matches Plan UID Bot).',
    ],
  },
  {
    id: 'zstk',
    key: 'sheets/zstk.json',
    label: 'ZSTK Plate Stock (`ZSTK_LIVE_TEMP` — rolled plates in yard)',
    headerRow: 1, // Row 0 is blank in live ZSTK JSON!
    cols: 26,
    match: /(zstk|plate\s*stock|yard|bin|crane|oldest|newest|aging|aged|thick|width|length|sloc|slocation|fg\b|zfst|ncos|rwip|hwip|wiph|tpip|hold|temp|tral|dect|reap|pri1|batch|tag)/i,
    headers: [
      'Created On','Batch','BATCH-P_EXT_GRADE','BATCH-V_THICKNESS','BATCH-V_WIDTH','BATCH-V_LENGTH','SO No','SO Item',
      'Unrestr.','Total Qty','SLocation','Aging Days','SO-V_EXT_GRADE','SO-V_INSPECTION_BY','SO-V_SUPPLYCONDITION',
      'BATCH-V_SUPPLYCONDITION','SO-V_THICKNESS','SO-V_WIDTH','SO-V_LENGTH','Batch Storage Bin','Batch Layer',
      'SO-X_UT_LEVEL','Casting Grade','SO-V_EDGE','BATCH-V_INT_GRADE','Last GR Dt',
    ],
    notes: [
      'Header row is INDEX 1 (row 0 is empty). Headers `   Unrestr.` and `  Total Qty` have leading spaces in raw JSON — trim before matching.',
      'CRITICAL JOIN RULE: `sheets/zstk.json` has NO `Customer` column! To search or filter plates by customer name (e.g., Suzlon Energy, GRI Towers, Sany), ALWAYS join `ZSTK.SO No` + `ZSTK.SO Item` (= `UID`, fallback `SO No`) to `EBTP` (`sheets/ebtp.csv`) `Sold To Party Name` (same join used by `PM-Yard.html`).',
      '`Created On` and `Last GR Dt` are Excel serial dates (25569 offset). `Aging Days` is numeric days.',
      'Live `SLocation` codes in ZSTK: `FG`, `NCOS`, `HWIP`, `WIP`, `ZFST`, `RWIP`, `TEST`, `HOLD`, `TRAL`, `TEMP`, `TPIP`, `WIPH`, `DECT`, `TEM1`, `REAP`, `PRI1`.',
    ],
  },
  {
    id: 'slab',
    key: 'sheets/slab-stock.json',
    label: 'Slab Stock (`sheetId: 0` — SMS/PM slabs)',
    headerRow: 0,
    cols: 46,
    match: /(slab|slab\s*stock|heat\s*id|rollable|qc\s*clearance|htc|mul|no\s*plan\s*status|pri1|slocation)/i,
    headers: [
      'SO No','SO Item','Sold-to Party','Batch','Slocation','Plant','BATCH-V_THICKNESS','BATCH-V_WIDTH','BATCH-V_LENGTH',
      'Unres. Stock','Stock in Qly Insp.','Total Qty','BATCH-V_UT_LEVEL','BATCH-V_PMSTLOC','SO-V_SUPPLYCONDITION',
      'SO-X_INT_GRADE','BATCH-P_EXT_GRADE','MaterialCode','Aging','Aging Days','FINAL REMARKS','REMARKS COMPILATION',
      'PM REMARKS','SLAB FOR COIL/EXPORT','SMS REMARKS','PLANNING FILE REMARKS','QC CLEARANCE SLABS','LOCATION',
      'AGING RANGE','INTERNAL GRADE','NO PLAN STATUS','NO PLAN FINAL','Slab Wt','ORDER TYPE','SPECIAL CASE',
      'Grade Type','HTC/NON HTC','HEAT TYPE','ROLLABLE STATUS','MES MID REMARKS','HEAT ID','MUL/NON MUL','UID',
      'NO PLAN REMARKS ','MODE','FI',
    ],
    notes: ['`Slab Wt` / `Total Qty` are MT. `Slocation` includes `PRI1` (Primary slab bay / Plate Mill slab stock).'],
  },
  {
    id: 'balance-heat',
    key: 'sheets/balance-heat.csv',
    label: 'Balance Heat (`SAP` tab — SMS heats & casting plan)',
    headerRow: 0,
    cols: 90,
    match: /(balance\s*heat|heat|sms|caster|ccm|casting|campaign|yield|mother\s*plate|trim|end\s*cut|otif|transfer\s*to\s*pm|release\s*\/\s*derelease)/i,
    headers: [
      'Campaign Plan No','Serial no','Slab Sales document number','Slab Sales document item','UID','Plan','Sales Order Status',
      'From date','Created On','Customer name.','Sales document no','Sales document item','External Grade','Slab Internal grade',
      'Thickness','Width','Slab Length','Slab Length(Sample)','Each Slab Tonage','No. of Slab Required','Total Slab Wt(Ton)',
      'No of slab casted','Cast qty','Balance for cast','Balance qty','No plan Qty','Plt Ordr Qty','Bal Plate QTY',
      'Each plate wt','No. of Plates','SO Thickness','Aim thickness','SO Width','CHILD PLATES Width Wise','Trim Allowance(mm)',
      'Aim Width','Plate length','CHILD PLATES Length Wise','End cut','Mother plate length','Excess/Short Plates Plannned(+ / -)',
      'Yield %','Charging Remarks','Level Of UT','Supply Condition','Promise Date','Ratio','Slab Design Remarks','Priority',
      'Rake number','Line','Process Route','THICK P TOL','THICK N TOL','Inspection Agency','Sample Frequency','Sample Required',
      'casting status','PPC Remark','Slab ID','Slab Casting grade','Mix slab','QC Remark','Accept/Reject',
      'Old Slab Sales document number','Old Slab Sales document item','Material Document','Release / Derelease','Freeze',
      'Weight Calculation indicator','Rejection by SMS','Batch Updated Indicator','SO Internal grade','Created By','Created On',
      'Time','Changed By','Changed On','Time of change','Release / Derelease','Freeze','Accept','Casting Plan Rel Date',
      'Transfer to PM','Transfer Bal to PM','OTIF Date','OTIF Lead Time','OTIF Status','Casting Grade','Grade Casting',
    ],
    notes: ['Watch duplicate column names: `Created On` (74), `Release / Derelease` (79), `Freeze` (80).'],
  },
  {
    id: 'autobtr',
    key: 'sheets/autobtr.xlsx',
    label: 'AutoBTR Workbook (Drive binary backup, ~25 MB)',
    headerRow: 0,
    cols: 0,
    match: /(autobtr|auto\s*btr|auto\s*btp|xlsx)/i,
    headers: [],
    notes: ['Binary Excel workbook synced from Drive for Auto-BTP / PM-Yard. Always use EBTP (`sheets/ebtp.csv`) as the primary source of truth for live BTR queries.'],
  },
  {
    id: 'plan-uid',
    key: 'Plan UID Bot (live Sheet1!A:B)',
    label: 'Plan UID Bot — Actual Rail Rake Plan',
    headerRow: 0,
    cols: 2,
    match: /(plan\s*uid|rake|actual\s*plan|siding|brgt|dkae|fut|gfcj|gspr|mode)/i,
    headers: ['UID', 'MODE'],
    notes: ['Joined with EBTP (`sheets/ebtp.csv`) on `UID` (`SO No.` + `SOItm`) to pull customer, destination, grade, dimensions, and MT.'],
  },
  {
    id: 'segment',
    key: 'SEGMENT (live Sheet A:I)',
    label: 'Customer & Grade Segment Mapping',
    headerRow: 0,
    cols: 9,
    match: /(segment|grade\s*segment|clubbing|group)/i,
    headers: ['Sold To Party Name', 'Segment', 'Internal Grade', 'Grade Segment'],
    notes: ['Used by Rake Planner & Grade Clubbing Matrix to map customers and internal grades to segments.'],
  },
  {
    id: 'truck-db',
    key: 'TruckDashboard-DataBase (Drive)',
    label: 'Truck Dashboard Workbooks',
    headerRow: 0,
    cols: 0,
    match: /(truck|road|sob|transporter|freight|unload|delay)/i,
    headers: ['*-PLAN.xlsx (Dispatch Plan)', '*-FR.xlsx (Freight Rates)', '*-SOB.xlsx (Share of Business)', '*-Delay.xlsx (Unloading Delay)'],
    notes: ['Newest file per suffix tag wins in `TruckDashboard-DataBase`.'],
  },
];

export const PPC_GLOSSARY = [
  'BTR = Balance To Roll (MT) — EBTP col 37 (`BTR`); secondary/duplicate col 219 (`BTR_2`); with tolerance = `BTR TOL`.',
  'Released BTR (exact OSR rule) = sum of `BTR` where `Remarks` ∈ {`Captive`, `SBU Released`, `FI Released`, `FI Released(2)`}.',
  'BTC = Balance To Cast (MT) — steel yet to be cast in SMS.',
  'BTP = Balance To Plan (MT) — balance order qty yet to be planned.',
  'BTS = Balance To Slab (MT) — balance awaiting slab allocation.',
  'NO PLAN = Qty with no casting/rolling plan assigned yet.',
  'ISSUED = Slabs issued for rolling; READY = Plates ready for dispatch.',
  'FG UR Stock = Finished Goods Unrestricted Stock (ready-to-ship plates).',
  'WIP = Work-In-Progress across finishing stages (`TPIP`, `HOLD`, `RWIP`, `WIPH`, `HWIP`, `TEMP`, `QNCH`, `WIP(MP)`, `WIPCP(CP)`, `PRI1(MP)`).',
  'VAG Status = Value-Added Grade category (`NON VAG`, `NON HTC VAG`, `HTC VAG`, `DEFENCE QnT`).',
  'Finance Status = Payment readiness (`With Pay`, `No Pay`, `Partial Pay`).',
  'FI Rel Sta = Finance Release status (`Waiting for FI Rel.`, `FI Released (1)`, `FI Released(2)`, `FI Released`).',
  'RM Rel Sta = Raw Material / Mill Release status (`Approved`, `Not Approved`).',
  'SLocation codes (ZSTK/Slab): `FG`=Finished Goods, `ZFST`=Free Stock, `NCOS`=Non-Conforming/Off-Spec, `HWIP`=Hot WIP, `RWIP`=Rolling WIP, `WIPH`=WIP Hold, `TPIP`=Testing/Inspection Pending, `HOLD`=On Hold, `TEST`=Lab Testing, `TEMP`=Tempering, `TEM1`=Tempering-1, `TRAL`=Trial, `DECT`=Defective/Cutting, `REAP`=Re-application, `PRI1`=Primary Bay / Plate Mill Slab Stock.',
  'Dates in Google Sheets (`UNFORMATTED_VALUE`) are Excel serial numbers (UTC date = `(serial - 25569) * 86400000`). "Today" = current date in IST (`UTC+05:30`).',
  'UID = `SO No.` + `SOItm` (joins EBTP ↔ Plan UID Bot ↔ Balance Heat ↔ Slab Stock).',
];

// Core persistent lessons visible to ALL users & admins (merged automatically in chat.js readLessons).
export const CORE_SCHEMA_LESSONS = [
  { id: 'core-ebtp-btr', rule: 'BTR ("Balance To Roll") lives in EBTP (`sheets/ebtp.csv`, LIVE tab, col 37 `BTR`; `BTR_2` is col 219). EBTP is the main source of truth for BTR, NOT `autobtr.xlsx`.', scope: 'global', source: 'core-schema' },
  { id: 'core-released-btr', rule: 'In EBTP, "Released" orders are defined strictly by `Remarks` in {"Captive", "SBU Released", "FI Released", "FI Released(2)"} (case-insensitive, matching Order Status Report).', scope: 'global', source: 'core-schema' },
  { id: 'core-zstk-hdr', rule: 'In `sheets/zstk.json`, row 0 is blank and the real header row is row 1. Trim spaces from `   Unrestr.` and `  Total Qty`.', scope: 'global', source: 'core-schema' },
  { id: 'core-zstk-cust-join', rule: 'ZSTK (`sheets/zstk.json`) has NO Customer column. To search plates by customer name (e.g., Suzlon Energy, GRI Towers, Sany), ALWAYS join `ZSTK.SO No` + `SO Item` (= `UID`, fallback `SO No`) against EBTP (`sheets/ebtp.csv`) `Sold To Party Name`.', scope: 'global', source: 'core-schema' },
  { id: 'core-dates-ist', rule: 'Raw sheet date columns (`Crtn Dt`, `SO Date`, `SBU Rel. DT`, `FI Rel Dt(1)/(2)`, `Created On`, `Last GR Dt`) are Excel serial numbers (offset 25569). Evaluate "today" in IST (UTC+05:30).', scope: 'global', source: 'core-schema' },
];

export function getRelevantSchemaContext(query) {
  const q = String(query || '').trim();
  if (!q) return '';
  const hits = RAW_SHEETS.filter((s) => s.match.test(q));
  if (!hits.length) return '';
  const parts = hits.slice(0, 3).map((s) => {
    const hdrLine = s.headers.length
      ? `Exact headers (${s.cols || s.headers.length}): ${s.headers.join(', ')}`
      : `(${s.label})`;
    return `#### ${s.label} — \`${s.key}\`\n${hdrLine}\n${s.notes.map((n) => `- ${n}`).join('\n')}`;
  });
  parts.push(`#### PPC Glossary & Rules\n${PPC_GLOSSARY.map((g) => `- ${g}`).join('\n')}`);
  return parts.join('\n\n').slice(0, 5600);
}

export function getAllSchemaSummary() {
  return RAW_SHEETS.map((s) => ({
    id: s.id,
    key: s.key,
    label: s.label,
    cols: s.cols,
    headerRow: s.headerRow,
    headerCount: s.headers.length,
  }));
}
