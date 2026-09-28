@echo off
chcp 65001 >nul
title POSSYS v2 - Estacion con VIDEOS (prueba)
cd /d "%~dp0"
echo ============================================
echo   POSSYS v2 - Estacion con dos videos
echo ============================================
echo.
echo Arrastra cada archivo de video a esta ventana y pulsa Enter.
echo (o escribe la ruta completa, p. ej. C:\videos\frontal.mp4)
echo.
set /p "FRONTAL=Video FRONTAL: "
set /p "LATERAL=Video LATERAL: "
set "FRONTAL=%FRONTAL:"=%"
set "LATERAL=%LATERAL:"=%"
if not exist "%FRONTAL%" ( echo No existe: %FRONTAL% & pause & exit /b 1 )
if not exist "%LATERAL%" ( echo No existe: %LATERAL% & pause & exit /b 1 )

powershell -NoProfile -Command "try{(Invoke-WebRequest -UseBasicParsing http://localhost:3000/login.html -TimeoutSec 2)|Out-Null;exit 0}catch{exit 1}"
if errorlevel 1 (
  echo Iniciando backend...
  start "POSSYS Backend" cmd /k "cd /d "%~dp0backend" && node server.js"
  timeout /t 4 /nobreak >nul
)
echo.
echo Los videos se repiten en bucle y se rebobinan juntos al empezar el monitoreo.
echo Inicia sesion con una cuenta de ENTRENADOR o ADMIN de gimnasio.
"Estacion\.venv\Scripts\python.exe" "Estacion\main.py" --frontal "%FRONTAL%" --lateral "%LATERAL%" --api http://localhost:3000 --name "Estacion 1"
echo.
pause
