// Source-verified raw data schema catalog, PPC glossary, & JARVIS Angul Plate Mill Data Guide.
// Combines:
//   1. Live Cloudflare KV snapshot inspections (`sheets/*`, Dashboard One compiled code)
//   2. Official "PPC Angul Plate Mill Agent: Data Guide" (JARVIS team, 28 Dec 2026) — all 6 pages
// Shared persistently across ALL users (bundled here + seeded to Cloudflare D1 `ai-chat/_schema_catalog.json`).

export const AGENT_DATA_GUIDE_META = {
  title: 'PPC Angul Plate Mill Agent: Data Guide',
  source: 'JARVIS team',
  date: '2026-12-28',
  timezone: 'IST (Asia/Kolkata, UTC+05:30)',
  actualSources: 'This assistant ONLY reads: (1) Synced sheets in Dashboard One (Cloudflare KV / Drive / Google Sheets), (2) Open Dashboard One pages (DOM + playbook), and (3) Internet (Open-Meteo weather, Google News India / BBC India RSS, Yahoo Finance markets). SAP live API, JSPL datalake SQL views, and Instavans are domain reference definitions ONLY — not direct connections.',
  scope: 'Angul Plate Mill (Plant 6107) & SMS (Plant 6103). Raigarh and HSM are NOT covered.',
  precedence: 'Within Dashboard One: Synced Sheets FIRST → Open Dashboard DOM → Live Internet (for weather/news/markets). Within the JARVIS reference guide: SAP live FIRST → datalake → Google Sheet.',
  caveat: 'Slab stock per order (`Slab Stock *`) and heats issued in SAP (`ISSUED *`) still come only from Google Sheets, so a late sheet means late figures. `AngulPlantSummary_SMS` is read only to cross-check casting figure (no screen shows it).',
};

