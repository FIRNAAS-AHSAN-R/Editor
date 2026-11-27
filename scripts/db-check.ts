// quick manifest inspector — usage: bun scripts/db-check.ts [delete-all]
import fs from 'fs';

interface Man {
  videos?: { id: string; originalName?: string; fileName?: string }[];
  audios?: { id: string; name?: string; fileName?: string }[];
  presets?: unknown[];
}

const manPath = 'media/manifest.json';
const man: Man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
console.log('videos:', man.videos?.length ?? 0, (man.videos ?? []).map((v) => v.originalName ?? v.fileName));
console.log('audios:', man.audios?.length ?? 0, (man.audios ?? []).map((a) => a.name ?? a.fileName));

if (process.argv[2] === 'delete-all') {
  man.videos = [];
  man.audios = [];
  fs.writeFileSync(manPath, JSON.stringify(man, null, 2));
  console.log('cleared media manifest');
}
