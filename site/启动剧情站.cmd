@echo off
chcp 65001 >nul
title 剧情站
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [错误] 没找到 node。
  echo 请安装 Node.js^（https://nodejs.org^），或把 node 所在目录加进 PATH。
  echo 如果 node 装在 D:\nodejs，可以先试： set PATH=D:\nodejs;%%PATH%%
  echo.
  pause
  exit /b 1
)

echo  剧情站启动中：http://127.0.0.1:4318
echo  浏览器会自动打开；关闭这个窗口即停止服务。
echo.
node "%~dp0server.mjs" --open

echo.
echo 服务已退出。上面若有报错，按提示处理。
pause
