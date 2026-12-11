@echo off
rem Rave Liked Auto-Player by @ryomotik (https://t.me/ryomotik)
chcp 65001 >nul
title Rave Liked Auto-Player by @ryomotik
node "%~dp0liked_player.js" %*
if errorlevel 1 (
    echo.
    echo [Error] Check Node.js and Rave installation. Author: @ryomotik
    pause
)
