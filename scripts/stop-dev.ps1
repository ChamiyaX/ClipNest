# Stops only Electron processes started from this project folder.
Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.ExecutablePath -like "$(Resolve-Path "$PSScriptRoot\..")\node_modules\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
