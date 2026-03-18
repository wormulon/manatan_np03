@echo off
setlocal
title Manatan WSL Server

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

wsl --cd "%WSL_REPO%" -- bash -lc "exec '%WSL_BIN%' --headless --host 127.0.0.1"
set "EXITCODE=%ERRORLEVEL%"

if not "%EXITCODE%"=="0" (
    echo.
    echo Manatan exited with code %EXITCODE%.
    echo Close this window or relaunch when ready.
    pause
)

exit /b %EXITCODE%
