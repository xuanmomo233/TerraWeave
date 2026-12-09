param([string]$SpigotApi, [string]$OutputPath)

$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
$PSDefaultParameterValues['*:Encoding'] = 'utf8NoBOM'
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw '需要 PowerShell 7。' }

$legacyProject = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$legacySource = Join-Path $legacyProject 'server-plugin-legacy'
$legacyCache = Join-Path $legacyProject 'native-build/server-plugin-legacy'
[IO.Directory]::CreateDirectory($legacyCache) | Out-Null
if (!$SpigotApi) {
    $SpigotApi = Join-Path $legacyCache 'spigot-api-1.12.2-shaded.jar'
    $apiSha256 = '4CF81F8D3C348C2D931810B93FCD0BA7ACD6FC59C8594E0E67523220762E56A9'
    if (!(Test-Path -LiteralPath $SpigotApi) -or (Get-FileHash -LiteralPath $SpigotApi).Hash -ne $apiSha256) {
        $download = $SpigotApi + '.' + [Guid]::NewGuid().ToString('N') + '.pending'
        $url = 'https://hub.spigotmc.org/nexus/repository/snapshots/org/spigotmc/spigot-api/1.12.2-R0.1-SNAPSHOT/spigot-api-1.12.2-R0.1-20180712.012057-156-shaded.jar'
        try {
            Invoke-WebRequest -Uri $url -TimeoutSec 60 -OutFile $download
            if ((Get-FileHash -LiteralPath $download).Hash -ne $apiSha256) { throw 'Spigot API 文件校验失败。' }
            [IO.File]::Move($download, $SpigotApi, $true)
        } finally {
            if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
        }
    }
}
$SpigotApi = (Resolve-Path -LiteralPath $SpigotApi).Path
$legacyClasses = Join-Path $legacyCache ('classes-' + [Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($legacyClasses) | Out-Null
$javaFiles = @(Get-ChildItem -LiteralPath $legacySource -File -Filter '*.java' | ForEach-Object FullName)
& (Get-Command javac.exe -ErrorAction Stop).Source --release 8 -encoding UTF-8 -cp $SpigotApi -d $legacyClasses $javaFiles
if ($LASTEXITCODE -ne 0) { throw '1.12.2 桥接插件编译失败。' }
Copy-Item -LiteralPath (Join-Path $legacySource 'plugin.yml'), (Join-Path $legacySource 'config.yml') -Destination $legacyClasses

@'
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [, , directory, output] = process.argv;
const load = name => import(pathToFileURL(path.join(directory, 'tools', name)).href);
const [{default: legacy}, {legacyStateForPreview}, {normalizeBlockState}] = await Promise.all([
  load('schematic-legacy-blocks.mjs'), load('anvil-legacy.mjs'), load('block-states.mjs')
]);
const rows = new Map();
for (const key of Object.keys(legacy)) {
  const [id, data] = key.split(':').map(Number);
  const state = legacyStateForPreview(id, data);
  rows.set(id * 16 + data, [normalizeBlockState(state), state]);
}
const table = [...rows].sort(([a],[b]) => a - b).map(([raw, row]) => [raw, ...row]);
fs.writeFileSync(output, JSON.stringify(table));
'@ | node.exe --input-type=module - $legacyProject (Join-Path $legacyClasses 'legacy-states.json')
if ($LASTEXITCODE -ne 0) { throw '无法构建 1.12.2 方块对照表。' }

$legacyMetadata = Join-Path $legacyClasses 'META-INF'
[IO.Directory]::CreateDirectory($legacyMetadata) | Out-Null
$attribution = Get-Content -LiteralPath (Join-Path $legacyProject 'tools/schematic-legacy-blocks.mjs') -TotalCount 20
$attribution | Set-Content -LiteralPath (Join-Path $legacyMetadata 'minecraft-data-LICENSE.txt') -Encoding utf8NoBOM
if (!$OutputPath) { $OutputPath = Join-Path $legacyProject 'packages/TerraWeave-1.12.2.jar' }
$legacyJar = [IO.Path]::GetFullPath($OutputPath)
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($legacyJar)) | Out-Null
$legacyPending = $legacyJar + '.' + [Guid]::NewGuid().ToString('N') + '.pending'
try {
    [IO.Compression.ZipFile]::CreateFromDirectory($legacyClasses, $legacyPending)
    [IO.File]::Move($legacyPending, $legacyJar, $true)
} finally {
    if (Test-Path -LiteralPath $legacyPending) { Remove-Item -LiteralPath $legacyPending }
}
Write-Output $legacyJar
