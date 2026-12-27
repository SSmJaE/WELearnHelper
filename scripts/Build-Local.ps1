param([ValidateSet('js','crx')][string]$Target = 'js')
$ErrorActionPreference = 'Stop'
$taskOldApi = $env:WELEARN_API_SERVER
$taskOldToken = $env:WELEARN_DEV_TOKEN
$taskOldPlatform = $env:COMPILE_PLATFORM
$taskOldOutput = $env:WELEARN_OUT_DIR
try {
    $env:WELEARN_API_SERVER = 'http://127.0.0.1:18766/api'
    $env:COMPILE_PLATFORM = 'welearn'
    $env:WELEARN_OUT_DIR = "dist-local/$Target"
    $env:WELEARN_DEV_TOKEN = ''
    Push-Location (Join-Path $PSScriptRoot '..')
    try {
        & npm.cmd run "build:$Target"
        if ($LASTEXITCODE -ne 0) { throw 'Local build failed' }
        if ($Target -eq 'crx') { & node scripts/manifest.cjs; if ($LASTEXITCODE -ne 0) { throw 'Manifest generation failed' } }
    } finally { Pop-Location }
} finally {
    $env:WELEARN_API_SERVER = $taskOldApi
    $env:WELEARN_DEV_TOKEN = $taskOldToken
    $env:COMPILE_PLATFORM = $taskOldPlatform
    $env:WELEARN_OUT_DIR = $taskOldOutput
}
