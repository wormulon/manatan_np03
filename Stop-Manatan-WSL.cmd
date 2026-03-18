@echo off
setlocal

set "CONFIG_FILE=%~dp0manatan-wsl.config.cmd"

if exist "%CONFIG_FILE%" call "%CONFIG_FILE%"

if not defined WSL_REPO set "WSL_REPO=/home/brandon-desktop/source/repos/manatan_np03_wsl"
if not defined WSL_BIN set "WSL_BIN=%WSL_REPO%/target/release/manatan"

where wsl >nul 2>nul
if errorlevel 1 (
    echo WSL is not available on PATH.
    pause
    exit /b 1
)

wsl -- bash -lc "pkill -x manatan >/dev/null 2>&1"
if errorlevel 1 (
    echo No running Manatan WSL server was found.
    exit /b 0
)

echo Manatan WSL server stopped.
exit /b 0
