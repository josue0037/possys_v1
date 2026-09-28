@echo off
title POSSYS - Servidor Local
echo ============================================
echo   POSSYS - Servidor de Sincronizacion
echo ============================================
echo.
echo Ambas paginas (debug-angulos e index) compartirán
echo los patrones automaticamente via localStorage.
echo.
echo Abre en tu navegador:
echo   http://localhost:8080/index.html    (App principal)
echo   http://localhost:8080/debug-angulos.html  (Calibrador)
echo.
echo Presiona Ctrl+C para detener el servidor.
echo.

cd /d "%~dp0"

node -e "const http=require('http'),fs=require('fs'),path=require('path');const s=http.createServer((req,res)=>{let f=path.join(__dirname,'App usuario',req.url==='/'?'index.html':req.url);const ext=path.extname(f);const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.csv':'text/csv'};fs.readFile(f,(e,d)=>{if(e){res.writeHead(404);res.end('404 Not Found');return;}res.writeHead(200,{'Content-Type':types[ext]||'text/plain','Cache-Control':'no-cache'});res.end(d);});});s.listen(8080,()=>{console.log('Servidor POSSYS en http://localhost:8080');console.log('');console.log('  App principal:    http://localhost:8080/index.html');console.log('  Calibrador:       http://localhost:8080/debug-angulos.html');console.log('');console.log('Esperando conexiones...');});"

pause
