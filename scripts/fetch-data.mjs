// 過去の当選番号を取得して data.json を生成する（依存なし、Node 18+）
// 出典: thekyo.jp（ロト7/ロト6/ミニロト）、taka-lat.com（ナンバーズ3/4）
// いずれも公式発表をもとにしたデータで、正確性は保証されません。
// 取得元はCORS非対応のためブラウザから直接読めない。GitHub Actionsで
// 定期実行して data.json をリポジトリに置き、ページは同一オリジンで読む。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data.json');

const SOURCES = [
  { key:'loto7',    url:'https://loto7.thekyo.jp/data/loto7.csv',       encoding:'shift_jis', kind:'unique', count:7, min:1, max:37 },
  { key:'loto6',    url:'https://loto6.thekyo.jp/data/loto6.csv',       encoding:'shift_jis', kind:'unique', count:6, min:1, max:43 },
  { key:'miniloto', url:'https://miniloto.thekyo.jp/data/miniloto.csv', encoding:'shift_jis', kind:'unique', count:5, min:1, max:31 },
  { key:'numbers3', url:'https://taka-lat.com/Numbers3/DownLoadCsv',   encoding:'utf-8',     kind:'digits', count:3 },
  { key:'numbers4', url:'https://taka-lat.com/Numbers4/DownLoadCsv',   encoding:'utf-8',     kind:'digits', count:4 },
];

// 簡易CSVパーサ（引用符・引用符内のカンマ/改行に対応）
function parseCsv(text){
  const rows = [];
  let row = [], field = '', inQuotes = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++){
    const c = text[i];
    if (inQuotes){
      if (c === '"'){
        if (text[i+1] === '"'){ field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ','){ row.push(field); field = ''; }
    else if (c === '\n' || c === '\r'){
      if (c === '\r' && text[i+1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}

function parseSource(src, text){
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('行数が少なすぎます');
  const header = rows[0].map(h => h.trim());
  const draws = [];
  let latestRound = 0, latestDate = '';
  for (const row of rows.slice(1)){
    const round = Number(row[0]);
    const date = (row[1] || '').trim();
    if (!Number.isInteger(round) || round <= 0 || !/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(date)) continue;
    let nums = null;
    if (src.kind === 'digits'){
      const raw = String(row[2] || '').trim();
      if (/^\d+$/.test(raw)){
        const padded = raw.padStart(src.count, '0');
        if (padded.length === src.count) nums = padded.split('').map(Number);
      }
    } else {
      const vals = row.slice(2, 2 + src.count).map(v => Number(v));
      if (vals.length === src.count &&
          vals.every(v => Number.isInteger(v) && v >= src.min && v <= src.max) &&
          new Set(vals).size === src.count)
        nums = vals.sort((a,b) => a-b);
    }
    if (!nums) continue;
    draws.push(nums);
    if (round >= latestRound){ latestRound = round; latestDate = date; }
  }
  if (draws.length < 100) throw new Error(`有効な抽選データが少なすぎます (${draws.length}件)`);
  return { latestRound, latestDate, draws, header: header.slice(0, 3) };
}

async function fetchSource(src){
  const res = await fetch(src.url, {
    headers: { 'user-agent': 'Quantum-Generation data updater (personal use)' },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const text = new TextDecoder(src.encoding).decode(buf);
  return parseSource(src, text);
}

async function main(){
  let previous = null;
  if (existsSync(OUT)){
    try { previous = JSON.parse(readFileSync(OUT, 'utf8')); } catch { previous = null; }
  }
  const games = {};
  let okCount = 0;
  for (const src of SOURCES){
    try {
      const data = await fetchSource(src);
      games[src.key] = { latestRound: data.latestRound, latestDate: data.latestDate, draws: data.draws };
      okCount++;
      console.log(`${src.key}: OK ${data.draws.length}回分 最新 第${data.latestRound}回 (${data.latestDate})`);
    } catch (err) {
      console.error(`${src.key}: 取得失敗 ${err.message}`);
      if (previous?.games?.[src.key]?.draws?.length){
        games[src.key] = previous.games[src.key];
        console.error(`${src.key}: 前回のデータを保持します (${games[src.key].draws.length}回分)`);
      }
    }
  }
  if (okCount === 0){
    console.error('全ての取得元に失敗しました。data.json は上書きしません。');
    process.exit(1);
  }
  const out = { updatedAt: new Date().toISOString(), games };
  writeFileSync(OUT, JSON.stringify(out) + '\n');
  console.log(`data.json を書き出しました (成功 ${okCount}/${SOURCES.length})`);
}

main().catch(err => { console.error(err); process.exit(1); });