export const DATA_PRECEDENCE = AGENT_DATA_GUIDE_META.precedence;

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
    label: 'BTPDATA / EBTP Order & Production Book (`LIVE` tab — PRIMARY source for BTR, BTC, BTP & Orders)',
    source: 'SAP & datalake; `*` fields still from Google Sheet',
    loadedIst: '09:15 (retry to 13:15), 10:55, 15:40 IST',
    usedOn: 'Slab Design, Week Plan, Order Summary, Dashboard, Promise Date Revision, HTC Executable',
    headerRow: 0,
    cols: 224,
    match: /(ebtp|btpdata|btr|btp|btc|bts|fg\s*ur|released|release|fi\s*rel|sbu\s*rel|rm\s*rel|vag|order\s*book|order\s*summary|pending|no\s*plan|ready|issued|aging|mode|rake|customer|party|so\s*no|uid|remarks|finance|payment|delay|tph|vdo|revised\s*promise|net\s*sales|rupee|value\s*per\s*mt|htc\s*exec|oht|promise\s*date)/i,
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
      'CRITICAL: EBTP (`sheets/ebtp.csv`, corresponds to BTPDATA) IS the main source of truth for BTR (NOT `autobtr.xlsx`).',
      'Exact balances (JARVIS Data Guide): `BTR` (col 37) = Balance to Roll = order less produced (`BTR TOL` col 38, `BTR_2` col 219). `Slab Stock *` = slab MT already there (taken off BTR). `BTC` = Balance to Cast = BTR less Slab Stock. `ISSUED *` = heats already planned or being cast in SAP (taken off BTC). `BTP` = Balance to Produce = BTC less ISSUED (replaces BTC when **Hybrid plan** switch is ON).',
      'Sheet-only `*` fields in BTPDATA (still come from Google Sheet — a late sheet means late figures): `Slab Stock *`, `ISSUED *`, `READY *` (MT ready to dispatch; if it covers balance, goes in next day\'s dispatch), `NO PLAN *` (slab MT with no plan, added to Slab Stock for total slabs), `Revised Promise date remark *` (**despite its name, holds NET SALES VALUE per MT — turns MT into rupees!**).',
      'RELEASED rule (Order Status Report `order-status-report.js`): `Remarks` (col 6) in {"Captive", "SBU Released", "FI Released", "FI Released(2)"} (case-insensitive).',
      'Status columns: `FI Rel Sta` (col 70), `RM Rel Sta` (col 104), `SBU Released` (col 185), `Current Order Status` (col 96), `VAG Status` (col 207: NON VAG, NON HTC VAG, HTC VAG, DEFENCE QnT), `Finance Status` (col 208: With Pay, No Pay, Partial Pay).',
      'WIP stages: `TPIP`, `HOLD`, `RWIP`, `WIPH`, `HWIP`, `TEMP`, `QNCH`, `WIP(MP)`, `WIPCP(CP)`, `PRI1(MP)`. `Plate Stock` & `FG UR Stock` show rolled plates waiting.',
      'Release dates (Excel serial, 25569 offset): `SBU Rel. DT` (56), `FI Rel Dt(2)` (57), `FI Rel Dt(1)` (187), `RM Rel Dt` (106), `OHT Rel Date` (190). `SO Pr Date` = promise date.',
      'Unique join key: `UID` = `SO No.` + `SOItm` (joins every dataset to the same order line).',
    ],
  },
  {
    id: 'zsd-ots',
    key: 'ZSD_OTS_OPEN_100D',
    label: 'Open Order Book (`ZSD_OTS_OPEN_100D` — SAP plant 6107, latest day)',
    source: 'JSPL datalake',
    loadedIst: '09:00 & 16:30 IST',
    usedOn: 'Dashboard, Slab Design, Week Plan, Build Plan, LC Report, RSS, OTIF, Breached Orders, Promise Date Revision',
    headerRow: 0,
    cols: 29,
    match: /(zsd|open\s*order|ots|overdelivery|promise\s*date|otif|breached|lc\s*number|lc\s*expiry|lc\s*last|credit\s*limit|available\s*credit|payer|payment\s*terms|inco\s*term|edge\s*condition|ut\s*level|inspected\s*by|short\s*closed|process\s*route|supply\s*condition|data\s*guide|datalake|load\s*time|schedule|refresh)/i,
    headers: [
      'SALES_ORDER_NO','SALES_ORDER_LINE_ITEM','CURRENT_ORDER_STATUS','SBU_RELEASE','FI_REL','FI_RELEASE_DATE_1','FI_RELEASE_DATE_2',
      'SO_PROMISE_DATE','INTERNAL_GRADE','EXTERNAL_GRADE','THICKNESS','WIDTH','LENGTH','PIECE_WEIGHT',
      'SUPPLY_CONDITION','PROCESS_ROUTE','UT_LEVEL','EDGE_CONDITION','INSPECTED_BY','ORDER_QTY','OVERDELIVERY_TOLERANCE_PERCENT',
      'PGI_QTY','BAL_PGI_QTY','INVOICE_QTY','BAL_BILL_QTY','BAL_DEL_QTY','PAYER','PAYMENT_TERMS','CREDIT_LIMIT_AMOUNT',
      'AVAILABLE_CREDIT_AMOUNT','LC_NUMBER','LC_LAST_SHIPMENT_DATE','LC_AVAILABLE_AMOUNT','SHIP_TO_PARTY_CITY','REGION_NAME','INCO_TERM_1',
    ],
    notes: [
      'One row per open SAP order line (Plant 6107). `CURRENT_ORDER_STATUS`: open, closed, short closed (completed lines dropped; short-closed is NOT live for RSS).',
      '`SBU_RELEASE`, `FI_REL`, `FI_RELEASE_DATE_1/_2` decide if order may be planned and its age. `SO_PROMISE_DATE` measures OTIF & Breached Orders.',
      '`INTERNAL_GRADE` / `EXTERNAL_GRADE` + `UT_LEVEL` pick casting grade & heat-sharing. `EDGE_CONDITION` adds trim width. `INSPECTED_BY` (outside inspection) adds time.',
      '`SUPPLY_CONDITION` (as rolled, FN, Q/T, TMCP...) & `PROCESS_ROUTE` set HTC class, rolling speed table, and days to FG.',
      '`PGI_QTY >= ORDER_QTY` = dispatched **in full** (OTIF). `PAYER`, `PAYMENT_TERMS`, `CREDIT_LIMIT_AMOUNT`, `AVAILABLE_CREDIT_AMOUNT` compute paid FG; `LC_*` flags expiring Letters of Credit (LC expiry mail sent at 09:00 IST).',
      '`SHIP_TO_PARTY_CITY`, `REGION_NAME`, `INCO_TERM_1` group trucks by destination & set road vs rake.',
    ],
  },
  {
    id: 'zstk',
    key: 'sheets/zstk.json',
    label: 'Plate & Slab Stock / ZSTK (`FACT_INVENTORY_View` — one row per batch; `[UAT only]` `FACT_INVENTORY_2pm` ~17:05 IST)',
    source: 'JSPL datalake (`FACT_INVENTORY_View`) / Dashboard One KV (`sheets/zstk.json`)',
    loadedIst: '09:00 IST; yard 10:15 & 15:45 IST (UAT afternoon copy ~17:05 IST)',
    usedOn: 'FG & WIP figures, FG Readiness, WIP Matrix, PM Yard 3D, Build Plan, Dispatch Bay, RSS, OTS message',
    headerRow: 1, // Row 0 is blank in live ZSTK JSON!
    cols: 26,
    match: /(zstk|fact_inventory|afternoon\s*stock|plate\s*stock|yard|bin|layer|crane|oldest|newest|aging|aged|thick|width|length|sloc|slocation|stor_location|fg\b|zfst|ncos|rwip|hwip|wiph|tpip|hold|temp|tral|dect|reap|pri1|batch|material_no|rss|tag|data\s*guide|schedule)/i,
    headers: [
      'Created On','Batch','BATCH-P_EXT_GRADE','BATCH-V_THICKNESS','BATCH-V_WIDTH','BATCH-V_LENGTH','SO No','SO Item',
      'Unrestr.','Total Qty','SLocation','Aging Days','SO-V_EXT_GRADE','SO-V_INSPECTION_BY','SO-V_SUPPLYCONDITION',
      'BATCH-V_SUPPLYCONDITION','SO-V_THICKNESS','SO-V_WIDTH','SO-V_LENGTH','Batch Storage Bin','Batch Layer',
      'SO-X_UT_LEVEL','Casting Grade','SO-V_EDGE','BATCH-V_INT_GRADE','Last GR Dt',
    ],
    notes: [
      'Datalake view `FACT_INVENTORY_View` key columns: `BATCH_ID`, `STOR_LOCATION`, `MATERIAL_NO` (`PA_` = plate, `SA_` = slab), `SALES_ORDER_NO`/`SALES_ORDER_ITEM`, `UNRESTRICTED_QTY_FINAL`, `QUALITY_INSPECTION_QTY_FINAL`, `BATCH_STORAGE_BIN`, `BATCH_LAYER`, `LAST_GOODS_RCVD_DATE_KEY`, `ASON_DATE` (checks stock is today\'s).',
      'CRITICAL LOCATION RULE (JARVIS Data Guide): **`FG`, `ZFST`, `NCOS` = Finished Goods (FG)**. **`DECT` = defective (NOT FG)**. `WIP`, `HOLD`, `TPIP`, `RWIP`, `HWIP`, `WIPH` = NOT finished.',
      'No live order on a batch = **Ready Stock for Sale (RSS)**. Free MT (`UNRESTRICTED_QTY_FINAL`) in FG locations is the FG figure. `BATCH_LAYER` loads top plates first in PM Yard 3D & Build Plan.',
      'Live KV `sheets/zstk.json` quirk: header row is **INDEX 1** (row 0 is empty). Trim spaces on `   Unrestr.` and `  Total Qty`.',
      'CRITICAL JOIN RULE: `sheets/zstk.json` has NO `Customer` column! To search/filter plates by customer name (e.g., Suzlon Energy, GRI Towers, Sany), ALWAYS join `ZSTK.SO No` + `SO Item` (= `UID`, fallback `SO No`) to `EBTP` (`sheets/ebtp.csv`) `Sold To Party Name`.',
      'Live `SLocation` codes in ZSTK: `FG`, `NCOS`, `HWIP`, `WIP`, `ZFST`, `RWIP`, `TEST`, `HOLD`, `TRAL`, `TEMP`, `TPIP`, `WIPH`, `DECT`, `TEM1`, `REAP`, `PRI1`.',
    ],
  },
  {
    id: 'billing',
    key: 'BILL_DOC_MASTER_View',
    label: 'Billing (`BILL_DOC_MASTER_View` — one row per bill line; bay plate sizes from `SALES_ORDER_MASTER_View`)',
    source: 'JSPL datalake',
    loadedIst: '09:00, 10:15, 15:45 IST; Dispatch Bay 10:30 & 16:30 IST',
    usedOn: 'Dispatch actuals, Planned Dispatch, Gap Analysis, Dispatch Bay, PM Yard 3D, Build Plan, Pipeline logistics, Compliance',
    headerRow: 0,
    cols: 10,
    match: /(bill|billing|bill_doc|invoice|fksto|cancelled|dispatch\s*actual|gap\s*analysis|gate_entry|vehicle_no|mode_of_tran|batch_bill|sales_order_master|95%|bay|load\s*time|schedule)/i,
    headers: ['Bill_Date','Bill_No','Quantity','SO_No','SO_Item','BATCH_BILL','BILL_TYPE','FKSTO','MODE_OF_TRANPORT','Vehicle_No','Gate_Entry_No'],
    notes: [
      '`FKSTO = X` means **cancelled** invoice — count ONLY real, uncancelled invoices in dispatch actuals.',
      '`SO_No`, `SO_Item` close plan lines up to `plan date + 1 day`; **`>= 95%` billed = dispatched**.',
      '`BATCH_BILL` removes billed plates from PM Yard 3D and new trucks in Build Plan.',
      'Watch exact raw column typo: `MODE_OF_TRANPORT` (missing S) splits road vs rail and counts trucks.',
    ],
  },
  {
    id: 'sap-movements',
    key: 'FACT_QUALITY_MATERIAL_MOVEMENT_View',
    label: 'SAP Movements (`FACT_QUALITY_MATERIAL_MOVEMENT_View` — material documents; complete next morning)',
    source: 'JSPL datalake',
    loadedIst: '09:50 IST (for the day before)',
    usedOn: 'Plan vs Actual, 7-Day Pipeline actuals, Suggestions, Cast-to-roll times',
    headerRow: 0,
    cols: 9,
    match: /(movement|material_movement|101|102|261|262|311|321|601|602|posting_date|entry_date|entry_time|sender_plant|6103|6107|plan\s*vs\s*actual|cast\s*to\s*roll|not[- ]done|dect|batch_id_key|reversal)/i,
    headers: ['POSTING_DATE_KEY','ENTRY_DATE_KEY','ENTRY_TIME','MOVEMENT_TYPE','MATERIAL_KEY','SENDER_PLANT_KEY','SENDER_STORAGE_LOCATION_KEY','RECEIVING_STORAGE_LOCATION_KEY','BATCH_ID_KEY','QUANTITY'],
    notes: [
      'Movement types: **`101`** receipt, **`261`** issue, **`311`/`321`** transfer, **`601`** dispatch; **`102`, `262`, `602`** reverse them.',
      'Formulas: **Cast** = slabs received. **Rolled** = plates received less plates sent to cutting. **FG** = moved into FG. Also detects moves into `DECT` (defects).',
      'Plant keys (`SENDER_PLANT_KEY`): **`6103`** = Steel Shop (SMS), **`6107`** = Plate Mill (PM).',
      'First **6 characters** of `BATCH_ID_KEY` = **heat number** (links slab, plate, and heat to the order line).',
    ],
  },
  {
    id: 'pm-daily',
    key: 'AngulPlantSummary_Plate_Mill',
    label: 'Plate Mill Daily Report (`AngulPlantSummary_Plate_Mill`) & SMS Check (`AngulPlantSummary_SMS`)',
    source: 'JSPL plant report',
    loadedIst: '15:45 IST',
    usedOn: '7-Day Pipeline (back-up rolling actual when SAP movements are missing), Suggestions',
    headerRow: 0,
    cols: 8,
    match: /(angulplantsummary|daily\s*report|actual_production|mill_tph|yield_percent|ftr_percent|what_went_wrong|htc_fn|htc_q|first\s*time\s*right|suggestions)/i,
    headers: ['Date','Actual_Production','Mill_TPH','Yield_percent','FTR_percent','What_Went_Wrong','HTC_FN','HTC_Q','HTC_Q&T'],
    notes: [
      'Mill\'s own daily figures; backs up rolling actual when SAP movements are missing.',
      '`FTR_percent` = first time right; `HTC_FN`, `HTC_Q`, `HTC_Q&T` = heat-treated MT by class; `What_Went_Wrong` notes operational issues.',
      'Note: `AngulPlantSummary_SMS` (steel shop daily report) is read ONLY to cross-check the casting figure; no screen displays it.',
    ],
  },
  {
    id: 'sap-live',
    key: 'SAP Live Interfaces',
    label: 'SAP Live Interfaces (preferred #1 source for orders, stock & today\'s bills)',
    source: 'SAP live API',
    loadedIst: 'Orders & stock 09:00 & 15:25 IST; today\'s bills every 15 min',
    usedOn: 'Order books, RSS, Order Advisor, Gap Analysis, PM Yard 3D, Promise Date Revision, Slab Design',
    headerRow: 0,
    cols: 15,
    match: /(sap\s*live|live\s*api|live\s*interface|document_date|fi_release_status|fi1_reldt|fi2_reldt|billing_act_theo_wt|rolling_stk|tdc_ref_no|batchheatno|productquantity|today'?s\s*bills|precedence|priority|which\s*source\s*wins)/i,
    headers: ['Document_Date','SBU_RELEASE_DATE','FI_RELEASE_STATUS','FI1_RelDt','FI2_RelDt','Billing_Act_Theo_Wt','Rolling_Stk','TDC_Ref_No','BatchHeatNo','Thickness','Width','Length','ProductQuantity','Today\'s bills (bill, order, batch, MT)'],
    notes: [
      'HIGHEST PRECEDENCE: When a field exists in multiple places, **SAP live wins first**, then JSPL datalake, then Google Sheet.',
      '`Billing_Act_Theo_Wt` sets aim thickness (actual vs theoretical weight); `Rolling_Stk` separates roll orders from stock orders; `TDC_Ref_No` = technical delivery condition.',
      '`BatchHeatNo` + real `Thickness`/`Width`/`Length`/`ProductQuantity` power RSS & Order Advisor matching. Today\'s bills close the gap before the datalake updates.',
    ],
  },
  {
    id: 'autobtr',
    key: 'sheets/autobtr.xlsx',
    label: 'AutoBTR Order & Dispatch Book (built from SAP + datalake; workbook is backup, Dispatch Plan tab still read)',
    source: 'Built from SAP & datalake (Drive backup `sheets/autobtr.xlsx`, ~25 MB)',
    loadedIst: '09:15 (retry to 13:15), 15:40 IST',
    usedOn: 'Dispatch, Marketing, FG Readiness, Dashboard, Build Plan, Payment Reminders, Gap Analysis, Breached Orders, OHT',
    headerRow: 0,
    cols: 20,
    match: /(autobtr|auto\s*btr|auto\s*btp|xlsx|under_loading|pending\s*dispatch|total\s*dispatch|without\s*payment|finance\s*status|tolerence|tolerance\s*clear|non[- ]tolerance|dispatch\s*type|dispatch\s*mode|odc\s*remarks|finishing\s*line|ct\b|ltl\b|breached|payment\s*reminder|oht|marketing)/i,
    headers: ['FG Qty','WIP Qty','TPIP Qty','BTR','Under_Loading','Pending Dispatch Plan','Total Dispatch Plan','Without Payment','Finance Status','Tolerence Clear FG','Dispatch Type','Dispatch Mode','Pending Dispatch Remarks','ODC Remarks','Finishing Line','ROUTE','SO Pr Date','Age SO','Payer','Bal Bill Qty'],
    notes: [
      'The agent builds AutoBTR from SAP + datalake; the Excel workbook (`sheets/autobtr.xlsx`) is a backup, though its **Dispatch Plan** tab is still read.',
      'For live BTR queries in Dashboard One, use `sheets/ebtp.csv` as primary source.',
      '`Under_Loading` = FG already given for loading (left out of new trucks). `Pending Dispatch Plan` = paid FG not yet on a truck; `Total Dispatch Plan` = same + loading.',
      '`Without Payment` & `Finance Status` (`With Pay`, `Partial Pay`, `No Pay`) block trucks & trigger Payment Reminders.',
      'Watch exact raw column typo: `Tolerence Clear FG` (FG inside order tolerance; rest = non-tolerance FG).',
      'Build Plan clubs **ONLY `CT`, `LTL`, and auction `CT`** lines (`RAKE`, `HOLD` excluded from truck clubbing). `ODC Remarks` = over-size load (truck choice). `Finishing Line`/`ROUTE` = online/offline (sets days from WIP to FG).',
    ],
  },
  {
    id: 'slab',
    key: 'sheets/slab-stock.json',
    label: 'Slab Stock Sheet (`sheetId: 0` — slabs waiting to be rolled)',
    source: 'Google Sheet',
    loadedIst: '04:00, 12:00, 20:00 IST',
    usedOn: '7-Day Pipeline, Week Plan rolling queue',
    headerRow: 0,
    cols: 46,
    match: /(slab|slab\s*stock|heat\s*id|rollable|executable|qc\s*clearance|htc|mul|no\s*plan\s*status|pri1|slocation|rolling\s*queue|load\s*time|schedule)/i,
    headers: [
      'SO No','SO Item','Sold-to Party','Batch','Slocation','Plant','BATCH-V_THICKNESS','BATCH-V_WIDTH','BATCH-V_LENGTH',
      'Unres. Stock','Stock in Qly Insp.','Total Qty','BATCH-V_UT_LEVEL','BATCH-V_PMSTLOC','SO-V_SUPPLYCONDITION',
      'SO-X_INT_GRADE','BATCH-P_EXT_GRADE','MaterialCode','Aging','Aging Days','FINAL REMARKS','REMARKS COMPILATION',
      'PM REMARKS','SLAB FOR COIL/EXPORT','SMS REMARKS','PLANNING FILE REMARKS','QC CLEARANCE SLABS','LOCATION',
      'AGING RANGE','INTERNAL GRADE','NO PLAN STATUS','NO PLAN FINAL','Slab Wt','ORDER TYPE','SPECIAL CASE',
      'Grade Type','HTC/NON HTC','HEAT TYPE','ROLLABLE STATUS','MES MID REMARKS','HEAT ID','MUL/NON MUL','UID',
      'NO PLAN REMARKS ','MODE','FI',
    ],
    notes: [
      'Key rule (JARVIS Data Guide): **`EXECUTABLE` in `ROLLABLE STATUS` slabs start the rolling queue** (7-Day Pipeline & Week Plan).',
      '`Slab Wt` / `Total Qty` are MT. `Slocation` includes `PRI1` (Primary slab bay / Plate Mill slab stock).',
    ],
  },
  {
    id: 'balance-heat',
    key: 'sheets/balance-heat.csv',
    label: 'Balance Heat Sheet (`SAP` tab — heats PPC has already issued in SAP)',
    source: 'Google Sheet',
    loadedIst: '01:30 IST; every 15 min from 09:00 to 13:45 IST',
    usedOn: 'Balance Heat, Week Plan',
    headerRow: 0,
    cols: 90,
    match: /(balance\s*heat|heat|sms|caster|ccm|casting|campaign|yield|mother\s*plate|trim|end\s*cut|otif|transfer\s*to\s*pm|release\s*\/\s*derelease|casting\s*status|open\s*heat)/i,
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
    notes: [
      'CRITICAL RULE (JARVIS Data Guide): **Only `OPEN` lines in `casting status` count** (NOT `CLOSE`). Groups open heats by thickness, width, and grade (`Campaign Plan No`, `Sales document no`, `Grade Casting`, `Thickness`, `Width`).',
      'Added to Week Plan manually, or **automatically when Hybrid plan switch is ON**.',
      'Watch duplicate column names: `Created On` (74), `Release / Derelease` (79), `Freeze` (80).',
    ],
  },
  {
    id: 'plan-uid',
    key: 'Plan UID Bot (live Sheet1!A:B)',
    label: 'Plan UID Sheet (`Sheet1` + `ROAD-PR` tab — rake, hold & rush-road marks)',
    source: 'Google Sheet',
    loadedIst: '04:30, 12:00, 18:30 IST',
    usedOn: 'Week Plan, Rush Orders, Rake Planner',
    headerRow: 0,
    cols: 2,
    match: /(plan\s*uid|road-pr|rush\s*order|rake|actual\s*plan|siding|brgt|dkae|fut|gfcj|gspr|mode)/i,
    headers: ['UID', 'MODE', 'ROAD-PR tab: UID (urgent road orders)'],
    notes: [
      '`MODE`: **`RAKE`** = by rake, **`HOLD`** = kept out of the week, else **road**. `ROAD-PR` tab marks urgent road orders (shown first in Week Plan / Rush orders).',
      'Joined with EBTP (`sheets/ebtp.csv`) on `UID` (`SO No.` + `SOItm`).',
    ],
  },
  {
    id: 'mp-segment-kam',
    key: 'MP Length Rule / SEGMENT / KAM (Google Sheets)',
    label: 'MP Length Rule, Segment & KAM Contact Sheets',
    source: 'Google Sheet',
    loadedIst: 'MP Length Rule & Segment: 05:00 IST · KAM contact sheet: with AutoBTR load (09:15/15:40 IST)',
    usedOn: 'Slab Design, Order Advisor, Grade Clubbing Matrix, Marketing, Payment Reminders, Breached Orders',
    headerRow: 0,
    cols: 9,
    match: /(mp\s*length|mother\s*plate|segment|grade\s*segment|clubbing|kam|sales\s*manager|contact\s*sheet|reminder|column\s*h)/i,
    headers: ['MP Length Rule: Column A (plate thickness), Column H (longest mother plate)', 'SEGMENT: Sold To Party Name, Segment, Internal Grade, Grade Segment', 'KAM: Customer Code, KAM Name'],
    notes: [
      '**MP Length Rule**: Column A = plate thickness, Column H = longest mother plate (caps mother plate length in Slab Design & Order Advisor).',
      '**KAM Contact Sheet**: links `Customer Code` → `KAM Name` (decides which sales manager gets Payment Reminders & Breached Order alerts).',
    ],
  },
  {
    id: 'truck-caster',
    key: 'Instavans & Uploads (Vehicle Exit, Freight, Transporter Share, Caster)',
    label: 'Vehicle Exit (Instavans), Freight/Transporter & Caster/Casting Sequence Uploads',
    source: 'Instavans (07:15 IST) & manual file uploads (when uploaded)',
    loadedIst: 'Vehicle exit report: 07:15 IST · Freight, Transporter, Caster & Casting sequence: when uploaded',
    usedOn: 'Vehicle Exit and TAT, Build Plan, Week Plan, Heat minutes',
    headerRow: 0,
    cols: 0,
    match: /(instavans|vehicle\s*exit|tat\b|turnaround|gate\s*in|gate\s*out|tare\s*weight|gross\s*weight|loading\s*in|carrying\s*capacity|delay\s*reason|truck|road|sob|transporter|freight|marketing\s*freight|unload|caster\s*register|casting\s*sequence|cast\s*start|heat\s*minutes)/i,
    headers: [
      'Vehicle Exit (Instavans): Registration Time, Gate In, Tare Weight, Loading In/Out, Gross Weight, Gate Out, Load Qty (MT), Vehicle Carrying Capacity, Delay Reason',
      'Freight file (*-FR.xlsx): Destination, State, Transporter Freight, Marketing Freight',
      'Transporter share (*-SOB.xlsx): State, share % per transporter',
      'Caster register: Date, Slab id, SO, Width, Thick, Weight, Grade, Seq',
      'PPC casting sequence: SEQ, SEC, WIDTH, GRADE, CAST START',
    ],
    notes: [
      '**Vehicle Exit & TAT**: total time = `Gate In` to `Gate Out` (hours per step); shows truck utilization & delay reasons.',
      '**Freight file**: shows state, freight cost, and gain/loss (`Marketing Freight` vs `Transporter Freight`) — **NEVER changes truck grouping**.',
      '**Transporter share (`*-SOB.xlsx`)**: suggests a transporter per truck. Newest file per suffix tag wins in `TruckDashboard-DataBase`.',
      '**Caster register**: links real heats to planned heats & calibrates real minutes per heat. **PPC casting sequence**: puts PPC\'s own sequence into the Week Plan via chat.',
    ],
  },
  {
    id: 'ppc-inputs',
    key: 'PPC Inputs (Admin tab — versioned with history)',
    label: 'PPC Inputs (Admin-typed planning parameters & switches)',
    source: 'Typed by PPC (admins only; every change keeps history)',
    loadedIst: 'At once when saved',
    usedOn: 'Inputs, Week Plan, 7-Day Pipeline, FG Readiness, Slab Design, Order Summary',
    headerRow: 0,
    cols: 10,
    match: /(wip\s*matrix|cutting\s*capacity|cast\s*to\s*roll|fg\s*release\s*share|heat\s*minutes|equip\s*matrix|srph|tmcp|hybrid\s*plan|assigned\s*heats|priority\s*list|exclusion\s*list|planning\s*approach|ppc\s*input)/i,
    headers: ['WIP Matrix','Cutting capacity','Cast to roll times','FG release share','Heat minutes','Equip Matrix','SRPH table (normal & TMCP)','Hybrid plan (ON/OFF)','Assigned heats, priority & exclusion lists','Planning approach [UAT only]'],
    notes: [
      '**WIP Matrix**: days from each location to FG by HTC class, online or offline.',
      '**Cutting capacity**: MT/day online & offline (caps how much rolled MT moves each day).',
      '**Cast to roll times & FG release share**: hours cast→roll; % of due WIP turning FG.',
      '**Heat minutes & Equip Matrix**: minutes/heat by slab size; machine availability & T/min.',
      '**SRPH table (normal & TMCP)**: slabs rolled per hour by plate thickness & width.',
      '**Hybrid plan switch**: when **ON**, plan on **BTP** (`BTC - ISSUED`) and auto-include open SAP heats from Balance Heat.',
      '**Planning approach `[UAT only]`**: OTIF, TPH, or Balanced.',
    ],
  },
  {
    id: 'agent-results',
    key: 'Agent Results (Saved plans, frozen history, trucks & OTIF)',
    label: 'Agent\'s Own Results (history for Plan vs Actual & Trends)',
    source: 'Generated by the agent as each plan runs',
    loadedIst: 'As each plan runs (Week Plan auto-submitted Wednesday 22:00 IST if PPC hasn\'t)',
    usedOn: 'Week Plan, Compliance, Dashboard, Plan vs Actual, Planned Dispatch, Gap Analysis',
    headerRow: 0,
    cols: 4,
    match: /(week\s*plan\s*version|wednesday\s*22|frozen|7[- ]day\s*pipeline|plan\s*vs\s*actual|compliance|daily\s*stock|otif\s*history|saved\s*plan|auto[- ]submit)/i,
    headers: ['Week Plan versions','Frozen 7-Day Pipeline','Trucks and rakes','Daily stock and OTIF history'],
    notes: [
      '**Week Plan versions**: saved weekly (Thursday to Wednesday); submitted **automatically on Wednesday 22:00 IST** if PPC has not submitted it.',
      '**Frozen 7-Day Pipeline**: daily casting, rolling, FG & dispatch plan compared line-by-line against actuals.',
      '**Trucks & rakes**: saved/submitted loads closed against real invoices (`>= 95%` billed).',
      '**Daily stock & OTIF history**: one snapshot per day; OTIF compares issued MT vs `SO_PROMISE_DATE`.',
    ],
  },
];

