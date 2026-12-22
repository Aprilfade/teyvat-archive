@echo off
chcp 65001 >nul
title 剧情站（后台）
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 没找到 node，请先安装 Node.js 或把它加进 PATH。
  pause
  exit /b 1
)

powershell -NoProfile -Command "Start-Process -FilePath 'node' -ArgumentList '\"%~dp0server.mjs\"' -WorkingDirectory '%~dp0..' -WindowStyle Hidden"

echo  已在后台启动剧情站。
echo  地址：http://127.0.0.1:4318
echo  停止：双击 停止剧情站.cmd
ping -n 4 127.0.0.1 >nul
start "" http://127.0.0.1:4318
