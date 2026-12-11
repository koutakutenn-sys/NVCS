[CmdletBinding()]
param(
    [ValidateSet('Baseline', 'Interactive', 'Verify', 'Restart')]
    [string] $Mode = 'Interactive',

    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9-]{0,47}$')]
    [string] $Instance,

    [string] $GameDirectory = 'F:\SteamLibrary\steamapps\common\SEVEN DAYS Strange Locked-Room Life'
)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$fixtureSource = Join-Path $project 'sandbox'
$sandboxRoot = Join-Path $project '.sandbox'
$game = (Resolve-Path -LiteralPath $GameDirectory).Path
if (!$Instance) {
    $Instance = switch ($Mode) {
        'Interactive' { 'interactive' }
        'Baseline' { 'baseline-' + ([guid]::NewGuid().ToString('N').Substring(0, 8)) }
        default { 'verification' }
    }
}
$app = Join-Path $sandboxRoot $Instance
$www = Join-Path $app 'www'
$profile = Join-Path $app 'profile'
$applicationName = 'nvcs-fixture-' + $Instance.ToLowerInvariant()
$runtime = Join-Path $app 'Game.exe'
$resultPath = Join-Path $www 'fixture-result.json'
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Write-FixtureFile([string] $Path, [string] $Content) {
    [System.IO.File]::WriteAllText($Path, $Content, $utf8)
}

function Copy-FixtureFile([string] $SourceRoot, [string] $Path, [string] $TargetRoot) {
    $source = Join-Path $SourceRoot $Path
    $target = Join-Path $TargetRoot $Path
    Copy-Item -LiteralPath $source -Destination $target -Force
}

function New-FixtureDirectory([string] $Directory) {
    $item = Get-Item -LiteralPath $Directory -Force -ErrorAction SilentlyContinue
    if ($item) {
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'A fixture directory is not a regular directory.'
        }
    } else {
        New-Item -ItemType Directory -Path $Directory | Out-Null
    }
}

if ($Mode -ne 'Baseline') {
    $plugin = Join-Path $project 'src/NVCS_Core.js'
    if (!(Test-Path -LiteralPath $plugin -PathType Leaf)) {
        throw 'src/NVCS_Core.js is required for this mode.'
    }
}
if ($Mode -in 'Verify', 'Restart') {
    $verification = Join-Path $fixtureSource 'verification.js'
    if (!(Test-Path -LiteralPath $verification -PathType Leaf)) {
        throw 'sandbox/verification.js is missing.'
    }
}

New-FixtureDirectory $sandboxRoot
New-FixtureDirectory $app
foreach ($relative in @('www', 'www/js', 'www/js/libs', 'www/js/plugins', 'locales', 'profile')) {
    New-FixtureDirectory (Join-Path $app $relative)
}

$running = Get-Process -Name Game -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $runtime }
if ($running) {
    throw 'This isolated instance is already running.'
}

# Exact allowlist of executable, libraries and technical JavaScript. Everything
# else in the Steam directory is outside the fixture.
$binaries = @(
    'Game.exe', 'd3dcompiler_47.dll', 'ffmpeg.dll', 'icudtl.dat', 'libEGL.dll',
    'libGLESv2.dll', 'natives_blob.bin', 'node.dll', 'nw.dll', 'nw_elf.dll',
    'nw_100_percent.pak', 'nw_200_percent.pak', 'resources.pak', 'snapshot_blob.bin',
    'locales/en-US.pak', 'locales/zh-CN.pak'
)
foreach ($file in $binaries) {
    $sourceFile = Get-Item -LiteralPath (Join-Path $game $file)
    $destFile = Get-Item -LiteralPath (Join-Path $app $file) -ErrorAction SilentlyContinue
    if (!$destFile -or $destFile.Length -ne $sourceFile.Length -or
        $destFile.LastWriteTimeUtc -ne $sourceFile.LastWriteTimeUtc) {
        Copy-FixtureFile $game $file $app
    }
}

$engine = @(
    'rpg_core.js', 'rpg_managers.js', 'rpg_objects.js', 'rpg_scenes.js',
    'rpg_sprites.js', 'rpg_windows.js', 'libs/pixi.js', 'libs/pixi-tilemap.js',
    'libs/pixi-picture.js', 'libs/fpsmeter.js', 'libs/lz-string.js', 'libs/iphone-inline-video.browser.js'
)
foreach ($file in $engine) {
    Copy-FixtureFile (Join-Path $game 'www/js') $file (Join-Path $www 'js')
}