// Official "Feature to data: quick lookup" table from page 6 of the JARVIS Data Guide.
export const FEATURE_DATA_MAP = [
  { screen: 'Dashboard', does: 'Stage tiles, trends, OTIF, order book', data: 'Both order books (BTPDATA & AutoBTR), open order book, billing, daily history', match: /dashboard|stage\s*tile|otif|trend/i },
  { screen: 'Dashboard: 7-Day Pipeline', does: 'Casting, rolling, FG and dispatch for 7 days, with actuals', data: 'Submitted Week Plan, Slab Stock sheet, stock, AutoBTR, SRPH, WIP Matrix, Cutting capacity, FG release share; actuals from SAP movements & billing', match: /7[- ]day\s*pipeline|pipeline/i },
  { screen: 'Dashboard: HTC Executable', does: 'Heat-treated orders that can be run now', data: 'BTPDATA: Remarks, BTR, BTC, stock by stage', match: /htc\s*exec|heat[- ]treated/i },
  { screen: 'Order summary', does: 'Balance by product type, thickness, supply condition', data: 'BTPDATA, SRPH table', match: /order\s*summary/i },
  { screen: 'Slab Design', does: 'Slab size and count per order', data: 'BTPDATA, MP Length Rule & segment sheets, Hybrid plan', match: /slab\s*design|mother\s*plate/i },
  { screen: 'Week Plan (with Rush orders)', does: 'Heats per day, Thursday to Wednesday', data: 'Slab Design, Plan UID sheet, Slab Stock sheet, Balance Heat, SRPH, Equip Matrix, Heat minutes, PPC lists, caster files', match: /week\s*plan|rush\s*order|road-pr/i },
  { screen: 'Balance Heat', does: 'Open heats issued in SAP', data: 'Balance Heat sheet (OPEN lines only), compared with Week Plan', match: /balance\s*heat|open\s*heat/i },
  { screen: 'Plan vs Actual (with Compliance)', does: 'What was planned and what was done, with reasons', data: 'Frozen plans, SAP movements, billing, reasons typed by PPC', match: /plan\s*vs\s*actual|compliance/i },
  { screen: 'Promise Date Revision', does: 'Our own date against the promise date', data: 'BTPDATA dates & balances, Week Plan, SRPH, WIP Matrix', match: /promise\s*date\s*rev/i },
  { screen: 'FG Readiness', does: 'When WIP and rolled plates become FG', data: 'AutoBTR, stock, WIP Matrix, Week Plan', match: /fg\s*readiness|wip\s*to\s*fg/i },
  { screen: 'OHT', does: 'Orders waiting for finance release', data: 'BTPDATA, Order Advisor checks', match: /\boht\b|finance\s*release/i },
  { screen: 'Suggestions', does: 'Findings, stage times, mill results', data: 'SAP movements, plate mill daily report, saved plans. WIP to FG forecast [UAT only]', match: /suggestion/i },
  { screen: 'Build Plan, Planned Dispatch, 7-Day View, Day-wise', does: 'Trucks and rakes, and their status', data: 'AutoBTR, yard stock by layer, billing, freight & transporter files, Plan UID sheet', match: /build\s*plan|planned\s*dispatch|day[- ]wise/i },
  { screen: 'Gap Analysis', does: 'Submitted trucks against real bills, and why', data: 'Submitted loads, billing, today\'s SAP bills, AutoBTR payment', match: /gap\s*analysis/i },
  { screen: 'Dispatch Bay, Vehicle Exit and TAT', does: 'Loading by bay; truck waiting time', data: 'Billing & stock; Instavans report', match: /dispatch\s*bay|vehicle\s*exit|\btat\b/i },
  { screen: 'PM Yard 3D', does: 'Plates by bay, bin and layer', data: 'Stock (ZSTK), billed plates, AutoBTR', match: /pm\s*yard|3d\s*yard/i },
  { screen: 'Marketing', does: 'Breached & hold orders, payment reminders', data: 'AutoBTR, KAM sheet, BTPDATA value per MT', match: /marketing|breached|payment\s*reminder/i },
  { screen: 'Order Advisor, Find RSS stock', does: 'Can we make it, or serve it from stock?', data: 'BTPDATA, SRPH, MP Length Rule, RSS stock', match: /order\s*advisor|find\s*rss/i },
  { screen: 'RSS Agent', does: 'Plates without a live order, matched to buyers', data: 'Stock, SAP live stock sizes, open order book', match: /rss\s*agent|\brss\b|ready\s*stock\s*for\s*sale/i },
  { screen: 'LC expiry mail; Dispatch & OTS message', does: 'Both sent at 09:00 IST', data: 'Open order book, stock; both order books, plate ages', match: /lc\s*expiry|ots\s*message|09:00/i },
];

