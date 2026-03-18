@echo off
setlocal

set "APP_URL=http://127.0.0.1:4568/"
set "CONFIG_FILE=%~dp0manatan-wsl.config.cmd"
set "SERVER_SCRIPT=%~dp0Run-Manatan-WSL-Server.cmd"

if exist "%CONFIG_FILE%" call "%CONFIG_FILE%"

if not defined WSL_REPO set "WSL_REPO=/home/brandon-desktop/source/repos/manatan_np03_wsl"
if not defined WSL_BIN set "WSL_BIN=%WSL_REPO%/target/release/manatan"

where wsl >nul 2>nul
if errorlevel 1 (
    echo WSL is not available on PATH.
    pause
    exit /b 1
)

wsl -- bash -lc "test -x '%WSL_BIN%'" >nul 2>nul
if errorlevel 1 (
    echo Built Manatan binary not found at:
    echo   %WSL_BIN%
    echo.
    echo Rebuild the WSL copy before using this launcher.
    pause
    exit /b 1
)

wsl -- bash -lc "pgrep -x manatan >/dev/null"
if errorlevel 1 (
    if not exist "%SERVER_SCRIPT%" (
        echo Server launcher not found at:
        echo   %SERVER_SCRIPT%
        pause
        exit /b 1
    )

    start "Manatan WSL Server" cmd /c ""%SERVER_SCRIPT%""
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$deadline=(Get-Date).AddSeconds(30); $ready=$false; while((Get-Date) -lt $deadline){ try { $response=Invoke-WebRequest -UseBasicParsing '%APP_URL%' -TimeoutSec 2; if($response.StatusCode -ge 200 -and $response.StatusCode -lt 500){ $ready=$true; break } } catch {} Start-Sleep -Milliseconds 500 }; if(-not $ready){ exit 1 }"
if errorlevel 1 (
    echo Manatan did not start in time.
    echo Check the "Manatan WSL Server" window for errors.
    pause
    exit /b 1
)

start "" "%APP_URL%"
exit /b 0
