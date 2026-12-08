// Streaming reader for the first worksheet of very large .xlsx files.
//
// SheetJS parses a whole worksheet XML as one string, which silently yields no
// rows once the sheet nears Node's string limit (the FG extract's sheet is
// ~450 MB). This reads the zip directly, inflates the sheet as a stream and
// scans <row> elements as they arrive. Dependency-free: node:zlib + node:fs.
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { createInflateRaw, inflateRawSync } from 'node:zlib';

async function readZipDirectory(path) {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const tailSize = Math.min(size, 65557);
    const tail = Buffer.alloc(tailSize);
    await handle.read(tail, 0, tailSize, size - tailSize);
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error('Not a zip file (no end-of-central-directory).');
    const count = tail.readUInt16LE(eocd + 10);
    const dirSize = tail.readUInt32LE(eocd + 12);
    const dirOffset = tail.readUInt32LE(eocd + 16);
    if (dirOffset === 0xffffffff) throw new Error('Zip64 archives are not supported.');
    const dir = Buffer.alloc(dirSize);
    await handle.read(dir, 0, dirSize, dirOffset);
    const entries = new Map();
    let pos = 0;
    for (let i = 0; i < count; i += 1) {
      if (dir.readUInt32LE(pos) !== 0x02014b50) throw new Error('Corrupt zip directory.');
      const nameLength = dir.readUInt16LE(pos + 28);
      const extraLength = dir.readUInt16LE(pos + 30);
      const commentLength = dir.readUInt16LE(pos + 32);
      entries.set(dir.toString('utf8', pos + 46, pos + 46 + nameLength), {
        method: dir.readUInt16LE(pos + 10),
        compressedSize: dir.readUInt32LE(pos + 20),
        localOffset: dir.readUInt32LE(pos + 42),
      });
      pos += 46 + nameLength + extraLength + commentLength;
    }
    const withDataStart = async (entry) => {
      const header = Buffer.alloc(30);
      await handle.read(header, 0, 30, entry.localOffset);
      return {
        ...entry,
        start: entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28),
      };
    };
    const located = new Map();
    for (const [name, entry] of entries) located.set(name, await withDataStart(entry));
    return located;
  } finally {
    await handle.close();
  }
}

function entryStream(path, entry) {
  const raw = createReadStream(path, { start: entry.start, end: entry.start + entry.compressedSize - 1 });
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error(`Unsupported zip compression method ${entry.method}.`);
  return raw.pipe(createInflateRaw());
}

async function readEntry(path, entry) {
  const chunks = [];
  for await (const chunk of createReadStream(path, { start: entry.start, end: entry.start + entry.compressedSize - 1 })) chunks.push(chunk);
  const data = Buffer.concat(chunks);
  return (entry.method === 8 ? inflateRawSync(data) : data).toString('utf8');
}

const decodeEntities = (text) => text
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function textOf(xml) {
  let out = '';
  for (const match of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) out += match[1];
  return decodeEntities(out);
}

function columnIndex(ref) {
  let index = 0;
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i);
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  return index - 1;
}

/** Returns { sheetName, rows } for the first worksheet; rows[i] is spreadsheet row i + 1. */
export async function readFirstSheetRows(path) {
  const entries = await readZipDirectory(path);
  const need = (name) => {
    const entry = entries.get(name);
    if (!entry) throw new Error(`${name} is missing from the workbook.`);
    return entry;
  };
  const workbookXml = await readEntry(path, need('xl/workbook.xml'));
  const sheetName = decodeEntities(workbookXml.match(/<sheet\b[^>]*\bname="([^"]*)"/)?.[1] || '');
  const sharedStrings = entries.has('xl/sharedStrings.xml')
    ? [...(await readEntry(path, entries.get('xl/sharedStrings.xml'))).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
    : [];

  const rows = [];
  let pending = '';
  const rowPattern = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  const cellPattern = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  const attr = (attrs, name) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

  function consume(final) {
    rowPattern.lastIndex = 0;
    let consumed = 0;
    let match;
    while ((match = rowPattern.exec(pending))) {
      consumed = rowPattern.lastIndex;
      const number = Number(attr(match[1], 'r')) || rows.length + 1;
      const row = [];
      cellPattern.lastIndex = 0;
      const body = match[2] || '';
      let cell;
      while ((cell = cellPattern.exec(body))) {
        const ref = attr(cell[1], 'r');
        const type = attr(cell[1], 't');
        const inner = cell[2] || '';
        let value = null;
        if (type === 'inlineStr') value = textOf(inner);
        else {
          const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
          if (v !== undefined) {
            if (type === 's') value = sharedStrings[Number(v)] ?? null;
            else if (type === 'str') value = decodeEntities(v);
            else if (type === 'b') value = v === '1';
            else if (type === 'e') value = null;
            else value = Number(v);
          }
        }
        row[ref ? columnIndex(ref) : row.length] = value;
      }
      for (let i = 0; i < row.length; i += 1) if (row[i] === undefined) row[i] = null;
      while (rows.length < number - 1) rows.push([]);
      rows[number - 1] = row;
    }
    pending = pending.slice(consumed);
    if (final) pending = '';
  }

  const stream = entryStream(path, need('xl/worksheets/sheet1.xml'));
  stream.setEncoding('utf8');
  for await (const chunk of stream) {
    pending += chunk;
    // Only scan once at least one row has closed; keep the open tail for the next chunk.
    if (pending.includes('</row>')) consume(false);
  }
  consume(true);
  return { sheetName, rows };
}
