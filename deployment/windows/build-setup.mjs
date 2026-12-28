// Construit l'installateur hors ligne de Caisse POS pour Windows :
//   node deployment/windows/build-setup.mjs [--out E:\]
// Résultat : deployment/windows/out/CaissePOS-Setup.exe (et le dossier CaissePOS
// prêt à copier). Utilise le Node.js et le PostgreSQL de ce PC : aucun
// téléchargement autre que les paquets npm de production du serveur.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const outDir = path.join(here, 'out');
const stage = path.join(outDir, 'CaissePOS');
const pgHome = process.env.PG_HOME || 'C:/Program Files/PostgreSQL/17';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const outArg = process.argv.indexOf('--out');
const copyTo = outArg > 0 ? process.argv[outArg + 1] : null;
// --package-only : réutilise le dossier out/CaissePOS déjà préparé.
const packageOnly = process.argv.includes('--package-only');

const step = (message) => console.log(`\n==> ${message}`);
const run = (cmd, args, cwd = repo) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: cmd.endsWith('.cmd') });
const copy = (from, to, filter) => fs.cpSync(from, to, { recursive: true, filter, dereference: true });

if (!packageOnly) {
step('Compilation (types, serveur, back-office)');
run(npm, ['run', 'build']);

step('Préparation du dossier');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

step('Serveur : code compilé et dépendances de production');
const backendSrc = path.join(repo, 'apps/backend');
const backend = path.join(stage, 'app/backend');
copy(path.join(backendSrc, 'dist'), path.join(backend, 'dist'), (src) => !src.endsWith('.map') && !src.endsWith('.d.ts'));
copy(path.join(backendSrc, 'prisma'), path.join(backend, 'prisma'));
const pkg = JSON.parse(fs.readFileSync(path.join(backendSrc, 'package.json'), 'utf8'));
const dependencies = { ...pkg.dependencies };
delete dependencies['@caisse/types'];
fs.writeFileSync(
  path.join(backend, 'package.json'),
  JSON.stringify({ name: 'caisse-pos-server', version: pkg.version, private: true, dependencies }, null, 2),
);
run(npm, ['install', '--omit=dev', '--no-audit', '--no-fund', '--prefer-offline', '--ignore-scripts'], backend);
// Paquet interne @caisse/types : copie réelle (pas de lien symbolique sur la clé).
const typesDir = path.join(backend, 'node_modules/@caisse/types');
fs.mkdirSync(typesDir, { recursive: true });
fs.copyFileSync(path.join(repo, 'packages/types/package.json'), path.join(typesDir, 'package.json'));
copy(path.join(repo, 'packages/types/dist'), path.join(typesDir, 'dist'));
// Moteurs Prisma déjà présents dans le projet : évite de les télécharger.
const enginesFrom = path.join(repo, 'node_modules/@prisma/engines');
const enginesTo = path.join(backend, 'node_modules/@prisma/engines');
const engineVersion = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
if (engineVersion(enginesFrom) !== engineVersion(enginesTo)) {
  throw new Error('Versions de Prisma différentes : lancez « npm install » à la racine du projet.');
}
for (const file of fs.readdirSync(enginesFrom)) {
  if (/\.(node|exe)$/.test(file)) fs.copyFileSync(path.join(enginesFrom, file), path.join(enginesTo, file));
}
process.env.PRISMA_QUERY_ENGINE_LIBRARY = path.join(enginesTo, 'query_engine-windows.dll.node');
process.env.PRISMA_SCHEMA_ENGINE_BINARY = path.join(enginesTo, 'schema-engine-windows.exe');
process.env.CHECKPOINT_DISABLE = '1';
// Client Prisma généré pour ce schéma, moteurs Windows inclus. Le moteur de
// bcrypt est installé par son script (ignoré plus haut) : on le relance seul.
run(process.execPath, ['node_modules/prisma/build/index.js', 'generate', '--schema', 'prisma/schema.prisma'], backend);
run(npm, ['rebuild', 'bcrypt', '--no-audit', '--no-fund'], backend);

step('Back-office web');
copy(path.join(repo, 'apps/web/dist'), path.join(stage, 'app/web'));

step('Node.js');
fs.mkdirSync(path.join(stage, 'runtime'), { recursive: true });
fs.copyFileSync(process.execPath, path.join(stage, 'runtime/node.exe'));

step(`PostgreSQL (${pgHome}) : moteur seul, sans extensions géographiques`);
const skip = /postgis|gdal|geos|proj|sfcgal|mobility|h3|pgrouting|address_standardizer|ogr|spatialite|boost|osm|raster|shp2pgsql|pgsql2shp|pgadmin|stackbuilder|\.pdb$|\.lib$|\.a$/i;
const keepExe = new Set(['initdb.exe', 'pg_ctl.exe', 'postgres.exe', 'psql.exe', 'createdb.exe', 'pg_dump.exe', 'pg_restore.exe', 'pg_isready.exe']);
const pgOut = path.join(stage, 'pgsql');
fs.mkdirSync(path.join(pgOut, 'bin'), { recursive: true });
for (const file of fs.readdirSync(path.join(pgHome, 'bin'))) {
  const keep = file.toLowerCase().endsWith('.dll') ? !skip.test(file) : keepExe.has(file.toLowerCase());
  if (keep) fs.copyFileSync(path.join(pgHome, 'bin', file), path.join(pgOut, 'bin', file));
}
copy(path.join(pgHome, 'lib'), path.join(pgOut, 'lib'), (src) => fs.statSync(src).isDirectory() || (src.endsWith('.dll') && !skip.test(path.basename(src))));
copy(path.join(pgHome, 'share'), path.join(pgOut, 'share'), (src) => {
  const rel = path.relative(path.join(pgHome, 'share'), src).replace(/\\/g, '/');
  if (/^(contrib|doc|man)(\/|$)/.test(rel)) return false;
  if (rel.startsWith('extension/') && !/^extension\/plpgsql/.test(rel)) return false;
  return !skip.test(path.basename(src));
});
for (const lic of ['COPYING', 'README.md']) {
  if (fs.existsSync(path.join(pgHome, 'bin', lic))) fs.copyFileSync(path.join(pgHome, 'bin', lic), path.join(pgOut, `LICENCE-PostgreSQL-${lic}`));
}

}