# Parameters here are synthetic. The relative order matches the inspected build.
$binding = @{
    Name = 'Synthetic preference'; NumberMin = '0'; NumberMax = '99';
    NumberStep = '1'; DefaultValue = '0'; VariableID = '211'
} | ConvertTo-Json -Compress
$entries = @(
    @{ name = 'TKM_ChoiceList'; status = $true; parameters = @{
        use = 'true'; tone = '0,0,0'; fontOLColor = '#000000'; maxRows = '6'
        okFlashDuration = '2'; okFlashFrequency = '1'
    } },
    @{ name = 'MPP_ChoiceEX'; status = $true; parameters = @{} },
    @{ name = 'BugFixLoadErrorChoiceSetup'; status = $true; parameters = @{} },
    @{ name = 'kz_PictureChoices'; status = $true; parameters = @{} },
    @{ name = 'UTA_CommonSave'; status = $true; parameters = @{
        'Is Auto' = 'true'; 'Target Switches' = '21'; 'Target Variables' = '22'
    } },
    @{ name = 'CustomizeConfigItem'; status = $true; parameters = @{
        NumberOptions = (ConvertTo-Json -InputObject @($binding) -Compress)
    } }
)
foreach ($entry in $entries) {
    Copy-FixtureFile (Join-Path $game 'www/js/plugins') ($entry.name + '.js') (Join-Path $www 'js/plugins')
}
if ($Mode -ne 'Baseline') {
    Copy-Item -LiteralPath $plugin -Destination (Join-Path $www 'js/plugins/NVCS_Core.js') -Force
    $entries += @{ name = 'NVCS_Core'; status = $true; parameters = @{} }
}
Write-FixtureFile (Join-Path $www 'js/plugins.js') ('var $plugins = ' +
    (ConvertTo-Json -InputObject $entries -Depth 7 -Compress) + ';')

foreach ($file in @('index.html', 'fixture.js', 'main.js')) {
    Copy-FixtureFile $fixtureSource $file $www
}
if ($Mode -in 'Verify', 'Restart') {
    Copy-Item -LiteralPath $verification -Destination (Join-Path $www 'verification.js') -Force
} else {
    Write-FixtureFile (Join-Path $www 'verification.js') ''
}
Write-FixtureFile (Join-Path $www 'fixture-settings.json') (@{ mode = $Mode } | ConvertTo-Json -Compress)

$manifest = @{
    name = $applicationName
    main = 'www/index.html'
    'chromium-args' = '--disable-gpu --disable-background-networking --disable-component-update --disable-background-timer-throttling --disable-renderer-backgrounding --lang=en-US'
    window = @{
        width = 816
        height = 624
        show = $Mode -eq 'Interactive'
    }
}
Write-FixtureFile (Join-Path $app 'package.json') ($manifest | ConvertTo-Json -Depth 5)
if (Test-Path -LiteralPath $resultPath -PathType Leaf) {
    Remove-Item -LiteralPath $resultPath
}

$processArgs = @{
    FilePath = $runtime
    WorkingDirectory = $app
    ArgumentList = ('--user-data-dir="' + $profile + '"')
    PassThru = $true
}
if ($Mode -ne 'Interactive') {
    $processArgs.WindowStyle = 'Hidden'
}
$process = Start-Process @processArgs
if ($Mode -eq 'Interactive') {
    Write-Output ('已启动隔离场景，进程 ID ' + $process.Id)
    return
}

if (!$process.WaitForExit(45000)) {
    Stop-Process -Id $process.Id -Force
    throw ('The isolated fixture did not finish within 45 seconds. Result path ' + $resultPath)
}
if (!(Test-Path -LiteralPath $resultPath -PathType Leaf)) {
    throw ('The isolated fixture exited without a report. Exit code ' + $process.ExitCode)
}
$raw = Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8
$raw
$result = ConvertFrom-Json -InputObject $raw
if (!$result.ok) {
    throw 'The isolated fixture reported a failure.'
}
