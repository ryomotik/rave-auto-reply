@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Rave Liked Auto-Player by @ryomotik
pushd "%~dp0"

rem Rave Tools by @ryomotik (https://t.me/ryomotik)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found in PATH.
    echo Download Node.js 22+ from: https://nodejs.org/
    pause
    popd
    exit /b 1
)

node -e "process.exit(parseInt(process.versions.node,10)>=22?0:1)"
if errorlevel 1 (
    echo [ERROR] Node.js 22 or higher is required ^(built-in WebSocket + fetch^).
    echo Download latest LTS from: https://nodejs.org/
    pause
    popd
    exit /b 1
)

set "RAVE_EXE=%LOCALAPPDATA%\Programs\rave-desktop\Rave.exe"
if not exist "%RAVE_EXE%" (
    echo [ERROR] Rave Desktop not found at: %RAVE_EXE%
    echo Please install Rave Desktop first: https://rave.io/
    pause
    popd
    exit /b 1
)

set "SCRIPT=%~dp0liked_player.js"
if not exist "%SCRIPT%" (
    echo [ERROR] Script not found: %SCRIPT%
    pause
    popd
    exit /b 1
)

node "%SCRIPT%" %*
set "EXIT_CODE=%ERRORLEVEL%"
popd

if not "%EXIT_CODE%"=="0" (
    echo.
    echo [ERROR] Script exited with code %EXIT_CODE%. Author: @ryomotik
    pause
    exit /b %EXIT_CODE%
)
exit /b 0
