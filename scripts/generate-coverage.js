import { readdir, readFile } from 'node:fs/promises';
import { CoverageReport } from 'monocart-coverage-reports';

const report = new CoverageReport({
  name: 'LeetoGit Browser Code Coverage',
  outputDir: './coverage-reports',
  reports: ['v8', 'console-details'],
  cleanCache: true,
});

const files = await readdir('coverage-data');

let totalEntries = 0;

for (const file of files) {
  if (!file.endsWith('.json')) continue;

  const data = JSON.parse(await readFile(`coverage-data/${file}`, 'utf8'));

  totalEntries += data.length;

  await report.add(data);
}

if (!totalEntries) {
  throw new Error('No application coverage collected');
}

const result = await report.generate();

if (!result) {
  throw new Error('Coverage report generation failed');
}

console.log(`Collected ${totalEntries} script entries.`);
console.log('Report directory: coverage-reports');