export const PPC_GLOSSARY = [
  'PRECEDENCE: If the same field exists in more than one place → **SAP live FIRST**, then **JSPL datalake**, then **Google Sheet**.',
  'PLANTS: **`6103`** = Steel Shop (SMS), **`6107`** = Plate Mill (PM), Angul. Raigarh & HSM are NOT covered by the Angul guide.',
  'UID = `SO No.` + `SOItm` (joins every dataset to the exact order line).',
  'BTR = **Balance to Roll** (`order less produced`, EBTP col 37 `BTR`; `BTR_2` col 219; with tol = `BTR TOL`).',
  'BTC = **Balance to Cast** (`BTR less Slab Stock`).',
  'BTP = **Balance to Produce** (`BTC less ISSUED`; replaces BTC when the **Hybrid plan** switch is ON).',
  'BTS = Balance to Slab (MT). `ISSUED *` = heats already planned/casting in SAP (sheet-only). `READY *` = MT ready to dispatch (sheet-only). `NO PLAN *` = slab MT with no plan (sheet-only, added to Slab Stock for total slabs).',
  '`Revised Promise date remark *` = **net sales value per MT** (despite its column name — turns MT into ₹).',
  'Released BTR (exact OSR rule) = sum of `BTR` where `Remarks` ∈ {`Captive`, `SBU Released`, `FI Released`, `FI Released(2)`}.',
  'FG vs WIP vs Defective: **`FG`, `ZFST`, `NCOS` = Finished Goods (FG)**. **`DECT` = defective (NOT FG)**. `WIP`, `HOLD`, `TPIP`, `RWIP`, `HWIP`, `WIPH`, `TEMP`, `QNCH`, `TEST`, `TEM1`, `TRAL`, `REAP`, `PRI1` = NOT finished / WIP / slab bay.',
  'HTC = Heat-treated class (`FN`, `Q`, `Q/T`). `MATERIAL_NO` prefix: `PA_` = plate, `SA_` = slab.',
  'PGI = Goods issued from SAP (`PGI_QTY >= ORDER_QTY` = in full for OTIF). Billing `FKSTO = X` = cancelled; `>= 95%` billed closes plan lines up to `plan date + 1 day`.',
  'SAP Movements: `101` receipt, `261` issue, `311/321` transfer, `601` dispatch; `102/262/602` reverse them. First 6 chars of `BATCH_ID_KEY` = heat.',
  'Finance Status: `With Pay`, `No Pay`, `Partial Pay`. VAG Status: `NON VAG`, `NON HTC VAG`, `HTC VAG`, `DEFENCE QnT`.',
  'UAT-only items (not on prod yet): `FACT_INVENTORY_2pm` (~17:05 IST), `WIP to FG forecast` (Suggestions), `Planning approach` (`OTIF`/`TPH`/`Balanced`).',
  'Dates in Google Sheets (`UNFORMATTED_VALUE`) are Excel serial numbers (offset `25569`). All schedules & "today" use **IST (`UTC+05:30`)**.',
];

