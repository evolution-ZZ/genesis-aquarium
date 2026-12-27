@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "dist\index.html" (
  if exist "docs\index.html" (
    start "" "docs\index.html"
    popd
    exit /b 0
  )
  if not exist "node_modules\.bin\vite.cmd" (
    call npm ci || goto :failed
  )
  call npm run build || goto :failed
)
start "" "dist\index.html"
popd
exit /b 0
:failed
echo Build failed. Check that Node.js 24+ and npm are installed.
popd
pause
exit /b 1
