[CmdletBinding()]
param(
    [string]$Distro,
    [string]$ReportPath,
    [switch]$CheckOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptRoot '..\..')).Path
$repoName = Split-Path $repoRoot -Leaf

if (-not $ReportPath) {
    $ReportPath = Join-Path $repoRoot 'manatan-wsl-install-report.txt'
}

$launcherPath = Join-Path $repoRoot 'Launch-Manatan-WSL.cmd'
$launcherConfigPath = Join-Path $repoRoot 'manatan-wsl.config.cmd'

$issues = New-Object System.Collections.Generic.List[string]
$notes = New-Object System.Collections.Generic.List[string]

$script:selectedDistro = $null
$script:linuxHome = $null
$script:wslRepoPath = $null
$script:wslWindowsRepoPath = $null
$script:windowsProductName = $null
$script:windowsBuild = $null

function Add-Issue {
    param([Parameter(Mandatory = $true)][string]$Message)

    $issues.Add($Message) | Out-Null
    Write-Warning $Message
}

function Add-Note {
    param([Parameter(Mandatory = $true)][string]$Message)

    $notes.Add($Message) | Out-Null
    Write-Host $Message
}

function Get-CleanWslLines {
    param([Parameter(ValueFromPipeline = $true)]$InputObject)

    process {
        if ($null -eq $InputObject) {
            return
        }

        $text = ($InputObject.ToString() -replace "`0", '')
        if ($text -ne '') {
            $text.Trim()
        }
    }
}

function Invoke-WslCommand {
    param(
        [Parameter(Mandatory = $true)][string]$Command,
        [switch]$AllowFailure
    )

    $bootstrap = 'source "$HOME/.cargo/env" >/dev/null 2>&1 || true; export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"; '
    $arguments = @()

    if ($script:selectedDistro) {
        $arguments += @('-d', $script:selectedDistro)
    }

    $arguments += @('--', 'bash', '-lc', ($bootstrap + $Command))

    $rawOutput = @()
    try {
        $rawOutput = & wsl.exe @arguments 2>&1
    } catch {
        if ($_.Exception.Message) {
            $rawOutput = @($_.Exception.Message)
        }
    }
    $exitCode = $LASTEXITCODE
    $output = @($rawOutput | Get-CleanWslLines | Where-Object { $_ -ne '' })

    if (($exitCode -ne 0) -and -not $AllowFailure) {
        throw "WSL command failed with exit code $exitCode.`n$($output -join [Environment]::NewLine)"
    }

    [pscustomobject]@{
        Success  = ($exitCode -eq 0)
        ExitCode = $exitCode
        Output   = $output
    }
}

function Test-WslPackage {
    param([Parameter(Mandatory = $true)][string]$Package)

    (Invoke-WslCommand -Command "dpkg -s $Package >/dev/null 2>&1" -AllowFailure).Success
}

function Test-WslCommand {
    param([Parameter(Mandatory = $true)][string]$CommandName)

    (Invoke-WslCommand -Command "command -v $CommandName >/dev/null 2>&1" -AllowFailure).Success
}

