@echo off
chcp 65001 >nul
rem Starter Chrome med en separat profil til Discord og uden pause af daekkede vinduer.
rem En separat profil er noedvendig: Chrome ignorerer flagene, hvis den allerede koerer.
set "CHROME="
for %%P in ("%ProgramFiles%" "%ProgramFiles(x86)%" "%LocalAppData%") do (
  if not defined CHROME if exist "%%~P\Google\Chrome\Application\chrome.exe" set "CHROME=%%~P\Google\Chrome\Application\chrome.exe"
)
if not defined CHROME (
  echo Google Chrome blev ikke fundet paa denne computer.
  pause
  exit /b 1
)
start "" "%CHROME%" --user-data-dir="%LocalAppData%\DiscordCamOverlay\Chrome" --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --new-window https://discord.com/app
