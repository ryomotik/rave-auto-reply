@echo off
rem Rave DM Auto-Responder by @ryomotik (https://t.me/ryomotik)
chcp 65001 >nul
title Rave DM Auto-Responder by @ryomotik
node "%~dp0auto_reply.js" %*
if errorlevel 1 (
    echo.
    echo [Error] Check Node.js and Rave installation. Author: @ryomotik
    pause
)
