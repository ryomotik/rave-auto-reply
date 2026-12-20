@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Rave Start All by @ryomotik
pushd "%~dp0"

rem Rave Start All by @ryomotik (https://t.me/ryomotik)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found. Install Node.js 22+: https://nodejs.org/
    pause
    popd
    exit /b 1
)

node -e "process.exit(parseInt(process.versions.node,10)>=22?0:1)"
if errorlevel 1 (
    echo [ERROR] Node.js 22 or higher is required.
    pause
    popd
    exit /b 1
)

set "RAVE_EXE=%LOCALAPPDATA%\Programs\rave-desktop\Rave.exe"
if not exist "%RAVE_EXE%" (
    echo [ERROR] Rave Desktop not found: %RAVE_EXE%
    pause
    popd
    exit /b 1
)

if not exist "%~dp0Rave_AutoReply.bat" (
    echo [ERROR] Missing Rave_AutoReply.bat
    pause
    popd
    exit /b 1
)
if not exist "%~dp0Rave_LikedPlayer.bat" (
    echo [ERROR] Missing Rave_LikedPlayer.bat
    pause
    popd
    exit /b 1
)

echo [1/4] Stopping any old AutoReply / LikedPlayer instances...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -and ($_.CommandLine -like '*auto_reply.js*' -or $_.CommandLine -like '*liked_player.js*')) -or ($_.Name -eq 'cmd.exe' -and ($_.CommandLine -like '*Rave_AutoReply.bat*' -or $_.CommandLine -like '*Rave_LikedPlayer.bat*')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
ping 127.0.0.1 -n 2 >nul

echo [2/4] Checking Rave on debug port 9229...
node -e "fetch('http://127.0.0.1:9229/json',{signal:AbortSignal.timeout(1500)}).then(r=>r.json()).then(a=>process.exit(a.some(t=>t.url&&t.url.includes('app.html'))&&a.some(t=>t.url&&t.url.includes('dm-window.html'))?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 goto :rave_ready

powershell -NoProfile -Command "$p = Get-CimInstance Win32_Process -Filter \"Name='Rave.exe'\" | Where-Object { $_.CommandLine -like '*--remote-debugging-port=9229*' }; if ($p) { exit 0 } else { exit 1 }"
if not errorlevel 1 (
    echo Rave is already starting with debug port 9229, waiting...
    goto :wait_start
)

echo Starting Rave with debug port 9229...
tasklist /FI "IMAGENAME eq Rave.exe" /NH 2>nul | find /I "Rave.exe" >nul
if not errorlevel 1 (
    echo Closing existing Rave without debug port...
    taskkill /F /IM Rave.exe >nul 2>&1
    ping 127.0.0.1 -n 3 >nul
)
rem Launch Rave fully detached with null stdio so Electron logs never spam this console window
node -e "const {spawn}=require('child_process');const p=spawn(process.env.RAVE_EXE,['--remote-debugging-port=9229'],{detached:true,stdio:'ignore'});p.unref();"

:wait_start
set "TRIES=0"
:wait_loop
set /a TRIES+=1
if %TRIES% gtr 45 (
    echo [ERROR] Rave did not open port 9229 in 45 seconds.
    pause
    popd
    exit /b 1
)
ping 127.0.0.1 -n 2 >nul
node -e "fetch('http://127.0.0.1:9229/json',{signal:AbortSignal.timeout(1500)}).then(r=>r.json()).then(a=>process.exit(a.some(t=>t.url&&t.url.includes('app.html'))&&a.some(t=>t.url&&t.url.includes('dm-window.html'))?0:1)).catch(()=>process.exit(1))"
if errorlevel 1 goto :wait_retry
goto :rave_ready

:wait_retry
echo Waiting for Rave... [%TRIES%/45]
goto :wait_loop

:rave_ready
echo [3/4] Launching Rave DM Auto-Responder...
start "Rave DM Auto-Responder" "%~dp0Rave_AutoReply.bat"
ping 127.0.0.1 -n 3 >nul

echo [4/4] Launching Rave Universal Auto-Player...
start "Rave Universal Auto-Player" "%~dp0Rave_LikedPlayer.bat"

echo Done! Both tools launched cleanly.
ping 127.0.0.1 -n 2 >nul
popd
exit /b 0
