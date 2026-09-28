@echo off
chcp 65001 >nul
title POSSYS v2 - Estacion
cd /d "%~dp0"

echo ============================================
echo   POSSYS v2 - Backend + Estacion PC
echo ============================================
echo.

rem 0) Dependencias nuevas del backend (certificado HTTPS local para la camara del telefono)
if not exist "backend\node_modules\selfsigned" (
  echo Instalando dependencias del backend...
  pushd backend
  call npm install
  popd
)

rem 1) Backend en su propia ventana (si ya corre, no se abre otro)
powershell -NoProfile -Command "try{(Invoke-WebRequest -UseBasicParsing http://localhost:3000/login.html -TimeoutSec 2)|Out-Null;exit 0}catch{exit 1}"
if errorlevel 1 (
  echo Iniciando backend en http://localhost:3000 ...
  start "POSSYS Backend" cmd /k "cd /d "%~dp0backend" && node server.js"
  timeout /t 4 /nobreak >nul
) else (
  echo Backend ya estaba corriendo.
)
echo.
echo App web:  http://localhost:3000/login.html
echo Telefonos: usa la direccion https que muestra la ventana del backend (o la estacion).
echo.

rem 2) Camaras disponibles
echo Buscando camaras...
"Estacion\.venv\Scripts\python.exe" "Estacion\main.py" --list
echo.
set "FRONTAL=0"
set "LATERAL=1"
set /p "FRONTAL=Camara FRONTAL (indice o ruta de video) [0]: "
set /p "LATERAL=Camara LATERAL (indice o ruta de video) [1]: "
echo.

rem 3) Estacion
echo Abriendo estacion (frontal=%FRONTAL%, lateral=%LATERAL%)...
echo Inicia sesion con una cuenta de ENTRENADOR o ADMIN de gimnasio.
"Estacion\.venv\Scripts\python.exe" "Estacion\main.py" --frontal "%FRONTAL%" --lateral "%LATERAL%" --api http://localhost:3000 --name "Estacion 1"
echo.
echo La estacion se cerro.
pause
