@echo off
rem ============================================================
rem  Bible Notes+  -  Windows launcher
rem  Double-click this file to open Bible Notes+ on your PC.
rem  - If Python is installed, it runs a small local web server so
rem    you get the full app (installable as a desktop app, offline cache).
rem  - Otherwise it simply opens index.html in your default browser,
rem    which also works (everything except "install as app").
rem ============================================================
cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel%==0 (
  echo Starting Bible Notes+ at http://localhost:8080 ...
  echo Keep this window open while you use the app. Close it to stop.
  start "" "http://localhost:8080/index.html"
  python -m http.server 8080 --bind 127.0.0.1
  goto :eof
)

where py >nul 2>nul
if %errorlevel%==0 (
  echo Starting Bible Notes+ at http://localhost:8080 ...
  echo Keep this window open while you use the app. Close it to stop.
  start "" "http://localhost:8080/index.html"
  py -m http.server 8080 --bind 127.0.0.1
  goto :eof
)

echo Python was not found - opening Bible Notes+ directly in your browser.
start "" "%~dp0index.html"
