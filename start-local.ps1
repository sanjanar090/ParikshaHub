$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

docker compose up -d
if ($LASTEXITCODE -ne 0) { throw "Docker infrastructure failed." }

function Start-ProjectProcess($folder, $command, $port) {
    $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($listener) {
        Write-Host "Port $port already active. Skipping $folder."
        return
    }
    Start-Process powershell.exe -WorkingDirectory (Join-Path $root $folder) -ArgumentList @("-NoExit", "-Command", $command)
}

Start-ProjectProcess "services\application-service" "npm run dev" 4001
Start-ProjectProcess "services\examination-service" "npm run dev" 4002
Start-ProjectProcess "services\evaluation-service" "npm run dev" 4003
Start-ProjectProcess "frontend" "npm run dev" 5173

Write-Host "Start the scoring worker separately if it is not already running:"
Write-Host "cd workers\scoring-worker; npm run dev"
