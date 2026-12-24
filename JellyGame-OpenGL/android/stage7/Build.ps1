param(
    [string]$AndroidSdk = $env:ANDROID_HOME,
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$Content,
    [string]$OutputApk,
    [string]$NdkVersion = '30.0.16248370',
    [string]$CMakeVersion = '4.1.2',
    [string]$CMakeBin,
    [string]$NinjaBin,
    [string]$NativeBuildDir,
    [ValidatePattern('^(x86_64|arm64-v8a)(,(x86_64|arm64-v8a))?$')]
    [string]$Abis = 'x86_64,arm64-v8a',
    [switch]$UseWindowsTrustStore
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$work = Join-Path $repo 'build/stage7'
New-Item -ItemType Directory -Path $work -Force | Out-Null

function Save-Dependency([string]$Name, [string]$Url, [string]$Hash) {
    $file = Join-Path $work $Name
    if (-not (Test-Path -LiteralPath $file)) {
        $partial = "$file.download"
        & curl.exe --fail --location --silent --show-error --retry 2 --output $partial $Url
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $Name" }
        if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $Hash) {
            throw "SHA-256 mismatch: $partial"
        }
        Move-Item -LiteralPath $partial -Destination $file
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Hash) {
        throw "SHA-256 mismatch: $file"
    }
}

function Expand-Dependency([string]$Archive, [string]$ExpectedFile) {
    if (-not (Test-Path -LiteralPath (Join-Path $work $ExpectedFile))) {
        & tar.exe -xf (Join-Path $work $Archive) -C $work
        if ($LASTEXITCODE -ne 0) { throw "Extraction failed: $Archive" }
    }
}

if (-not $AndroidSdk) { $AndroidSdk = Join-Path $env:USERPROFILE 'AppData/Local/Android/Sdk' }
if (-not (Test-Path -LiteralPath (Join-Path $AndroidSdk "ndk/$NdkVersion/source.properties"))) {
    throw "Android NDK $NdkVersion was not found under $AndroidSdk"
}
if (-not $JavaHome) { throw 'Set JAVA_HOME or pass -JavaHome with a JDK 17 or later path.' }
if (-not (Test-Path -LiteralPath (Join-Path $JavaHome 'bin/java.exe'))) { throw "JDK not found: $JavaHome" }
if (-not $Content) { $Content = Join-Path $repo 'build/stage6-20261203/release-package/content' }
$Content = (Resolve-Path -LiteralPath $Content).Path
if ($NativeBuildDir) {
    $NativeBuildDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($NativeBuildDir)
}

Save-Dependency 'SDL3-devel-3.4.22-android.zip' `
    'https://github.com/libsdl-org/SDL/releases/download/release-3.4.22/SDL3-devel-3.4.22-android.zip' `
    '803FE14168CE74C638B16A1188D845E893CC52F934795AF4CD934861907C3907'
Save-Dependency 'miniaudio.h' 'https://raw.githubusercontent.com/mackron/miniaudio/0.11.23/miniaudio.h' `
    '7E4F3F13C8FE66DF2080AC3DD12A89193E3C2463CB7F067C798ABD7331CD8EE6'
Save-Dependency 'json.hpp' 'https://raw.githubusercontent.com/nlohmann/json/v3.12.0/single_include/nlohmann/json.hpp' `
    'AAF127C04CB31C406E5B04A63F1AE89369FCCDE6D8FA7CDDA1ED4F32DFC5DE63'
Save-Dependency 'glm-1.0.3.zip' 'https://codeload.github.com/g-truc/glm/zip/refs/tags/1.0.3' `
    '3AA4347B8F13CBA882DF1C7B61A6CA910C75A875C56EC3D75D7DC9AE8EAC34DF'
Save-Dependency 'jolt-v5.7.0.zip' 'https://codeload.github.com/jrouwe/JoltPhysics/zip/refs/tags/v5.7.0' `
    'E98F1C5B3E7227A96E7AEF9C7FFC25FB35BB1CFE16C69207442BD4C1A447D924'
Save-Dependency 'recastnavigation-v1.6.0.tar.gz' `
    'https://codeload.github.com/recastnavigation/recastnavigation/tar.gz/refs/tags/v1.6.0' `
    'D48CA0121962FA0639502C0F56C4E3AE72F98E55D88727225444F500775C0074'
Save-Dependency 'gradle-9.6.0-bin.zip' 'https://services.gradle.org/distributions/gradle-9.6.0-bin.zip' `
    'BBAEB2FEF8710818CF0E261201DAB964C572F92B942812DF0C3620D62A529A01'

Expand-Dependency 'SDL3-devel-3.4.22-android.zip' 'SDL3-3.4.22.aar'
Expand-Dependency 'glm-1.0.3.zip' 'glm-1.0.3/glm/glm.hpp'
Expand-Dependency 'jolt-v5.7.0.zip' 'JoltPhysics-5.7.0/Build/CMakeLists.txt'
Expand-Dependency 'recastnavigation-v1.6.0.tar.gz' 'recastnavigation-1.6.0/CMakeLists.txt'
Expand-Dependency 'gradle-9.6.0-bin.zip' 'gradle-9.6.0/bin/gradle.bat'

$originalEnvironment = @{}
foreach ($name in @('JAVA_HOME', 'ANDROID_HOME', 'GRADLE_USER_HOME', 'JAVA_TOOL_OPTIONS', 'PATH')) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
try {
    $env:JAVA_HOME = $JavaHome
    $env:ANDROID_HOME = $AndroidSdk
    $env:GRADLE_USER_HOME = Join-Path $work 'gradle-cache'
    if ($UseWindowsTrustStore) {
        $env:JAVA_TOOL_OPTIONS = "$env:JAVA_TOOL_OPTIONS -Djavax.net.ssl.trustStoreType=Windows-ROOT -Djavax.net.ssl.trustStore=NONE".Trim()
    }
    if ($CMakeBin) { $env:PATH = "$CMakeBin;$env:PATH" }
    if ($NinjaBin) { $env:PATH = "$NinjaBin;$env:PATH" }

    $gradleArguments = @('-p', $PSScriptRoot, ':app:assembleDebug', "-Pstage7Content=$Content",
        "-Pstage7Ndk=$NdkVersion", "-Pstage7Abis=$Abis", "-Pstage7CMake=$CMakeVersion", '--no-daemon', '--max-workers=4')
    if ($PSScriptRoot -match '[^\x00-\x7F]') {
        $gradleArguments += '-Pandroid.overridePathCheck=true'
    }
    if ($NativeBuildDir) { $gradleArguments += "-Pstage7NativeBuildDir=$NativeBuildDir" }
    & (Join-Path $work 'gradle-9.6.0/bin/gradle.bat') @gradleArguments
    if ($LASTEXITCODE -ne 0) { throw "Gradle exited with code $LASTEXITCODE" }
    $appBuild = if ($NativeBuildDir) { Join-Path $NativeBuildDir 'app' } else { Join-Path $PSScriptRoot 'app/build' }
    if (-not $OutputApk) { $OutputApk = Join-Path $repo 'build/stage10/JellyGameAndroidStage10-debug.apk' }
    $apk = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputApk)
    New-Item -ItemType Directory -Path (Split-Path $apk) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $appBuild 'outputs/apk/debug/app-debug.apk') -Destination $apk -Force
    Write-Output $apk
} finally {
    foreach ($name in $originalEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name], 'Process')
    }
}
