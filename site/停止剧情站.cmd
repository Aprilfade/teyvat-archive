@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
set PORT=4318
set FOUND=0

for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:":%PORT% " ^| findstr "LISTENING"') do (
  echo 停止进程 PID %%P ...
  taskkill /PID %%P /F >nul 2>nul
  set FOUND=1
)

if "!FOUND!"=="0" (
  echo 没有发现监听 %PORT% 端口的进程（可能已经停了）。
) else (
  echo 剧情站已停止。
)
ping -n 4 127.0.0.1 >nul