// Core persistent lessons WITH explicit keywords so chat.js `recallLessons()` ALWAYS matches them accurately.
export const CORE_SCHEMA_LESSONS = [
  {
    id: 'core-precedence-scope',
    rule: 'This assistant\'s ONLY live data sources are (1) Synced sheets in Dashboard One, (2) Open Dashboard One pages, and (3) Internet (weather, news, markets). JARVIS Data Guide names (SAP live API, ZSD_OTS_OPEN_100D, FACT_INVENTORY_View, BILL_DOC_MASTER_View, Instavans) are reference definitions & business rules only — never claim direct live SQL/SAP access. Plants: 6103 = SMS, 6107 = Plate Mill Angul. Raigarh & HSM are NOT covered.',
    keywords: ['source', 'precedence', 'priority', 'sap', 'datalake', 'sheet', 'synced', 'internet', 'dashboard', 'plant', '6103', '6107', 'angul', 'raigarh', 'hsm', 'guide', 'dataset', 'data'],
    scope: 'global',
    source: 'jarvis-data-guide-2026-12-28',
  },
  {
    id: 'core-ebtp-btr',
    rule: 'BTR ("Balance to Roll" = order − produced) lives in EBTP/BTPDATA (`sheets/ebtp.csv`, LIVE tab, col 37 `BTR`; `BTR_2` is col 219). BTC = BTR − Slab Stock. BTP ("Balance to Produce") = BTC − ISSUED (replaces BTC when Hybrid plan switch is ON).',
    keywords: ['btr', 'btc', 'btp', 'bts', 'ebtp', 'btpdata', 'balance', 'roll', 'cast', 'produce', 'issued', 'hybrid', 'slab stock'],
    scope: 'global',
    source: 'jarvis-data-guide-2026-12-28',
  },
  {
    id: 'core-released-btr',
    rule: 'In EBTP, "Released" orders are defined strictly by `Remarks` in {"Captive", "SBU Released", "FI Released", "FI Released(2)"} (case-insensitive, matching Order Status Report).',
    keywords: ['released', 'release', 'btr', 'ebtp', 'remarks', 'captive', 'sbu', 'osr', 'order status'],
    scope: 'global',
    source: 'core-schema',
  },
  {
    id: 'core-sheet-only-fields',
    rule: 'In BTPDATA, `Slab Stock *`, `ISSUED *`, `READY *`, `NO PLAN *`, and `Revised Promise date remark *` still come from Google Sheets (late sheet = late figures). `Revised Promise date remark *` actually holds NET SALES VALUE per MT (turns MT into rupees).',
    keywords: ['revised promise', 'promise date remark', 'rupee', 'inr', 'value', 'net sales', 'no plan', 'ready', 'issued', 'late', 'sheet', 'btpdata'],
    scope: 'global',
    source: 'jarvis-data-guide-2026-12-28',
  },
  {
    id: 'core-fg-locations',
    rule: 'In ZSTK (`FACT_INVENTORY_View` / `sheets/zstk.json`), FG locations are ONLY `FG`, `ZFST`, and `NCOS`. `DECT` is defective (NOT FG). `WIP`, `HOLD`, `TPIP`, `RWIP`, `HWIP`, `WIPH` are NOT finished. `MATERIAL_NO` prefix `PA_` = plate, `SA_` = slab. No live order = RSS.',
    keywords: ['fg', 'zfst', 'ncos', 'dect', 'wip', 'defective', 'slocation', 'location', 'zstk', 'fact_inventory', 'rss', 'material_no', 'finished'],
    scope: 'global',
    source: 'jarvis-data-guide-2026-12-28',
  },
  {
    id: 'core-zstk-hdr',
    rule: 'In `sheets/zstk.json`, row 0 is blank and the real header row is row 1. Trim spaces from `   Unrestr.` and `  Total Qty`.',
    keywords: ['zstk', 'header', 'unrestr', 'total qty', 'plate stock', 'row'],
    scope: 'global',
    source: 'core-schema',
  },
  {
    id: 'core-zstk-cust-join',
    rule: 'ZSTK (`sheets/zstk.json`) has NO Customer column. To search plates by customer name (e.g., Suzlon Energy, GRI Towers, Sany), ALWAYS join `ZSTK.SO No` + `SO Item` (= `UID`, fallback `SO No`) against EBTP (`sheets/ebtp.csv`) `Sold To Party Name`.',
    keywords: ['zstk', 'customer', 'party', 'suzlon', 'gri', 'sany', 'join', 'plate', 'oldest', 'so no', 'uid'],
    scope: 'global',
    source: 'core-schema',
  },
  {
    id: 'core-billing-movements',
    rule: 'Billing (`BILL_DOC_MASTER_View`): `FKSTO = X` means CANCELLED (exclude); `>= 95%` billed closes plan lines up to plan date + 1 day; column typo is `MODE_OF_TRANPORT`. SAP Movements (`FACT_QUALITY_MATERIAL_MOVEMENT_View`): 101 receipt, 261 issue, 311/321 transfer, 601 dispatch (102/262/602 reverse); first 6 chars of `BATCH_ID_KEY` = heat.',
    keywords: ['bill', 'billing', 'invoice', 'fksto', 'cancelled', 'movement', '101', '261', '311', '321', '601', '102', '262', '602', 'heat', 'batch_id_key', 'mode_of_tranport', 'dispatch', '95%'],
    scope: 'global',
    source: 'jarvis-data-guide-2026-12-28',
  },
  {
    id: 'core-build-plan-rules',
    rule: 'AutoBTR typo: `Tolerence Clear FG`. Build Plan clubs ONLY `CT`, `LTL`, and auction `CT` lines (leaves out `Under_Loading`). Freight file NEVER changes truck grouping. Balance Heat counts ONLY `OPEN` lines. Slab Stock `EXECUTABLE` slabs start the rolling queue. Week Plan auto-submits Wed 22:00 IST.',
    keywords: ['autobtr', 'tolerence', 'build plan', 'under_loading', 'freight', 'club', 'ct', 'ltl', 'auction', 'balance heat', 'open', 'executable', 'week plan', 'wednesday', '22:00'],
    scope: 'global',
    source: 'jarvis-data-guide-2026-12-28',
  },
  {
    id: 'core-dates-ist',
    rule: 'Raw sheet date columns (`Crtn Dt`, `SO Date`, `SBU Rel. DT`, `FI Rel Dt(1)/(2)`, `Created On`, `Last GR Dt`) are Excel serial numbers (offset 25569). All schedules, "today", and load times use IST (UTC+05:30).',
    keywords: ['date', 'time', 'ist', 'schedule', 'loaded', 'refresh', 'serial', 'crtn', 'today', 'when'],
    scope: 'global',
    source: 'core-schema',
  },
];

