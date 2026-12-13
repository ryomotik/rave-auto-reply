@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Rave Start All by @ryomotik
pushd "%~dp0"

rem Starts both Auto-Responder and Liked Auto-Player cleanly without race conditions
echo [1/2] Starting Rave DM Auto-Responder...
start "Rave DM Auto-Responder" cmd /c ""%~dp0Rave_AutoReply.bat""

echo Waiting 6 seconds for Rave debug port 9229...
ping 127.0.0.1 -n 7 >nul

echo [2/2] Starting Rave Liked Auto-Player...
start "Rave Liked Auto-Player" cmd /c ""%~dp0Rave_LikedPlayer.bat""

popd
exit /b 0