// Scripts : PowerShell 5.1 lit l'UTF-8 seulement avec BOM.
for (const file of fs.readdirSync(path.join(here, 'portable'))) {
  const content = fs.readFileSync(path.join(here, 'portable', file), 'utf8');
  if (file.endsWith('.ps1')) fs.writeFileSync(path.join(stage, file), '\ufeff' + content.replace(/\r?\n/g, '\r\n'));
  else if (file.endsWith('.cmd')) fs.writeFileSync(path.join(stage, file), content.replace(/\r?\n/g, '\r\n'));
  else fs.writeFileSync(path.join(stage, file), content);
}

step('Archive et installateur .exe');
const exe = path.join(outDir, 'CaissePOS-Setup.exe');
// IExpress ne supporte pas les chemins avec espaces : il travaille dans %TEMP%.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-sfx-'));
const zip = path.join(work, 'CaissePOS.zip');
run(path.join(process.env.SystemRoot || 'C:/Windows', 'System32/tar.exe'), ['-a', '-cf', zip, '-C', outDir, 'CaissePOS'], outDir);
const bootstrap = path.join(work, 'setup.cmd');
fs.writeFileSync(
  bootstrap,
  [
    '@echo off',
    'set "T=%TEMP%\\CaissePOS-setup"',
    'if exist "%T%" rmdir /s /q "%T%"',
    'mkdir "%T%"',
    'echo Extraction de Caisse POS...',
    'tar.exe -xf "%~dp0CaissePOS.zip" -C "%T%"',
    'call "%T%\\CaissePOS\\Installer.cmd"',
    'rmdir /s /q "%T%"',
    '',
  ].join('\r\n'),
);
const sed = path.join(work, 'setup.sed');
const built = path.join(work, 'CaissePOS-Setup.exe');
fs.writeFileSync(
  sed,
  [
    '[Version]', 'Class=IEXPRESS', 'SEDVersion=3',
    '[Options]', 'PackagePurpose=InstallApp', 'ShowInstallProgramWindow=0', 'HideExtractAnimation=0',
    'UseLongFileName=1', 'InsideCompressed=0', 'CAB_FixedSize=0', 'CAB_ResvCodeSigning=0', 'RebootMode=N',
    'InstallPrompt=%InstallPrompt%', 'DisplayLicense=%DisplayLicense%', 'FinishMessage=%FinishMessage%',
    'TargetName=%TargetName%', 'FriendlyName=%FriendlyName%', 'AppLaunched=%AppLaunched%',
    'PostInstallCmd=%PostInstallCmd%', 'AdminQuietInstCmd=%AdminQuietInstCmd%', 'UserQuietInstCmd=%UserQuietInstCmd%',
    'SourceFiles=SourceFiles',
    '[Strings]', 'InstallPrompt=', 'DisplayLicense=', 'FinishMessage=',
    `TargetName=${built}`, 'FriendlyName=Installation de Caisse POS', 'AppLaunched=cmd.exe /c setup.cmd',
    'PostInstallCmd=<None>', 'AdminQuietInstCmd=', 'UserQuietInstCmd=',
    'FILE0="setup.cmd"', 'FILE1="CaissePOS.zip"',
    '[SourceFiles]', `SourceFiles0=${work}\\`, '[SourceFiles0]', '%FILE0%=', '%FILE1%=', '',
  ].join('\r\n'),
);
try {
  run(path.join(process.env.SystemRoot || 'C:/Windows', 'System32/iexpress.exe'), ['/N', '/Q', sed], work);
} catch {
  // IExpress renvoie parfois un code non nul alors que l'exécutable est produit.
}
if (!fs.existsSync(built)) throw new Error('IExpress n’a pas produit l’installateur.');
fs.copyFileSync(built, exe);
fs.copyFileSync(zip, path.join(outDir, 'CaissePOS.zip'));
fs.rmSync(work, { recursive: true, force: true });
const size = (file) => `${(fs.statSync(file).size / 1024 / 1024).toFixed(0)} Mo`;
console.log(`\nInstallateur : ${exe} (${size(exe)})`);

if (copyTo) {
  step(`Copie sur ${copyTo}`);
  fs.copyFileSync(exe, path.join(copyTo, 'CaissePOS-Setup.exe'));
  fs.copyFileSync(path.join(here, 'portable-LISEZMOI.txt'), path.join(copyTo, 'LISEZMOI.txt'));
}
