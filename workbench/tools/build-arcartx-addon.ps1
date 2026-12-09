param([string]$OutputPath)

$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
$PSDefaultParameterValues['*:Encoding'] = 'utf8NoBOM'
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'PowerShell 7 required.' }

$workbenchRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$source = Join-Path $workbenchRoot 'arcartx-addon'
$libraries = Join-Path $workbenchRoot '../test-server/libraries'
$api = Join-Path $libraries 'io/papermc/paper/paper-api/1.20.1-R0.1-SNAPSHOT/paper-api-1.20.1-R0.1-SNAPSHOT.jar'
$gson = Join-Path $libraries 'com/google/code/gson/gson/2.10/gson-2.10.jar'
$chat = Join-Path $libraries 'net/md-5/bungeecord-chat/1.20-R0.1-deprecated+build.14/bungeecord-chat-1.20-R0.1-deprecated+build.14.jar'
$adventure = @(Get-ChildItem -LiteralPath (Join-Path $libraries 'net/kyori') -Recurse -File -Filter '*.jar' | ForEach-Object { $_.FullName })
$classes = Join-Path $workbenchRoot ('native-build/arcartx-addon/classes-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($classes)
$sources = @('ArcArtXDecorations.java', 'ArcartXBridge.java') | ForEach-Object { Join-Path $source $_ }
& (Get-Command javac.exe -ErrorAction Stop).Source -encoding UTF-8 --release 17 -cp ((@($api, $gson, $chat) + $adventure) -join ';') -d $classes $sources
if ($LASTEXITCODE -ne 0) { throw 'ArcartX add-on compilation failed.' }
Copy-Item -LiteralPath (Join-Path $source 'plugin.yml') -Destination (Join-Path $classes 'plugin.yml')

if (!$OutputPath) { $OutputPath = Join-Path $workbenchRoot 'packages/TerraWeaveArcartX.jar' }
$file = [IO.Path]::GetFullPath($OutputPath)
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
$staged = $file + '.' + [guid]::NewGuid().ToString('N') + '.pending'
try {
 [IO.Compression.ZipFile]::CreateFromDirectory($classes, $staged)
 [IO.File]::Move($staged, $file, $true)
} finally {
 if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged }
}
$file