function Write-Report {
    param([Parameter(Mandatory = $true)][string]$Status)

    $reportLines = New-Object System.Collections.Generic.List[string]
    $reportLines.Add('Manatan WSL Install Report') | Out-Null
    $reportLines.Add(("Generated: {0}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'))) | Out-Null
    $reportLines.Add(("Status: {0}" -f $Status)) | Out-Null
    $reportLines.Add(("Repository: {0}" -f $repoRoot)) | Out-Null

    if ($script:windowsProductName) {
        $reportLines.Add(("Windows Host: {0} (build {1})" -f $script:windowsProductName, $script:windowsBuild)) | Out-Null
    }

    if ($script:selectedDistro) {
        $reportLines.Add(("WSL Distro: {0}" -f $script:selectedDistro)) | Out-Null
    }

    if ($script:linuxHome) {
        $reportLines.Add(("WSL Home: {0}" -f $script:linuxHome)) | Out-Null
    }

    if ($script:wslRepoPath) {
        $reportLines.Add(("WSL Install Path: {0}" -f $script:wslRepoPath)) | Out-Null
    }

    $reportLines.Add('') | Out-Null
    $reportLines.Add('Issues:') | Out-Null
    if ($issues.Count -eq 0) {
        $reportLines.Add('- none') | Out-Null
    } else {
        foreach ($issue in $issues) {
            $reportLines.Add(("- {0}" -f $issue)) | Out-Null
        }
    }

    $reportLines.Add('') | Out-Null
    $reportLines.Add('Notes:') | Out-Null
    if ($notes.Count -eq 0) {
        $reportLines.Add('- none') | Out-Null
    } else {
        foreach ($note in $notes) {
            $reportLines.Add(("- {0}" -f $note)) | Out-Null
        }
    }

    $reportDirectory = Split-Path -Parent $ReportPath
    if ($reportDirectory) {
        New-Item -ItemType Directory -Force -Path $reportDirectory | Out-Null
    }

    Set-Content -Path $ReportPath -Value $reportLines -Encoding Ascii
    Write-Host ("Report written to {0}" -f $ReportPath)
}

function Stop-With-Report {
    param(
        [Parameter(Mandatory = $true)][string]$Status,
        [int]$ExitCode = 1
    )

    Write-Report -Status $Status
    exit $ExitCode
}

Add-Note ("Repo root detected: {0}" -f $repoRoot)

$windowsVersion = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$script:windowsProductName = $windowsVersion.ProductName
$script:windowsBuild = [int]$windowsVersion.CurrentBuild
Add-Note ("Windows host detected: {0} (build {1})" -f $script:windowsProductName, $script:windowsBuild)

if ($script:windowsBuild -lt 22000) {
    Add-Issue 'Windows 11 is required for this WSL-based test-user install flow.'
}

$wslCommand = Get-Command wsl.exe -ErrorAction SilentlyContinue
if (-not $wslCommand) {
    Add-Issue 'wsl.exe is not available on PATH. Install WSL and Ubuntu 24.04 first.'
    Stop-With-Report -Status 'Failed prerequisite check'
}

$distroLines = @((& wsl.exe -l -q 2>&1) | Get-CleanWslLines | Where-Object { $_ -ne '' })
if ($LASTEXITCODE -ne 0) {
    Add-Issue 'Unable to query WSL distributions. Make sure WSL is installed and initialized.'
    Stop-With-Report -Status 'Failed prerequisite check'
}

if ($distroLines.Count -eq 0) {
    Add-Issue 'No WSL distributions are installed. Install Ubuntu 24.04 and complete its first-run setup.'
    Stop-With-Report -Status 'Failed prerequisite check'
}

if ($Distro) {
    if ($distroLines -contains $Distro) {
        $script:selectedDistro = $Distro
    } else {
        Add-Issue ("Requested distro '{0}' was not found. Available distros: {1}" -f $Distro, ($distroLines -join ', '))
        Stop-With-Report -Status 'Failed prerequisite check'
    }
} elseif ($distroLines -contains 'Ubuntu-24.04') {
    $script:selectedDistro = 'Ubuntu-24.04'
} else {
    $script:selectedDistro = $distroLines[0]
}

Add-Note ("Using WSL distro: {0}" -f $script:selectedDistro)

$wslStatus = @((& wsl.exe --status 2>&1) | Get-CleanWslLines | Where-Object { $_ -ne '' })
if ($LASTEXITCODE -eq 0 -and $wslStatus.Count -gt 0) {
    Add-Note ("WSL status: {0}" -f ($wslStatus -join ' | '))
}

$homeResult = Invoke-WslCommand -Command 'printf %s "$HOME"' -AllowFailure
if (-not $homeResult.Success -or $homeResult.Output.Count -eq 0) {
    Add-Issue 'Unable to access the selected WSL distro. Open the distro once and complete first-run user setup.'
    Stop-With-Report -Status 'Failed prerequisite check'
}

$script:linuxHome = $homeResult.Output[-1]
$script:wslRepoPath = "$($script:linuxHome)/source/repos/${repoName}_wsl"

$linuxHomeWindows = $script:linuxHome.TrimStart('/').Replace('/', '\')
$script:wslWindowsRepoPath = "\\wsl$\$($script:selectedDistro)\$linuxHomeWindows\source\repos\${repoName}_wsl"

Add-Note ("WSL home directory detected: {0}" -f $script:linuxHome)
Add-Note ("WSL working copy will live at: {0}" -f $script:wslRepoPath)

$requiredPackages = @(
    'build-essential',
    'curl',
    'wget',
    'unzip',
    'zip',
    'p7zip-full',
    'git',
    'cmake',
    'libglib2.0-dev',
    'libgtk-3-dev',
    'libappindicator3-dev',
    'librsvg2-dev',
    'libxdo-dev',
    'fuse',
    'nasm',
    'openjdk-21-jdk'
)

$missingPackages = @()
foreach ($package in $requiredPackages) {
    if (-not (Test-WslPackage -Package $package)) {
        $missingPackages += $package
    }
}

if ($missingPackages.Count -gt 0) {
    Add-Issue ("Missing WSL apt packages: {0}" -f ($missingPackages -join ', '))
    Add-Note ("Suggested WSL fix: sudo apt update && sudo apt install -y {0}" -f ($missingPackages -join ' '))
}

$requiredCommands = @('make', 'cargo', 'rustc', 'node', 'yarn', 'java', 'jlink', '7z', 'nasm')
$missingCommands = @()
foreach ($commandName in $requiredCommands) {
    if (-not (Test-WslCommand -CommandName $commandName)) {
        $missingCommands += $commandName
    }
}

if ($missingCommands.Count -gt 0) {
    Add-Issue ("Missing WSL commands on PATH: {0}" -f ($missingCommands -join ', '))
}

$nodeVersionResult = Invoke-WslCommand -Command 'node -v' -AllowFailure
if ($nodeVersionResult.Success -and $nodeVersionResult.Output.Count -gt 0) {
    $nodeVersion = $nodeVersionResult.Output[-1]
    Add-Note ("WSL Node version: {0}" -f $nodeVersion)
    if ($nodeVersion -ne 'v22.12.0') {
        Add-Issue ("WSL Node must be exactly v22.12.0 for this repo. Found {0}." -f $nodeVersion)
        Add-Note 'Suggested WSL fix: install nvm, then run nvm install 22.12.0 && nvm use 22.12.0 && npm install --global yarn'
    }
}

$rustVersionResult = Invoke-WslCommand -Command 'rustc -V' -AllowFailure
if ($rustVersionResult.Success -and $rustVersionResult.Output.Count -gt 0) {
    Add-Note ("WSL Rust version: {0}" -f $rustVersionResult.Output[-1])
}

$javaVersionResult = Invoke-WslCommand -Command 'java -version 2>&1 | head -n 1' -AllowFailure
if ($javaVersionResult.Success -and $javaVersionResult.Output.Count -gt 0) {
    Add-Note ("WSL Java version: {0}" -f $javaVersionResult.Output[-1])
}

if ($issues.Count -gt 0) {
    Stop-With-Report -Status 'Failed prerequisite check'
}

if ($CheckOnly) {
    Add-Note 'Prerequisite check passed. Installation was skipped because -CheckOnly was used.'
    Stop-With-Report -Status 'Ready for install' -ExitCode 0
}

Add-Note 'Synchronizing the Windows repo into the WSL working copy...'
Invoke-WslCommand -Command "mkdir -p '$($script:wslRepoPath)'" | Out-Null

$robocopyOutput = & robocopy $repoRoot $script:wslWindowsRepoPath /MIR /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD .git target jre_bundle WebUI\node_modules 2>&1
$robocopyExitCode = $LASTEXITCODE
if ($robocopyExitCode -ge 8) {
    Add-Issue ("Failed to synchronize the repo into WSL. robocopy exit code: {0}" -f $robocopyExitCode)
    foreach ($line in @($robocopyOutput | Select-Object -Last 10)) {
        $notes.Add(("[robocopy] {0}" -f $line.ToString().Trim())) | Out-Null
    }
    Stop-With-Report -Status 'Install failed'
}

Add-Note ("Repo synchronized to {0}" -f $script:wslWindowsRepoPath)

$buildCommand = @"
set -euo pipefail
cd '$($script:wslRepoPath)'
make desktop_webui
make download_jar
make download_natives
make bundle_jre
cargo build --release -p manatan --features embed-jre
"@

Add-Note 'Building the WSL Manatan copy for browser-based use...'
$buildResult = Invoke-WslCommand -Command $buildCommand -AllowFailure
if (-not $buildResult.Success) {
    Add-Issue 'WSL build failed while preparing the test-user install.'
    foreach ($line in @($buildResult.Output | Select-Object -Last 40)) {
        $notes.Add(("[build] {0}" -f $line)) | Out-Null
    }
    Stop-With-Report -Status 'Install failed'
}

$binaryCheck = Invoke-WslCommand -Command "test -x '$($script:wslRepoPath)/target/release/manatan'" -AllowFailure
if (-not $binaryCheck.Success) {
    Add-Issue 'The WSL build completed without producing target/release/manatan.'
    Stop-With-Report -Status 'Install failed'
}

$launcherConfig = @(
    '@echo off',
    ("set ""WSL_REPO={0}""" -f $script:wslRepoPath),
    ("set ""WSL_BIN={0}/target/release/manatan""" -f $script:wslRepoPath),
    ("set ""WSL_LOG={0}/manatan-headless.log""" -f $script:linuxHome)
)
Set-Content -Path $launcherConfigPath -Value $launcherConfig -Encoding Ascii

Add-Note ("Launcher config written to {0}" -f $launcherConfigPath)
Add-Note ("Double-click {0} to launch the app." -f $launcherPath)

Stop-With-Report -Status 'Install complete' -ExitCode 0