export function getRelevantSchemaContext(query) {
  const q = String(query || '').trim();
  if (!q) return '';
  const askOverview = /(all\s+data|data\s*guide|datasets?|all\s+tables|all\s+columns|load\s+time|refresh\s+schedule|which\s+screen|what\s+data|jarvis)/i.test(q);
  const hits = RAW_SHEETS.filter((s) => s.match.test(q));
  const featHits = FEATURE_DATA_MAP.filter((f) => f.match.test(q));
  if (!askOverview && !hits.length && !featHits.length) return '';

  const parts = [];
  if (askOverview) {
    parts.push(
      `#### ${AGENT_DATA_GUIDE_META.title} (${AGENT_DATA_GUIDE_META.source}, ${AGENT_DATA_GUIDE_META.date})\n` +
      `- Actual Runtime Sources: ${AGENT_DATA_GUIDE_META.actualSources}\n` +
      `- Scope: ${AGENT_DATA_GUIDE_META.scope}\n` +
      `- Precedence: ${AGENT_DATA_GUIDE_META.precedence}\n` +
      `- Caveat: ${AGENT_DATA_GUIDE_META.caveat}\n` +
      `- Datasets (IST schedules):\n` +
      RAW_SHEETS.map((s) => `  • **${s.label}** (\`${s.key}\`) — ${s.source} · Loaded: ${s.loadedIst}`).join('\n'),
    );
  }
  const sheetLimit = askOverview ? 0 : 3;
  for (const s of hits.slice(0, sheetLimit)) {
    const hdrLine = s.headers.length
      ? `Key/exact columns (${s.cols || s.headers.length}): ${s.headers.join(', ')}`
      : `(${s.label})`;
    parts.push(
      `#### ${s.label} — \`${s.key}\`\n` +
      `Source: ${s.source} · Loaded: ${s.loadedIst} · Used on: ${s.usedOn}\n` +
      `${hdrLine}\n` +
      s.notes.map((n) => `- ${n}`).join('\n'),
    );
  }
  if (featHits.length) {
    parts.push(
      `#### Screen → Data Lookup\n` +
      featHits.slice(0, 6).map((f) => `- **${f.screen}**: ${f.does} → *${f.data}*`).join('\n'),
    );
  }
  parts.push(`#### PPC Glossary & Rules\n${PPC_GLOSSARY.map((g) => `- ${g}`).join('\n')}`);
  return parts.join('\n\n').slice(0, 8200);
}

export function getAllSchemaSummary() {
  return RAW_SHEETS.map((s) => ({
    id: s.id,
    key: s.key,
    label: s.label,
    source: s.source,
    loadedIst: s.loadedIst,
    usedOn: s.usedOn,
    cols: s.cols,
    headerRow: s.headerRow,
    headerCount: s.headers.length,
  }));
}
